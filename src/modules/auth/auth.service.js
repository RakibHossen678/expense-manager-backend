import mongoose from 'mongoose';
import { ApiError } from '../../errors/ApiError.js';
import { buildPublicId } from '../../helper/utils/publicId.js';
import { createAuthToken } from '../../helper/utils/authToken.js';
import crypto from 'node:crypto';
import { sendMail } from '../../helper/utils/mailer.js';
import { User } from './user.model.js';

const sanitizeUser = (user) => ({
  id: user.publicId || user._id.toString(),
  name: user.name || '',
  email: user.email,
  tokenVersion: user.tokenVersion,
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
});

const OTP_TTL_MINUTES = 15;
const OTP_LENGTH = 6;

const generateOtp = () => String(crypto.randomInt(0, 10 ** OTP_LENGTH)).padStart(OTP_LENGTH, '0');

const hashOtp = (otp) => crypto.createHash('sha256').update(otp).digest('hex');

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));

const buildOtpEmail = ({ name, otp }) => ({
  subject: 'Your Expense Manager password reset OTP',
  text: `Hello ${name || 'there'}, your password reset OTP is ${otp}. It expires in ${OTP_TTL_MINUTES} minutes.`,
  html: `
    <div style="font-family:Arial,sans-serif;line-height:1.6;color:#111827">
      <h2 style="margin:0 0 12px">Password reset OTP</h2>
      <p>Hello ${escapeHtml(name || 'there')},</p>
      <p>Your one-time password is:</p>
      <div style="font-size:28px;letter-spacing:6px;font-weight:700;padding:16px 18px;border:1px solid #d1d5db;border-radius:12px;display:inline-block">${otp}</div>
      <p style="margin-top:16px">It expires in ${OTP_TTL_MINUTES} minutes.</p>
      <p>If you did not request this, you can ignore this email.</p>
    </div>
  `,
});

const register = async ({ name = '', email, password }) => {
  const existingUser = await User.findOne({ email });
  if (existingUser) {
    throw new ApiError(409, 'An account with that email already exists');
  }

  const user = new User({
    publicId: await buildPublicId('user', 'USR'),
    name,
    email,
  });
  await user.setPassword(password);

  await user.save();

  return {
    user: sanitizeUser(user),
    token: createAuthToken({
      userId: user._id,
      tokenVersion: user.tokenVersion,
    }),
  };
};

const login = async ({ email, password }) => {
  const user = await User.findOne({ email }).select('+passwordHash');

  if (!user || !(await user.verifyPassword(password))) {
    throw new ApiError(401, 'Invalid email or password');
  }

  return {
    user: sanitizeUser(user),
    token: createAuthToken({
      userId: user._id,
      tokenVersion: user.tokenVersion,
    }),
  };
};

const me = async (userId) => {
  const user = await User.findById(userId);
  if (!user) {
    throw new ApiError(404, 'User not found');
  }

  return sanitizeUser(user);
};

const logout = async (userId) => {
  const result = await User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
  if (!result.matchedCount) throw new ApiError(404, 'User not found');
  return true;
};

const resetMessage = { message: 'If an account exists for that email, an OTP has been sent' };
const invalidOtp = () => new ApiError(400, 'OTP is invalid or expired');

const forgotPassword = async ({ email }) => {
  const otp = generateOtp();
  const otpHash = hashOtp(otp);
  const now = new Date();
  const user = await User.findOneAndUpdate({
    email,
    $or: [
      { passwordResetRequestedAt: null },
      { passwordResetRequestedAt: mongoose.trusted({ $lt: new Date(now.getTime() - 60000) }) },
    ],
  }, { $set: {
    passwordResetOtpHash: otpHash,
    passwordResetOtpExpiresAt: new Date(now.getTime() + OTP_TTL_MINUTES * 60000),
    passwordResetOtpAttempts: 0,
    passwordResetRequestedAt: now,
  } }, { returnDocument: 'after' });
  if (!user) return resetMessage;
  try {
    await sendMail({ to: user.email, ...buildOtpEmail({ name: user.name, otp }) });
  } catch {
    await User.updateOne({ _id: user._id, passwordResetOtpHash: otpHash }, { $set: { passwordResetOtpHash: null, passwordResetOtpExpiresAt: null } });
    // Keep the public response identical whether the account or mail service exists.
    console.error('Password reset email could not be delivered');
  }
  return resetMessage;
};

const resetPassword = async ({ email, otp, password }) => {
  // Reserve an attempt atomically so parallel/distributed guesses cannot bypass the cap.
  const user = await User.findOneAndUpdate({
    email,
    passwordResetOtpExpiresAt: mongoose.trusted({ $gt: new Date() }),
    $or: [
      { passwordResetOtpAttempts: mongoose.trusted({ $lt: 5 }) },
      { passwordResetOtpAttempts: mongoose.trusted({ $exists: false }) },
    ],
  }, { $inc: { passwordResetOtpAttempts: 1 } }, { returnDocument: 'after' })
    .select('+passwordResetOtpHash');
  if (!user?.passwordResetOtpHash) throw invalidOtp();
  const actual = Buffer.from(hashOtp(otp));
  const expected = Buffer.from(user.passwordResetOtpHash);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) throw invalidOtp();
  const passwordHash = await User.hashPassword(password);
  // Compare and consume the OTP in the same write; it cannot be replayed concurrently.
  const updated = await User.findOneAndUpdate({
    _id: user._id,
    passwordResetOtpHash: user.passwordResetOtpHash,
    passwordResetOtpExpiresAt: mongoose.trusted({ $gt: new Date() }),
  }, {
    $set: { passwordHash, passwordResetOtpHash: null, passwordResetOtpExpiresAt: null, passwordResetOtpAttempts: 0 },
    $inc: { tokenVersion: 1 },
  }, { returnDocument: 'after' });
  if (!updated) throw invalidOtp();
  return true;
};

export const authService = {
  register,
  login,
  me,
  logout,
  forgotPassword,
  resetPassword,
};
