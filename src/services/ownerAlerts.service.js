import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { Business } from '../models/Business.js';
import { Subscription } from '../models/Subscription.js';
import { User } from '../models/User.js';
import { sendTemplate, sendText } from './whatsapp.service.js';
import { logAudit } from './audit.service.js';
import { logger } from '../utils/logger.js';

/**
 * Avisos al DUEÑO por WhatsApp (planes Pro y Elite), además del correo:
 *  - cliente listo para comprar   → plantilla aviso_cliente_listo
 *  - cliente pide a una persona   → plantilla aviso_requiere_atencion
 *  - clientes esperando respuesta → plantilla aviso_clientes_esperando
 *
 * Salen desde el número de RenBotIA (OWNER_ALERTS_PHONE_NUMBER_ID) con
 * plantillas de utilidad aprobadas en esa cuenta. Meta cobra cada una, por eso
 * solo Pro/Elite y con tope diario por negocio.
 *
 * Vinculación: el dueño genera en su panel un código "AV-XXXXXXXX" (10 min, un
 * solo uso, se guarda su hash) y lo MANDA desde su WhatsApp al número de
 * RenBotIA. El webhook llega firmado por Meta con el número real de quien
 * escribe: prueba que el número es suyo y deja su consentimiento (opt-in).
 */

export const ALERT_PLANS = ['pro', 'elite'];
export const ALERT_TEMPLATES = {
  lead: 'aviso_cliente_listo',
  attention: 'aviso_requiere_atencion',
  waiting: 'aviso_clientes_esperando',
};
const CODE_RE = /^\s*AV-([A-Z0-9]{8})\s*$/i;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_TTL_MS = 10 * 60 * 1000;

// Envío inyectable en pruebas.
const deps = { sendTemplate, sendText };
export function __setAlertDeps(d) {
  Object.assign(deps, d);
}

