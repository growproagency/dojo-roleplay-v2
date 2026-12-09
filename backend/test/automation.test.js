import assert from 'node:assert/strict';
import test from 'node:test';
import { highLevelPaymentCompletedSchema } from '../src/schemas/automation.schema.js';
import { resolvePaymentTarget } from '../src/services/automation.service.js';
import { isEmailExistsError } from '../src/services/invites.service.js';

const validPayment = {
  schoolName: 'Tiger Martial Arts',
  fullName: 'Matt Geier',
  email: ' Matt@Example.com ',
  plan: 'team',
  paymentId: 'sub_123',
};

test('payment schema requires paymentId and normalizes email', () => {
  const ok = highLevelPaymentCompletedSchema.validate(validPayment);
  assert.equal(ok.error, undefined);
  assert.equal(ok.value.email, 'matt@example.com');

  const { paymentId: _omit, ...withoutPayment } = validPayment;
  assert.ok(highLevelPaymentCompletedSchema.validate(withoutPayment).error);
});

test('a purchase never joins a school matched by name', () => {
  assert.deepEqual(resolvePaymentTarget({ user: null, openInvite: null }), { kind: 'new_school', schoolId: null });
});

test('an existing school admin upgrades their own school', () => {
  const user = { role: 'school_admin', schoolId: 7 };
  assert.deepEqual(resolvePaymentTarget({ user, openInvite: { schoolId: 9 } }), { kind: 'existing_school', schoolId: 7 });
});

test('a repeat purchase before signing up reuses the invited school', () => {
  assert.deepEqual(resolvePaymentTarget({ user: null, openInvite: { schoolId: 9 } }), { kind: 'pending_invite', schoolId: 9 });
  const staff = { role: 'staff', schoolId: 3 };
  assert.deepEqual(resolvePaymentTarget({ user: staff, openInvite: null }), { kind: 'new_school', schoolId: null });
});

test('a platform admin email is refused', () => {
  assert.throws(() => resolvePaymentTarget({ user: { role: 'global_admin' }, openInvite: null }), /FORBIDDEN/);
});

test('email_exists is recognised from code or legacy message', () => {
  assert.equal(isEmailExistsError({ code: 'email_exists', status: 422 }), true);
  assert.equal(isEmailExistsError({ status: 422, message: 'A user with this email address has already been registered' }), true);
  assert.equal(isEmailExistsError({ status: 429, code: 'over_email_send_rate_limit' }), false);
});
