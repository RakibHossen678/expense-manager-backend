import mongoose from 'mongoose';
import { baseModelPlugin } from '../../utils/baseModelPlugin.js';

const savingsEntrySchema = new mongoose.Schema({
  amount: {
    type: Number,
    required: [true, 'Amount is required'],
    min: [0.01, 'Amount must be greater than 0'],
  },
  type: {
    type: String,
    enum: ['deposit', 'withdrawal', 'spend'],
    required: [true, 'Entry type is required'],
    index: true,
  },
  category: {
    type: String,
    default: 'Others',
    trim: true,
    maxlength: 40,
  },
  account: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'SavingsAccount',
    required: [true, 'Savings account is required'],
    index: true,
  },
  goal: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'SavingsGoal',
    default: null,
    index: true,
  },
  date: {
    type: Date,
    required: [true, 'Date is required'],
    default: Date.now,
    index: true,
  },
  reason: {
    type: String,
    default: '',
    trim: true,
    maxlength: [140, 'Reason is too long'],
  },
  note: {
    type: String,
    default: '',
    trim: true,
    maxlength: [500, 'Note is too long'],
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

savingsEntrySchema.index({ createdBy: 1, date: -1, createdAt: -1 });

savingsEntrySchema.plugin(baseModelPlugin);

export const SavingsEntry = mongoose.model('SavingsEntry', savingsEntrySchema);
