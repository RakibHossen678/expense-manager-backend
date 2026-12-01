import mongoose from 'mongoose';
import { baseModelPlugin } from '../../utils/baseModelPlugin.js';

const savingsAccountSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Account name is required'],
    trim: true,
    maxlength: [80, 'Account name is too long'],
  },
  balance: {
    type: Number,
    default: 0,
    min: [0, 'Account balance cannot be negative'],
  },
  color: {
    type: String,
    default: '#2f6b5e',
    trim: true,
  },
  icon: {
    type: String,
    default: 'PiggyBank',
    trim: true,
  },
  description: {
    type: String,
    default: '',
    trim: true,
    maxlength: [500, 'Description is too long'],
  },
  publicId: {
    type: String,
    unique: true,
    sparse: true,
    index: true,
    trim: true,
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: [true, 'Creator is required'],
    index: true,
  },
});

savingsAccountSchema.index({ createdBy: 1, name: 1 }, { unique: true });
savingsAccountSchema.plugin(baseModelPlugin);

export const SavingsAccount = mongoose.model('SavingsAccount', savingsAccountSchema);
