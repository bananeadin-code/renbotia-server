import crypto from 'node:crypto';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { Prospect, PROSPECT_STATUSES } from '../models/Prospect.js';
import { User } from '../models/User.js';
import { buildSystemPrompt } from '../services/promptBuilder.service.js';
import { generateReply } from '../services/claude.service.js';
import { formatForChannel } from '../utils/chatFormat.js';
import { MODEL_BY_PLAN } from '../config/constants.js';
import { logger } from '../utils/logger.js';
import { buildBusinessProfile, profileToBotConfig } from './demo.controller.js';

/**
 * Prospección directa: el equipo arma un bot de demostración con la información
 * de un negocio y le manda el enlace (/demo/:slug). La página pública registra
 * si el prospecto la abrió, cuántos mensajes escribió y si tocó "Actívalo".
 */

// Demo vigente: deja de responder si el prospecto se marcó como perdido o tiene más de 90 días.
const DEMO_TTL_MS = 90 * 864e5;

function slugFor(name) {
  const base = String(name || 'negocio')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/g, '');
  // Sufijo aleatorio: el enlace no se puede adivinar a partir del nombre.
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  const rnd = Array.from(crypto.randomBytes(6), (b) => alphabet[b % alphabet.length]).join('');
  return `${base || 'negocio'}-${rnd}`;
}

const str = (max) => z.string().trim().max(max);
const faqs = z.array(z.object({ question: str(200), answer: str(600) })).max(8);

const demoFields = z.object({
  sector: str(60).optional(),
  botName: str(60).optional(),
  summary: str(600).optional(),
  hours: str(200).optional(),
  location: str(200).optional(),
  basePricing: str(300).optional(),
  services: z.array(str(120)).max(12).optional(),
  faqs: faqs.optional(),
});

const baseFields = {
  name: str(80).optional(),
  contactName: str(80).optional(),
  phone: str(30).optional(),
  instagram: str(80).optional(),
  niche: str(60).optional(),
  city: str(60).optional(),
  website: str(300).optional(),
  responseMinutes: z.number().int().min(0).max(60 * 24 * 14).nullable().optional(),
};

export const createProspectSchema = z
  .object({ ...baseFields, description: str(4000).optional().default('') })
  .refine((d) => d.website || d.description.length >= 20, {
    message: 'Pega el sitio del negocio o describe lo que ofrece (horario, servicios, precios).',
  });

export const updateProspectSchema = z.object({
  ...baseFields,
  status: z.enum(PROSPECT_STATUSES).optional(),
  lostReason: str(200).optional(),
  followUpAt: z.string().max(40).nullable().optional(),
  markSent: z.boolean().optional(), // "lo acabo de mandar": estado enviado + seguimiento en 3 días
  demo: demoFields.optional(),
});

export const prospectNoteSchema = z.object({ text: str(2000).min(1, 'Escribe la nota') });

