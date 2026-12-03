import { afterEach, beforeEach, test, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import nodemailer from 'nodemailer';
import { getReportBounds, buildReportMatches } from '../src/modules/reports/reportFilters.js';
import { literalSearch, pickFields, validateInputShape } from '../src/helper/utils/inputSecurity.js';
import { Income } from '../src/modules/income/income.model.js';
import { Expense } from '../src/modules/expense/expense.model.js';
import { Budget } from '../src/modules/budget/budget.model.js';
import { SavingsAccount } from '../src/modules/savingsAccount/savingsAccount.model.js';
import { Category } from '../src/modules/category/category.model.js';
import { incomeService } from '../src/modules/income/income.service.js';
import { expenseService } from '../src/modules/expense/expense.service.js';
import { budgetService } from '../src/modules/budget/budget.service.js';
import { savingsAccountService } from '../src/modules/savingsAccount/savingsAccount.service.js';
import { categoryService } from '../src/modules/category/category.service.js';

process.env.MONGO_URI = 'mongodb://127.0.0.1/security-test-unused';
process.env.AUTH_SECRET = 'security-test-secret-for-local-tests-only';
process.env.BREVO_SMTP_USER = 'test';
process.env.BREVO_SMTP_PASS = 'test';
const { User } = await import('../src/modules/auth/user.model.js');
const { authService } = await import('../src/modules/auth/auth.service.js');
const { createAuthToken, verifyAuthToken } = await import('../src/helper/utils/authToken.js');
const owner = new mongoose.Types.ObjectId();
const other = new mongoose.Types.ObjectId();
afterEach(() => mock.restoreAll());

test('search is bounded literal text, including regex metacharacters', () => {
  const regex = literalSearch('(a+)+$[test].*');
  assert.ok(regex.test('Payment: (a+)+$[test].*'));
  assert.ok(!regex.test('aaaaaaaaaaaaaa'));
  assert.throws(() => literalSearch('x'.repeat(101)), { statusCode: 400 });
  assert.throws(() => literalSearch({ $ne: '' }), { statusCode: 400 });
});

test('HTTP input rejects Mongo operators, dotted keys, pollution keys and ambiguous queries', () => {
  for (const request of [
    { body: { $set: { amount: 1 } }, query: {} },
    { body: { 'account.createdBy': 'other' }, query: {} },
    { body: JSON.parse('{"__proto__":{"polluted":true}}'), query: {} },
    { body: {}, query: { category: { $ne: '' } } },
    { body: {}, query: { search: ['a', 'b'] } },
    { body: [], query: {} },
  ]) {
    let error;
    validateInputShape(request, {}, (value) => { error = value; });
    assert.equal(error?.statusCode, 400);
  }
  let error;
  validateInputShape({ body: { title: 'Ordinary text with $ and dots.' }, query: { search: 'a+b' } }, {}, (value) => { error = value; });
  assert.equal(error, undefined);
  assert.deepEqual(pickFields({ title: 'Allowed', createdBy: other, $set: { amount: 1 } }, ['title']), { title: 'Allowed' });
});

const match = (record, filter) => Object.entries(filter).every(([key, value]) => {
  if (key === '$and') return value.every((entry) => match(record, entry));
  if (key === '$or') return value.some((entry) => match(record, entry));
  if (value && typeof value === 'object' && !mongoose.isValidObjectId(value)) {
    if ('$lt' in value) return record[key] < value.$lt;
    if ('$gt' in value) return record[key] > value.$gt;
    if ('$exists' in value) return (record[key] !== undefined) === value.$exists;
  }
  return value === null ? record[key] == null : String(record[key]) === String(value);
});
const query = (value) => ({ select() { return this; }, lean() { return this; }, then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } });

test('private and ownerless financial records cannot be read, changed or removed by another account', async () => {
  for (const [Model, service] of [[Income, incomeService], [Expense, expenseService], [Budget, budgetService]]) {
    for (const createdBy of [null, other]) {
      const record = { publicId: 'TEST1', createdBy };
      mock.method(Model, 'findOne', (filter) => query(match(record, filter) ? record : null));
      mock.method(Model, 'findOneAndUpdate', (filter) => query(match(record, filter) ? record : null));
      mock.method(Model, 'findOneAndDelete', (filter) => query(match(record, filter) ? record : null));
      await assert.rejects(service.getById(owner, 'TEST1'), { statusCode: 404 });
      await assert.rejects(service.update(owner, 'TEST1', { amount: 5 }), { statusCode: 404 });
      await assert.rejects(service.remove(owner, 'TEST1'), { statusCode: 404 });
      mock.restoreAll();
    }
  }
});

test('update allowlists preserve ownership, identity and savings links', async () => {
  const attack = { createdBy: other, publicId: 'STOLEN', _id: other, $set: { createdBy: other }, savingsEntry: other };
  for (const [Model, service, payload] of [
    [Income, incomeService, { amount: 25 }], [Expense, expenseService, { amount: 25 }],
    [Budget, budgetService, { amount: 25 }], [Category, categoryService, { icon: 'Coffee' }],
    [SavingsAccount, savingsAccountService, { name: 'Updated name' }],
  ]) {
    let update;
    mock.method(Model, 'findOne', () => query({ publicId: 'OWN1', createdBy: owner }));
    mock.method(Model, 'findOneAndUpdate', (filter, value) => { update = value; return query({ ...value, id: 'OWN1' }); });
    await service.update(owner, 'OWN1', { ...attack, ...payload });
    assert.equal(update.publicId, undefined);
    assert.equal(update._id, undefined);
    assert.equal(update.$set, undefined);
    assert.equal(update.savingsEntry, undefined);
    assert.ok(update.createdBy == null || String(update.createdBy) === String(owner));
    for (const [key, value] of Object.entries(payload)) assert.equal(update[key], value);
    mock.restoreAll();
  }
});

