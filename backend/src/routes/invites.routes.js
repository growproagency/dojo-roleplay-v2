import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { validateBody } from '../middleware/validate.middleware.js';
import { authMiddleware } from '../middleware/auth.middleware.js';
import { getInviteHandler, acceptInviteHandler, resendInviteAccessHandler } from '../controllers/invites.controller.js';
import { acceptInviteSchema } from '../schemas/auth.schema.js';

const router = Router();

// Sends email, so kept tight. Supabase also throttles each address.
const resendAccessLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many email requests. Try again later.', status: 429 } },
});

// Preview stays public so invitees can inspect the invite before creating an account.
router.get('/:token', getInviteHandler);
router.post('/:token/accept', authMiddleware, validateBody(acceptInviteSchema), acceptInviteHandler);
router.post('/:token/send-access-link', resendAccessLimiter, resendInviteAccessHandler);
export default router;