/** Vista para el panel (todo) con los registros que llegaron desde su demo. */
function view(p, signups = []) {
  return {
    id: String(p._id),
    name: p.name,
    contactName: p.contactName,
    phone: p.phone,
    instagram: p.instagram,
    niche: p.niche,
    city: p.city,
    website: p.website,
    responseMinutes: p.responseMinutes,
    status: p.status,
    lostReason: p.lostReason,
    sentAt: p.sentAt,
    followUpAt: p.followUpAt,
    notes: (p.notes || []).slice(-30),
    demo: p.demo,
    signups,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

async function signupsBySlug(slugs) {
  if (!slugs.length) return {};
  const users = await User.find({ 'acquisition.source': 'prospeccion', 'acquisition.campaign': { $in: slugs } })
    .select('name email createdAt acquisition.campaign')
    .lean();
  const out = {};
  for (const u of users) (out[u.acquisition.campaign] ||= []).push({ id: String(u._id), name: u.name, email: u.email, createdAt: u.createdAt });
  return out;
}

async function load(id) {
  if (!/^[a-f0-9]{24}$/i.test(String(id))) throw ApiError.notFound('Prospecto no encontrado');
  const p = await Prospect.findById(id);
  if (!p) throw ApiError.notFound('Prospecto no encontrado');
  return p;
}

/** GET /api/prospects?status=&q= */
export const listProspects = asyncHandler(async (req, res) => {
  const filter = {};
  if (PROSPECT_STATUSES.includes(req.query.status)) filter.status = req.query.status;
  const q = String(req.query.q || '').trim().slice(0, 60);
  if (q) {
    const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ name: re }, { contactName: re }, { phone: re }, { niche: re }, { city: re }, { instagram: re }];
  }
  const rows = await Prospect.find(filter).sort({ updatedAt: -1 }).limit(500).lean();
  const signups = await signupsBySlug(rows.map((r) => r.demo.slug));

  // Totales del embudo de prospección (sin filtros, para ver el avance real).
  const all = await Prospect.find().select('status sentAt demo.views demo.messages').lean();
  const allSignups = await User.countDocuments({ 'acquisition.source': 'prospeccion' });
  const stats = {
    total: all.length,
    sent: all.filter((p) => p.sentAt).length,
    viewed: all.filter((p) => p.demo?.views > 0).length,
    chatted: all.filter((p) => p.demo?.messages > 0).length,
    replied: all.filter((p) => ['respondio', 'llamada', 'ganado'].includes(p.status)).length,
    calls: all.filter((p) => ['llamada', 'ganado'].includes(p.status)).length,
    won: all.filter((p) => p.status === 'ganado').length,
    signups: allSignups,
  };
  res.json({ success: true, data: { prospects: rows.map((r) => view(r, signups[r.demo.slug] || [])), stats } });
});

/** POST /api/prospects — arma la demo con el sitio o la descripción y guarda el prospecto. */
export const createProspect = asyncHandler(async (req, res) => {
  const { description, ...fields } = req.body;
  const profile = await buildBusinessProfile({ url: fields.website || '', description, name: fields.name || '' });
  const name = fields.name || profile.name;
  const p = await Prospect.create({
    ...fields,
    name,
    createdBy: req.userId,
    demo: {
      slug: slugFor(name),
      sector: profile.sector,
      botName: `Asistente de ${name}`.slice(0, 60),
      summary: profile.summary,
      hours: profile.hours,
      location: profile.location,
      basePricing: profile.basePricing,
      services: profile.services,
      faqs: profile.faqs,
    },
  });
  res.status(201).json({ success: true, data: { prospect: view(p.toObject()) } });
});

/** PATCH /api/prospects/:id */
export const updateProspect = asyncHandler(async (req, res) => {
  const p = await load(req.params.id);
  const { demo, followUpAt, markSent, ...fields } = req.body;
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) p[k] = v;
  if (demo) for (const [k, v] of Object.entries(demo)) if (v !== undefined) p.demo[k] = v;
  if (demo?.faqs) p.demo.faqs = demo.faqs.filter((f) => f.question && f.answer);
  if (demo?.services) p.demo.services = demo.services.filter(Boolean);
  if (followUpAt !== undefined) {
    const d = followUpAt ? new Date(followUpAt) : null;
    if (d && Number.isNaN(d.getTime())) throw ApiError.badRequest('Fecha de seguimiento no válida');
    p.followUpAt = d;
  }
  if (markSent) {
    if (!p.sentAt) p.sentAt = new Date();
    if (p.status === 'nuevo') p.status = 'enviado';
    if (!p.followUpAt) p.followUpAt = new Date(Date.now() + 3 * 864e5);
  }
  // Ya respondió o se cerró: el recordatorio de seguimiento pendiente deja de tener sentido.
  if (fields.status && ['ganado', 'perdido'].includes(fields.status)) p.followUpAt = null;
  await p.save();
  const signups = await signupsBySlug([p.demo.slug]);
  res.json({ success: true, data: { prospect: view(p.toObject(), signups[p.demo.slug] || []) } });
});

