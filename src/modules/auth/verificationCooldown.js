import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { ApiError } from '../../errors/ApiError.js';

export const VerificationAttempt = mongoose.model('VerificationAttempt', new mongoose.Schema({
  _id: String,
  failures: Number,
  availableAt: Date,
  owner: String,
  expiresAt: { type: Date, expires: 0 },
}, { versionKey: false }));

const DAY = 86_400_000;
const waitError = (seconds) => {
  const error = new ApiError(429, 'Please wait before trying again.');
  error.retryAfterSeconds = seconds;
  return error;
};

// Serialize verification for each email and purpose across API instances.
// A short lease lets a later request recover if a worker stops mid-request.
export async function verifyWithCooldown(purpose, email, verify) {
  const key = purpose + ':' + email.trim().toLowerCase();
  const owner = randomUUID();
  const now = Date.now();
  let attempt;
  try {
    attempt = await VerificationAttempt.findOneAndUpdate({
      _id: key,
      availableAt: mongoose.trusted({ $lte: new Date(now) }),
    }, {
      $set: { owner, availableAt: new Date(now + 60_000), expiresAt: new Date(now + DAY) },
      $setOnInsert: { failures: 0 },
    }, { upsert: true, returnDocument: 'after' });
  } catch (error) {
    if (error.code !== 11000) throw error;
    const active = await VerificationAttempt.findById(key).lean();
    const remaining = Math.ceil((new Date(active?.availableAt).getTime() - Date.now()) / 1000);
    throw waitError(active && !active.owner ? Math.max(1, remaining) : 1);
  }

  let result;
  try {
    result = await verify();
  } catch (error) {
    const incorrect = error.statusCode === (purpose === 'password' ? 401 : 400);
    const failures = attempt.failures + Number(incorrect);
    const seconds = incorrect && failures >= 2 ? 10 * 2 ** Math.min(38, failures - 2) : 0;
    const availableAt = new Date(Date.now() + seconds * 1000);
    await VerificationAttempt.updateOne({ _id: key, owner }, {
      $set: { owner: null, failures, availableAt, expiresAt: new Date(availableAt.getTime() + DAY) },
    });
    if (seconds) throw waitError(seconds);
    throw error;
  }
  await VerificationAttempt.deleteOne({ _id: key, owner });
  return result;
}
