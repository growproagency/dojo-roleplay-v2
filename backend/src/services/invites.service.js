import { config } from '../config/env.js';
import { inviteAuthUser, sendMagicLink } from '../db/authAdmin.queries.js';
import { findInviteByToken, acceptInvite } from '../db/invites.queries.js';
import { findSchoolById } from '../db/schools.queries.js';
import { upsertUser, findUserByEmail, findUsersBySchool, normalizeEmail } from '../db/users.queries.js';
import { recordSystemEvent } from './systemEvents.service.js';
import { getEffectivePlanDetails, hasReachedMemberLimit } from '../utils/plans.js';

function buildInviteLink(token) {
  return `${config.frontendUrl.replace(/\/$/, '')}/invite/${token}`;
}

// Supabase returns email_exists when inviting an email that already has a
// confirmed account; older GoTrue versions only send a 422 with a message.
export function isEmailExistsError(err) {
  if (err?.code === 'email_exists') return true;
  return err?.status === 422 && /already (been )?registered|already exists/i.test(err?.message || '');
}

// Sent by Supabase Auth through Resend. A new buyer gets the "Invite user"
// email and sets a password on the invite page; an existing account gets a
// "Magic link" that signs them in on the same page.
export async function sendInviteAccessEmail({ email, fullName, token }) {
  const inviteLink = buildInviteLink(token);
  try {
    await inviteAuthUser(email, {
      data: { full_name: fullName || '', needs_password: true },
      redirectTo: inviteLink,
    });
    return 'invite';
  } catch (err) {
    if (!isEmailExistsError(err)) throw err;
    await sendMagicLink(email, { redirectTo: inviteLink });
    return 'magic_link';
  }
}

// Emails a fresh sign-in link for an open invite, for when the first one
// expired. Only ever sends to the invite's own email address.
export async function resendInviteAccess(token) {
  const invite = await findInviteByToken(token);
  if (!invite || invite.revokedAt) throw new Error('NOT_FOUND');
  if (invite.acceptedAt) throw new Error('CONFLICT');
  if (new Date(invite.expiresAt) < new Date()) throw new Error('NOT_FOUND');

  await sendInviteAccessEmail({ email: invite.email, fullName: invite.fullName, token: invite.token });
  return { sent: true };
}

export async function getInvitePreview(token) {
  const invite = await findInviteByToken(token);
  if (!invite) throw new Error('NOT_FOUND');
  if (invite.revokedAt) throw new Error('NOT_FOUND');
  if (invite.acceptedAt) throw new Error('CONFLICT');
  if (new Date(invite.expiresAt) < new Date()) throw new Error('NOT_FOUND');

  const school = invite.schoolId ? await findSchoolById(invite.schoolId) : null;
  return { ...invite, school };
}

export async function acceptInviteToken(token, { user: authUser }) {
  let invite = null;
  try {
    invite = await findInviteByToken(token);
    if (!invite) throw new Error('NOT_FOUND');
    if (invite.revokedAt || invite.acceptedAt) throw new Error('CONFLICT');
    if (new Date(invite.expiresAt) < new Date()) throw new Error('NOT_FOUND');

    const normalizedEmail = normalizeEmail(authUser?.email);
    if (!normalizedEmail || normalizedEmail !== normalizeEmail(invite.email)) throw new Error('FORBIDDEN');

    const [school, members] = invite.schoolId
      ? await Promise.all([
        findSchoolById(invite.schoolId),
        findUsersBySchool(invite.schoolId),
      ])
      : [null, []];
    if (invite.schoolId && !school) throw new Error('NOT_FOUND');

    const existingMember = members.find(member => member.email.toLowerCase() === normalizedEmail);
    if (school && !existingMember && hasReachedMemberLimit(school, members.length)) throw new Error('MEMBER_LIMIT_REACHED');

    await upsertUser({
      email: normalizedEmail,
      name: invite.fullName || undefined,
      schoolId: invite.schoolId ?? null,
      role: invite.role || 'staff',
      supabaseAuthId: authUser.supabaseAuthId,
      lastSignedIn: new Date(),
    });

    await acceptInvite(token);

    const user = await findUserByEmail(normalizedEmail);
    return {
      user,
      profile: {
        ...user,
        school: school ? { id: school.id, name: school.name, slug: school.slug, plan: school.plan, memberLimit: school.memberLimit, monthlyRoleplayMinutes: school.monthlyRoleplayMinutes, planDetails: getEffectivePlanDetails(school) } : null,
      },
      school,
    };
  } catch (err) {
    if (invite) {
      await recordSystemEvent({
        source: 'invites',
        eventType: 'invite_accept_failed',
        severity: err.message === 'MEMBER_LIMIT_REACHED' ? 'warning' : 'error',
        message: 'Invite acceptance failed',
        schoolId: invite.schoolId,
        details: {
          inviteId: invite.id,
          inviteEmail: invite.email,
          authEmail: authUser?.email ?? null,
          role: invite.role,
          errorCode: err.message,
          revoked: !!invite.revokedAt,
          accepted: !!invite.acceptedAt,
          expired: invite.expiresAt ? new Date(invite.expiresAt) < new Date() : false,
        },
      });
    }
    throw err;
  }
}