const sha = (v) => crypto.createHash('sha256').update(String(v).toUpperCase()).digest('hex');
const mask = (waId) => {
  const d = String(waId || '').replace(/\D/g, '');
  return d.length > 6 ? `+${d.slice(0, 2)} •••• ${d.slice(-4)}` : '';
};
// Meta rechaza variables vacías, con saltos de línea, tabuladores o más de 4 espacios seguidos.
const param = (v, max, fallback) => {
  const t = String(v || '')
    .replace(/[\n\r\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, max);
  return t || fallback;
};

export const alertsConfigured = () => Boolean(env.ownerAlerts.phoneNumberId && env.whatsapp.token);

export async function planKeyOf(businessId) {
  const sub = await Subscription.findOne({ business: businessId }).populate('plan', 'key').lean();
  return sub?.plan?.key || 'free';
}

/** Estado para el panel. */
export async function alertsView(business) {
  const planKey = await planKeyOf(business._id);
  const a = business.whatsappAlerts || {};
  return {
    configured: alertsConfigured(),
    available: ALERT_PLANS.includes(planKey),
    planKey,
    linked: Boolean(a.waId),
    number: mask(a.waId),
    enabled: Boolean(a.waId && a.enabled),
    linkedAt: a.linkedAt || null,
    lastError: a.lastError || '',
  };
}

/* ── Vinculación ───────────────────────────────────────────────────────────── */

export const isAlertCode = (text) => CODE_RE.test(String(text || ''));

/** Código nuevo (reemplaza al anterior). */
export async function createAlertCode(businessId) {
  const raw = [...crypto.randomBytes(8)].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
  const expiresAt = new Date(Date.now() + CODE_TTL_MS);
  await Business.updateOne(
    { _id: businessId },
    { $set: { 'whatsappAlerts.codeHash': sha(raw), 'whatsappAlerts.codeExpiresAt': expiresAt } }
  );
  return { code: `AV-${raw}`, expiresAt };
}

/**
 * Mensaje "AV-XXXXXXXX" que llegó al número de RenBotIA: vincula ese WhatsApp
 * al negocio dueño del código y le confirma (dentro de la ventana de 24 h, sin costo).
 */
export async function tryLinkAlerts({ waId, text, phoneNumberId }) {
  const raw = CODE_RE.exec(String(text || ''))?.[1];
  const reply = (body) => deps.sendText({ phoneNumberId, to: waId, text: body });
  const business = raw
    ? await Business.findOne({ 'whatsappAlerts.codeHash': sha(raw), 'whatsappAlerts.codeExpiresAt': { $gt: new Date() } })
    : null;
  if (!business) {
    await reply('Ese código no es válido o ya venció. Genera uno nuevo en tu panel de RenBotIA: Perfil → Avisos por WhatsApp.');
    return false;
  }
  await Business.updateOne(
    { _id: business._id },
    {
      $set: {
        'whatsappAlerts.waId': String(waId),
        'whatsappAlerts.enabled': true,
        'whatsappAlerts.linkedAt': new Date(),
        'whatsappAlerts.codeHash': '',
        'whatsappAlerts.codeExpiresAt': null,
        'whatsappAlerts.lastError': '',
      },
    }
  );
  void logAudit({
    businessId: business._id,
    userId: business.owner,
    action: 'owner.alerts.link',
    summary: `Activó los avisos por WhatsApp en ${mask(waId)}.`,
  });
  await reply(
    `*¡Listo!* Los avisos de ${business.name} llegarán a este WhatsApp: cuando un cliente esté listo para comprar, pida hablar con una persona o lleve rato esperando. Puedes apagarlos cuando quieras en tu panel.`
  );
  return true;
}

export async function setAlertsEnabled(businessId, enabled) {
  await Business.updateOne({ _id: businessId, 'whatsappAlerts.waId': { $ne: '' } }, { $set: { 'whatsappAlerts.enabled': Boolean(enabled) } });
}

export async function unlinkAlerts(businessId) {
  await Business.updateOne(
    { _id: businessId },
    { $set: { 'whatsappAlerts.waId': '', 'whatsappAlerts.enabled': false, 'whatsappAlerts.linkedAt': null, 'whatsappAlerts.lastError': '' } }
  );
}

/* ── Envío ─────────────────────────────────────────────────────────────────── */

const todayMx = () => new Date(Date.now() - 6 * 36e5).toISOString().slice(0, 10);

/**
 * Manda un aviso al dueño (fire-and-forget: nunca lanza). kind: lead | attention | waiting.
 * data: { contactName, reason, count }. Devuelve true si se envió.
 */
export async function notifyOwnerWhatsApp(businessOrId, kind, data = {}) {
  try {
    if (!alertsConfigured() || !ALERT_TEMPLATES[kind]) return false;
    const id = businessOrId?._id || businessOrId;
    const business = await Business.findById(id).select('name owner whatsappAlerts').lean();
    const a = business?.whatsappAlerts;
    if (!a?.waId || !a.enabled) return false;
    if (!ALERT_PLANS.includes(await planKeyOf(business._id))) return false;

    // Tope diario por negocio (reclamo atómico: varias instancias no se pasan del tope).
    const day = todayMx();
    const claim = await Business.updateOne(
      a.day === day
        ? { _id: business._id, 'whatsappAlerts.day': day, 'whatsappAlerts.sentToday': { $lt: env.ownerAlerts.dailyMax } }
        : { _id: business._id, 'whatsappAlerts.day': a.day || '' },
      a.day === day ? { $inc: { 'whatsappAlerts.sentToday': 1 } } : { $set: { 'whatsappAlerts.day': day, 'whatsappAlerts.sentToday': 1 } },
      { timestamps: false }
    );
    if (!claim.modifiedCount) return false;

    const owner = await User.findById(business.owner).select('name').lean();
    const first = param((owner?.name || '').split(' ')[0], 40, 'hola');
    const biz = param(business.name, 60, 'tu negocio');
    const who = param(data.contactName, 40, 'Un cliente');
    const bodyParams =
      kind === 'lead'
        ? [first, biz, param(`${who}, ${data.reason || 'quiere comprar o agendar'}`, 160, who)]
        : kind === 'attention'
          ? [first, biz, param(data.reason, 160, 'no lo especificó')]
          : [first, biz, String(Math.max(1, Number(data.count) || 1))];

    const r = await deps.sendTemplate({
      phoneNumberId: env.ownerAlerts.phoneNumberId,
      to: a.waId,
      templateName: ALERT_TEMPLATES[kind],
      languageCode: 'es_MX',
      bodyParams,
    });
    await Business.updateOne(
      { _id: business._id },
      { $set: { 'whatsappAlerts.lastError': r.ok ? '' : String(r.error || 'error').slice(0, 200) } },
      { timestamps: false }
    );
    return Boolean(r.ok);
  } catch (err) {
    logger.warn(`Aviso al dueño por WhatsApp (${kind}): ${err.message}`);
    return false;
  }
}
