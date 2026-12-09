import Joi from 'joi';

// Sent by n8n after a HighLevel order. paymentId (the HighLevel order or
// subscription id) is required: each payment is applied at most once.
export const highLevelPaymentCompletedSchema = Joi.object({
  schoolName: Joi.string().trim().min(1).max(255).required(),
  fullName: Joi.string().trim().min(1).max(255).optional(),
  ownerName: Joi.string().trim().min(1).max(255).optional(),
  email: Joi.string().trim().lowercase().email().max(254).required(),
  phone: Joi.string().max(32).allow('', null).optional(),
  plan: Joi.string().trim().min(1).max(64).required(),
  paymentId: Joi.string().trim().min(1).max(255).required(),
  highLevelContactId: Joi.string().max(255).allow('', null).optional(),
}).or('fullName', 'ownerName').options({ stripUnknown: true, convert: true, abortEarly: false });
