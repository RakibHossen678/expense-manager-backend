import mongoose from 'mongoose';
import { baseModelPlugin } from '../../utils/baseModelPlugin.js';

const repaymentSchema = new mongoose.Schema({
  amount: { type: Number, required: true, min: 0.01 },
  date: { type: Date, required: true },
  note: { type: String, trim: true, maxlength: 500, default: '' },
});

const loanSchema = new mongoose.Schema({
  type: { type: String, enum: ['loan', 'borrow'], required: true },
  person: { type: String, required: true, trim: true, maxlength: 100 },
  amount: { type: Number, required: true, min: 0.01 },
  date: { type: Date, required: true },
  dueDate: { type: Date, default: null },
  note: { type: String, trim: true, maxlength: 500, default: '' },
  repayments: { type: [repaymentSchema], default: [] },
  publicId: { type: String, unique: true, sparse: true, index: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
}, { optimisticConcurrency: true });

export const paidAmount = (loan) => loan.repayments.reduce((sum, item) => sum + Math.round(item.amount * 100), 0) / 100;
loanSchema.virtual('paidAmount').get(function () { return paidAmount(this); });
loanSchema.virtual('remainingAmount').get(function () { return (Math.round(this.amount * 100) - Math.round(paidAmount(this) * 100)) / 100; });
loanSchema.virtual('status').get(function () { return this.remainingAmount === 0 ? 'settled' : 'active'; });
loanSchema.index({ createdBy: 1, date: -1 });
loanSchema.plugin(baseModelPlugin);

export const Loan = mongoose.model('Loan', loanSchema);
