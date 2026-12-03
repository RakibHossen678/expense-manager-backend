import mongoose from 'mongoose';
import { baseModelPlugin } from '../../utils/baseModelPlugin.js';

const savingsGoalSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Goal name is required'],
    trim: true,
    maxlength: [100, 'Goal name is too long'],
  },
  targetAmount: {
    type: Number,
    required: [true, 'Target amount is required'],
    min: [0.01, 'Target amount must be greater than 0'],
  },
  currentAmount: {
    type: Number,
    default: 0,
    min: [0, 'Current amount cannot be negative'],
  },
  targetDate: {
    type: Date,
    default: null,
  },
  priority: {
    type: String,
    enum: ['low', 'medium', 'high'],
    default: 'medium',
  },
  account: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'SavingsAccount',
    default: null,
  },
  status: {
    type: String,
    enum: ['active', 'completed', 'archived'],
    default: 'active',
    index: true,
  },
  completedAt: {
    type: Date,
    default: null,
  },
  description: {
    type: String,
    default: '',
    trim: true,
    maxlength: [700, 'Description is too long'],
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

savingsGoalSchema.pre('save', function updateCompletion() {
  if (this.currentAmount >= this.targetAmount && this.status === 'active') {
    this.status = 'completed';
    this.completedAt = new Date();
  }
});

savingsGoalSchema.index({ createdBy: 1, createdAt: -1 });

savingsGoalSchema.plugin(baseModelPlugin);

export const SavingsGoal = mongoose.model('SavingsGoal', savingsGoalSchema);
