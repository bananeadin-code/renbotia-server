import { Router } from 'express';
import { requireAuth } from '../middleware/auth.middleware.js';
import { requireRole } from '../middleware/role.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import { ROLES } from '../config/constants.js';
import * as prospect from '../controllers/prospect.controller.js';

/** Prospección directa (equipo de RenBotIA: admin y soporte). */
const router = Router();
const team = [requireAuth, requireRole(ROLES.ADMIN, ROLES.SOPORTE)];

router.get('/', ...team, prospect.listProspects);
router.post('/', ...team, validate(prospect.createProspectSchema), prospect.createProspect);
router.patch('/:id', ...team, validate(prospect.updateProspectSchema), prospect.updateProspect);
router.post('/:id/notes', ...team, validate(prospect.prospectNoteSchema), prospect.addProspectNote);
router.delete('/:id', ...team, prospect.deleteProspect);

export default router;