/** POST /api/prospects/:id/notes */
export const addProspectNote = asyncHandler(async (req, res) => {
  const p = await load(req.params.id);
  p.notes.push({ text: req.body.text, by: req.userId, byName: req.user?.name || '' });
  if (p.notes.length > 200) p.notes = p.notes.slice(-200);
  await p.save();
  res.status(201).json({ success: true, data: { notes: p.notes.slice(-30) } });
});

/** DELETE /api/prospects/:id */
export const deleteProspect = asyncHandler(async (req, res) => {
  const p = await load(req.params.id);
  await p.deleteOne();
  res.json({ success: true });
});

/* ── Página pública /demo/:slug ─────────────────────────────────────────── */

async function liveDemo(slug) {
  if (!/^[a-z0-9-]{4,60}$/.test(String(slug))) return null;
  const p = await Prospect.findOne({ 'demo.slug': slug });
  if (!p || p.status === 'perdido' || Date.now() - p.createdAt.getTime() > DEMO_TTL_MS) return null;
  return p;
}

const notFound = () => new ApiError(404, 'Esta demostración ya no está disponible.', { code: 'DEMO_GONE' });

/** Solo lo que el negocio ya tiene público: nada del seguimiento interno. */
const publicProfile = (p) => ({
  name: p.name,
  sector: p.demo.sector,
  botName: p.demo.botName || `Asistente de ${p.name}`,
  summary: p.demo.summary,
  hours: p.demo.hours,
  location: p.demo.location,
  basePricing: p.demo.basePricing,
  services: p.demo.services,
  faqs: p.demo.faqs,
});

/** GET /api/demo/p/:slug — datos de la demo; ?preview=1 (desde el panel) no cuenta como visita. */
export const publicDemo = asyncHandler(async (req, res) => {
  const p = await liveDemo(req.params.slug);
  if (!p) throw notFound();
  if (req.query.preview !== '1') {
    const now = new Date();
    await Prospect.updateOne(
      { _id: p._id },
      { $inc: { 'demo.views': 1 }, $set: { 'demo.lastViewedAt': now, ...(p.demo.firstViewedAt ? {} : { 'demo.firstViewedAt': now }) } }
    );
  }
  res.json({ success: true, data: { demo: publicProfile(p) } });
});

export const publicDemoMessageSchema = z.object({
  message: z.string().min(1, 'Escribe un mensaje').max(500),
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(2000) }))
    .max(12)
    .optional()
    .default([]),
  preview: z.boolean().optional(),
});

/** POST /api/demo/p/:slug/message — responde como el bot del negocio (Haiku, sin guardar la charla). */
export const publicDemoMessage = asyncHandler(async (req, res) => {
  const p = await liveDemo(req.params.slug);
  if (!p) throw notFound();
  const { message, history, preview } = req.body;
  const prof = publicProfile(p);
  const system = buildSystemPrompt(profileToBotConfig(prof), { name: prof.name, industry: 'otro', industryOther: prof.sector });
  if (!preview) {
    await Prospect.updateOne({ _id: p._id }, { $inc: { 'demo.messages': 1 }, $set: { 'demo.lastMessageAt': new Date() } });
  }
  try {
    const { text } = await generateReply({
      system,
      messages: [...history.slice(-8), { role: 'user', content: message }],
      model: MODEL_BY_PLAN.free,
    });
    res.json({ success: true, data: { reply: formatForChannel(text, 'whatsapp') } });
  } catch (err) {
    logger.warn(`Demo de prospecto: IA no disponible (${err.statusCode || 'sin status'}). ${err.message}`);
    res.json({ success: true, data: { reply: 'En este momento no puedo responder. Intenta de nuevo en unos minutos.', degraded: true } });
  }
});

/** POST /api/demo/p/:slug/cta — tocó "Actívalo para mi negocio". */
export const publicDemoCta = asyncHandler(async (req, res) => {
  const p = await liveDemo(req.params.slug);
  if (p && req.query.preview !== '1') await Prospect.updateOne({ _id: p._id }, { $inc: { 'demo.signups': 1 } });
  res.json({ success: true });
});
