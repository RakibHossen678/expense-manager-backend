import { Router } from 'express';
import mongoose from 'mongoose';
import { asyncHandler } from '../../helper/utils/asyncHandler.js';
import { ApiError } from '../../errors/ApiError.js';
import { writeRateLimiter } from '../../middlewares/rateLimiter.js';

const Vault = mongoose.model('Vault', new mongoose.Schema({
  _id: mongoose.Schema.Types.ObjectId,
  revision: Number,
  salt: String,
  iv: String,
  ciphertext: String,
}, { versionKey: false }));

function validBase64(value, minBytes, maxBytes) {
  if (typeof value !== 'string' || value.length > Math.ceil(maxBytes / 3) * 4) return false;
  const decoded = Buffer.from(value, 'base64');
  return decoded.length >= minBytes && decoded.length <= maxBytes && decoded.toString('base64') === value;
}

const router = Router();
router.get('/', asyncHandler(async (req, res) => {
  const record = await Vault.findById(req.user.id).select('-_id').lean();
  res.json({ data: record });
}));

router.put('/', writeRateLimiter, asyncHandler(async (req, res) => {
  const { account, revision, salt, iv, ciphertext } = req.body || {};
  if (account !== req.user.publicId) throw new ApiError(403, 'The signed-in account changed.');
  if (!Number.isSafeInteger(revision) || revision < 0 || !validBase64(salt, 16, 16) ||
      !validBase64(iv, 12, 12) || !validBase64(ciphertext, 18, 512 * 1024)) {
    throw new ApiError(400, 'Invalid or oversized encrypted vault.');
  }

  const conflict = () => new ApiError(409, 'Vault changed on another device. Lock and reopen it to reload.');
  if (!revision) {
    try { await Vault.create({ _id: req.user.id, revision: 1, salt, iv, ciphertext }); }
    catch (error) { if (error.code === 11000) throw conflict(); throw error; }
  } else {
    const result = await Vault.updateOne({ _id: req.user.id, revision, salt }, {
      $set: { iv, ciphertext }, $inc: { revision: 1 },
    });
    if (!result.matchedCount) throw conflict();
  }
  res.json({ data: { revision: revision + 1 } });
}));
export default router;
