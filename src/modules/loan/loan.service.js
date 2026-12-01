import { Loan, paidAmount } from './loan.model.js';
import { ApiError } from '../../errors/ApiError.js';
import { buildDocumentIdentityFilter, buildPublicId } from '../../helper/utils/publicId.js';

const scope = (userId, id) => ({ $and: [{ createdBy: userId }, buildDocumentIdentityFilter(id)] });
const find = async (userId, id) => {
  const loan = await Loan.findOne(scope(userId, id));
  if (!loan) throw new ApiError(404, 'Loan or borrow record not found');
  return loan;
};
const save = async (loan) => {
  try { return await loan.save(); }
  catch (error) {
    if (error.name === 'VersionError') throw new ApiError(409, 'This record changed. Refresh and try again.');
    throw error;
  }
};
const details = ({ type, person, amount, date, dueDate, note = '' }) => ({ type, person, amount, date, dueDate: dueDate || null, note });
const validateDates = (loan) => {
  if (loan.dueDate && new Date(loan.dueDate) < new Date(loan.date)) throw new ApiError(400, 'Due date cannot be before the start date');
  if (loan.repayments.some((payment) => new Date(payment.date) < new Date(loan.date))) throw new ApiError(400, 'Repayment date cannot be before the start date');
};
export const loanService = {
  getAll: (userId) => Loan.find({ createdBy: userId }).sort({ date: -1, createdAt: -1 }),
  create: async (userId, payload) => {
    const loan = new Loan({ ...details(payload), createdBy: userId, publicId: await buildPublicId('loan', 'LN') });
    validateDates(loan);
    return save(loan);
  },
  update: async (userId, id, payload) => {
    const loan = await find(userId, id);
    if (Math.round(payload.amount * 100) < Math.round(paidAmount(loan) * 100)) throw new ApiError(400, 'Amount cannot be less than repayments already recorded');
    loan.set(details(payload));
    validateDates(loan);
    return save(loan);
  },
  remove: async (userId, id) => {
    const loan = await find(userId, id);
    // Include the version so a concurrent repayment cannot be silently deleted.
    const result = await Loan.deleteOne({ ...scope(userId, id), __v: loan.__v });
    if (!result.deletedCount) throw new ApiError(409, 'This record changed. Refresh and try again.');
  },
  repay: async (userId, id, { amount, date, note = '' }) => {
    const loan = await find(userId, id);
    if (Math.round(amount * 100) > Math.round(loan.amount * 100) - Math.round(paidAmount(loan) * 100)) throw new ApiError(400, 'Repayment exceeds the outstanding balance');
    loan.repayments.push({ amount, date, note });
    validateDates(loan);
    return save(loan);
  },
  removeRepayment: async (userId, id, repaymentId) => {
    const loan = await find(userId, id);
    const repayment = loan.repayments.id(repaymentId);
    if (!repayment) throw new ApiError(404, 'Repayment not found');
    repayment.deleteOne();
    return save(loan);
  },
};