test('JWT rejects extra segments, tampering, and unexpected claim types', () => {
  const token = createAuthToken({ userId: owner, tokenVersion: 0 });
  assert.equal(verifyAuthToken(token).sub, String(owner));
  assert.throws(() => verifyAuthToken(`${token}.extra`), { statusCode: 401 });
  assert.throws(() => verifyAuthToken(`${token.slice(0, -2)}xx`), { statusCode: 401 });
  const sign = (payload) => {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signature = crypto.createHmac('sha256', process.env.AUTH_SECRET).update(`${header}.${body}`).digest('base64url');
    return `${header}.${body}.${signature}`;
  };
  assert.throws(() => verifyAuthToken(sign({ sub: { $ne: null }, tokenVersion: 0, iat: 1, exp: 'later' })), { statusCode: 401 });
});

test('async password hashing preserves compatibility with stored scrypt passwords', async () => {
  const salt = 'a'.repeat(32);
  const legacy = `${salt}:${crypto.scryptSync('Old password 123', salt, 64).toString('hex')}`;
  const user = new User({ email: 'test@example.test', passwordHash: legacy });
  assert.equal(await user.verifyPassword('Old password 123'), true);
  assert.equal(await user.verifyPassword('Wrong password'), false);
  await user.setPassword('New password 123');
  assert.equal(await user.verifyPassword('New password 123'), true);
});

let resetUser;
let emails;
beforeEach(() => {
  emails = [];
  mock.method(nodemailer, 'createTransport', () => ({ sendMail: async (mail) => { emails.push(mail); } }));
});
const resetAdapter = () => {
  mock.method(User, 'findOneAndUpdate', (filter, update) => {
    if (!match(resetUser, filter)) return query(null);
    Object.assign(resetUser, update.$set || {});
    for (const [key, value] of Object.entries(update.$inc || {})) resetUser[key] = (resetUser[key] || 0) + value;
    return query({ ...resetUser });
  });
};

test('password reset caps guesses per account even across parallel requests', async () => {
  resetUser = { _id: owner, email: 'reset@example.test', tokenVersion: 0, passwordResetOtpHash: crypto.createHash('sha256').update('123456').digest('hex'), passwordResetOtpExpiresAt: new Date(Date.now() + 60000), passwordResetOtpAttempts: 0 };
  resetAdapter();
  const guesses = await Promise.allSettled(Array.from({ length: 8 }, () => authService.resetPassword({ email: resetUser.email, otp: '000000', password: 'New password 123' })));
  assert.ok(guesses.every((result) => result.status === 'rejected'));
  assert.equal(resetUser.passwordResetOtpAttempts, 5);
  await assert.rejects(authService.resetPassword({ email: resetUser.email, otp: '123456', password: 'New password 123' }), { statusCode: 400 });
});

test('one-time reset code cannot be replayed concurrently and revokes earlier sessions', async () => {
  resetUser = { _id: owner, email: 'reset@example.test', tokenVersion: 2, passwordResetOtpHash: crypto.createHash('sha256').update('123456').digest('hex'), passwordResetOtpExpiresAt: new Date(Date.now() + 60000), passwordResetOtpAttempts: 0 };
  resetAdapter();
  const results = await Promise.allSettled([1, 2].map(() => authService.resetPassword({ email: resetUser.email, otp: '123456', password: 'New password 123' })));
  assert.equal(results.filter((item) => item.status === 'fulfilled').length, 1);
  assert.equal(resetUser.tokenVersion, 3);
  assert.equal(resetUser.passwordResetOtpHash, null);
  assert.equal(await new User({ passwordHash: resetUser.passwordHash }).verifyPassword('New password 123'), true);
});

test('reset emails escape names, use a cooldown, and never send mail through the test network', async () => {
  resetUser = { _id: owner, email: 'reset@example.test', name: '<img src=x>', passwordResetRequestedAt: null };
  resetAdapter();
  const first = await authService.forgotPassword({ email: resetUser.email });
  await authService.forgotPassword({ email: resetUser.email });
  const unknown = await authService.forgotPassword({ email: 'missing@example.test' });
  assert.deepEqual(unknown, first);
  assert.equal(emails.length, 1);
  assert.ok(emails[0].html.includes('&lt;img src=x&gt;'));
  assert.ok(!emails[0].html.includes('<img src=x>'));
});


test('server-generated date and indexed income ranges survive query sanitization', () => {
  const range = getReportBounds({ preset: 'custom', startDate: '2026-11-01', endDate: '2026-11-30' });
  const filters = buildReportMatches({ createdBy: owner }, {}, range);
  mongoose.sanitizeFilter(filters.income);
  mongoose.sanitizeFilter(filters.expense);
  assert.equal(filters.income.year, 2026);
  assert.equal(filters.income.month.$gte, 11);
  assert.equal(filters.income.month.$lt, 12);
  assert.equal(filters.income.month.$eq, undefined);
  assert.equal(filters.expense.date.$eq, undefined);
  assert.equal(filters.expense.date.$gte.toISOString(), '2026-11-01T00:00:00.000Z');
});


test('concurrent sign-outs revoke sessions with atomic version increments', async () => {
  let version = 1;
  mock.method(User, 'updateOne', async (filter, update) => {
    assert.equal(String(filter._id), String(owner));
    version += update.$inc.tokenVersion;
    return { matchedCount: 1 };
  });
  await Promise.all([authService.logout(owner), authService.logout(owner)]);
  assert.equal(version, 3);
});
