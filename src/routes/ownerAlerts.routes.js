import { Router } from 'express';
import { requireAuth } from '../middleware/auth.middleware.js';
import { requireBusiness, requireBusinessRole } from '../middleware/tenant.middleware.js';
import { requireRecentAuth } from '../middleware/stepUp.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import * as alerts from '../controllers/ownerAlerts.controller.js';

/** Avisos al dueño por WhatsApp: solo el DUEÑO (no colaboradores). */
const router = Router();
router.use(requireAuth, requireBusiness, requireBusinessRole('owner'));

router.get('/', alerts.getAlerts);
router.post('/code', requireRecentAuth, alerts.createCode);
router.patch('/', validate(alerts.updateAlertsSchema), alerts.updateAlerts);
router.delete('/', alerts.deleteAlerts);

export default router;
