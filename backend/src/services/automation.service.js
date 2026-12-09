import { randomBytes } from 'node:crypto';
import { claimAutomationEvent, updateAutomationEvent } from '../db/automationEvents.queries.js';
import { findOpenSchoolAdminInviteByEmail, insertInvite, updateInvite } from '../db/invites.queries.js';
import { findSchoolById, findSchoolBySlug, insertSchool, updateSchool } from '../db/schools.queries.js';
import { findUserByEmail, normalizeEmail } from '../db/users.queries.js';
import { recordSystemEvent } from './systemEvents.service.js';
import { sendInviteAccessEmail } from './invites.service.js';
import { normalizePlan, PLAN_LIMITS } from '../utils/plans.js';

const SOURCE = 'highlevel';
const PAYMENT_COMPLETED = 'payment_completed';
const GLOBAL_ADMIN_ROLES = ['global_admin', 'admin'];

function slugify(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 57);
}

function isExpired(invite) {
  return new Date(invite.expiresAt) <= new Date();
}

// Accounts are matched by email only, never by school name, so one purchase
// can never reach another customer's school.
//   - existing school admin: the payment updates their own school's plan
//   - open school-admin invite for this email (unpaid retry, expired link):
//     reuse that school, so a repeat purchase never creates a second school
//   - anyone else: a new school and a school-admin invite
export function resolvePaymentTarget({ user, openInvite }) {
  if (user && GLOBAL_ADMIN_ROLES.includes(user.role)) throw new Error('FORBIDDEN');
  if (user?.role === 'school_admin' && user.schoolId) {
    return { kind: 'existing_school', schoolId: user.schoolId };
  }
  if (openInvite?.schoolId) return { kind: 'pending_invite', schoolId: openInvite.schoolId };
  return { kind: 'new_school', schoolId: null };
}

async function createSchoolForPurchase(schoolName, plan) {
  const baseSlug = slugify(schoolName);
  if (!baseSlug) throw new Error('VALIDATION');
  const taken = await findSchoolBySlug(baseSlug);
  const slug = taken ? `${baseSlug}-${randomBytes(3).toString('hex')}` : baseSlug;
  return insertSchool({ name: schoolName.trim(), slug, plan });
}

async function loadSchoolWithPlan(schoolId, plan) {
  const school = await findSchoolById(schoolId);
  if (!school) throw new Error('NOT_FOUND');
  if (school.plan === plan) return school;
  await updateSchool(school.id, { plan });
  return { ...school, plan };
}

async function ensureInvite({ school, email, fullName, openInvite }) {
  const reusable = openInvite && openInvite.schoolId === school.id && !isExpired(openInvite);
  if (!reusable) {
    return insertInvite({ schoolId: school.id, email, fullName, role: 'school_admin', invitedBy: null });
  }
  if (fullName && !openInvite.fullName) {
    await updateInvite(openInvite.id, { fullName });
    return { ...openInvite, fullName };
  }
  return openInvite;
}

async function applyPayment(payload, plan) {
  const email = normalizeEmail(payload.email);
  const fullName = (payload.fullName || payload.ownerName || '').trim() || null;
  const [user, openInvite] = await Promise.all([
    findUserByEmail(email),
    findOpenSchoolAdminInviteByEmail(email),
  ]);
  const target = resolvePaymentTarget({ user, openInvite });

  if (target.kind === 'existing_school') {
    const school = await loadSchoolWithPlan(target.schoolId, plan);
    return { school, invite: null, emailType: null };
  }

  const school = target.kind === 'pending_invite'
    ? await loadSchoolWithPlan(target.schoolId, plan)
    : await createSchoolForPurchase(payload.schoolName, plan);
  const invite = await ensureInvite({ school, email, fullName, openInvite });
  // Sent last, so a failed step never emails a link to a half-made school.
  const emailType = await sendInviteAccessEmail({ email, fullName, token: invite.token });
  return { school, invite, emailType };
}

// Called by n8n after a HighLevel order. Idempotent per paymentId: a repeat
// call for a processed payment changes nothing and sends no email.
export async function processHighLevelPaymentCompleted(payload) {
  const plan = normalizePlan(payload.plan);
  if (!PLAN_LIMITS[plan]) throw new Error('VALIDATION');

  const { eventId, outcome } = await claimAutomationEvent({
    source: SOURCE,
    eventType: PAYMENT_COMPLETED,
    externalId: payload.paymentId,
    payload,
  });
  if (outcome === 'processed') return { duplicate: true, emailed: false, emailType: null };
  if (outcome !== 'claimed') throw new Error('AUTOMATION_BUSY');

  try {
    const { school, invite, emailType } = await applyPayment(payload, plan);
    await updateAutomationEvent(eventId, { status: 'processed', schoolId: school.id, inviteId: invite?.id ?? null });
    return { duplicate: false, emailed: !!emailType, emailType, schoolId: school.id };
  } catch (err) {
    await updateAutomationEvent(eventId, { status: 'failed', errorMessage: err.message }).catch(() => {});
    await recordSystemEvent({
      source: 'automation',
      eventType: 'highlevel_payment_completed_failed',
      severity: 'error',
      message: 'HighLevel payment automation failed',
      externalId: payload.paymentId,
      details: {
        automationEventId: eventId,
        errorCode: err.code || err.message,
        email: payload.email || null,
        schoolName: payload.schoolName || null,
        plan: payload.plan || null,
      },
    });
    throw err;
  }
}
