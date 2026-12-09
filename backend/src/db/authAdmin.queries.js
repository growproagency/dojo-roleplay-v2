import { supabase } from './supabase.js';

// The emails below are sent by Supabase Auth through the project's custom
// SMTP (Resend), using the templates in supabase/templates.

// "Invite user" email. Creates the auth user, or re-sends to one who never
// confirmed. Throws email_exists for a confirmed user.
export async function inviteAuthUser(email, { data, redirectTo }) {
  const { data: result, error } = await supabase.auth.admin.inviteUserByEmail(email, { data, redirectTo });
  if (error) throw error;
  return result.user;
}

// "Magic link" email for an existing user. Never creates an account.
export async function sendMagicLink(email, { redirectTo }) {
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: redirectTo, shouldCreateUser: false },
  });
  if (error) throw error;
}

export async function generateRecoveryLink(email, redirectTo) {
  const { data, error } = await supabase.auth.admin.generateLink({
    type: 'recovery',
    email,
    options: { redirectTo },
  });
  if (error) throw error;
  return {
    actionLink: data.properties.action_link,
    redirectTo: data.properties.redirect_to,
    verificationType: data.properties.verification_type,
    userEmail: data.user?.email ?? email,
  };
}
