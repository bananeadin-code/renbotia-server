import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { Business } from '../models/Business.js';
import {
  ALERT_PLANS,
  alertsConfigured,
  alertsView,
  createAlertCode,
  planKeyOf,
  setAlertsEnabled,
  unlinkAlerts,
} from '../services/ownerAlerts.service.js';

/** Avisos al dueño por WhatsApp (Pro/Elite). Solo el dueño del negocio. */

async function load(req) {
  const business = await Business.findById(req.businessId).select('name owner whatsappAlerts').lean();
  if (!business) throw ApiError.notFound('Negocio no encontrado');
  return business;
}

/** GET /api/owner-alerts */
export const getAlerts = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await alertsView(await load(req)) });
});

/** POST /api/owner-alerts/code — código para mandar al WhatsApp de RenBotIA. */
export const createCode = asyncHandler(async (req, res) => {
  if (!alertsConfigured()) throw new ApiError(503, 'Los avisos por WhatsApp aún no están disponibles.', { code: 'ALERTS_OFF' });
  const planKey = await planKeyOf(req.businessId);
  if (!ALERT_PLANS.includes(planKey)) {
    throw new ApiError(403, 'Los avisos por WhatsApp son de los planes Pro y Elite.', {
      code: 'PLAN_REQUIRED',
      requiredPlans: ALERT_PLANS,
      currentPlan: planKey,
    });
  }
  const { code, expiresAt } = await createAlertCode(req.businessId);
  res.json({ success: true, data: { code, expiresAt } });
});

export const updateAlertsSchema = z.object({ enabled: z.boolean() });

/** PATCH /api/owner-alerts — encender o apagar (sin desvincular). */
export const updateAlerts = asyncHandler(async (req, res) => {
  await setAlertsEnabled(req.businessId, req.body.enabled);
  res.json({ success: true, data: await alertsView(await load(req)) });
});

/** DELETE /api/owner-alerts — desvincula el número. */
export const deleteAlerts = asyncHandler(async (req, res) => {
  await unlinkAlerts(req.businessId);
  res.json({ success: true, data: await alertsView(await load(req)) });
});

