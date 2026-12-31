import test from 'node:test';
import assert from 'node:assert/strict';
import { VerificationAttempt, verifyWithCooldown } from '../src/modules/auth/verificationCooldown.js';

for (const [purpose, statusCode] of [['password', 401], ['otp', 400]]) {
  test(purpose + ' verification backs off, rejects early retries and clears on success', async (t) => {
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    let record;
    t.mock.method(VerificationAttempt, 'findOneAndUpdate', async (filter, update) => {
      if (record && record.availableAt > filter.availableAt.$lte) throw Object.assign(new Error(), { code: 11000 });
      record = { failures: 0, ...record, ...update.$set };
      return { ...record };
    });
    t.mock.method(VerificationAttempt, 'findById', () => ({ lean: async () => record }));
    t.mock.method(VerificationAttempt, 'updateOne', async (_, update) => Object.assign(record, update.$set));
    t.mock.method(VerificationAttempt, 'deleteOne', async () => { record = null; });
    let checks = 0;
    const attempt = (valid = false) => verifyWithCooldown(purpose, 'member@example.test', async () => {
      checks++;
      if (!valid) throw Object.assign(new Error(), { statusCode });
      return true;
    });
    await assert.rejects(attempt(), { statusCode });
    for (const seconds of [10, 20, 40, 80]) {
      await assert.rejects(attempt(), { statusCode: 429, retryAfterSeconds: seconds });
      const before = checks;
      now += 1000;
      await assert.rejects(attempt(true), { statusCode: 429, retryAfterSeconds: seconds - 1 });
      assert.equal(checks, before);
      now += (seconds - 1) * 1000;
    }
    assert.equal(await attempt(true), true);
    await assert.rejects(attempt(), { statusCode });
  });
}
