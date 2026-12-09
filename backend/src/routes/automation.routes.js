import express from 'express';
import rateLimit from 'express-rate-limit';
import { highLevelPaymentCompletedHandler } from '../controllers/automation.controller.js';
import { automationAuth } from '../middleware/automationAuth.middleware.js';
import { validateBody } from '../middleware/validate.middleware.js';
import { highLevelPaymentCompletedSchema } from '../schemas/automation.schema.js';

const router = express.Router();

// Server-to-server only (n8n). Successful calls are not counted, so order
// volume is never throttled, while secret guessing is.
const automationFailureLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many failed automation requests', status: 429 } },
});

router.post(
  '/highlevel/payment-completed',
  automationFailureLimiter,
  automationAuth,
  validateBody(highLevelPaymentCompletedSchema),
  highLevelPaymentCompletedHandler
);

export default router;
