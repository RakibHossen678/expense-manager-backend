import { SavingsEntry } from './savingsEntry.model.js';
import { buildOwnerScope } from '../savingsAccount/savingsAccount.service.js';

export const summarizeSavings = (rows) => {
  const amount = (type) => rows.find((row) => row._id === type)?.total || 0;
  const deposits = amount('deposit');
  const withdrawals = amount('withdrawal');
  const spending = amount('spend');
  return { deposits, withdrawals, spending, netSavings: deposits - withdrawals - spending };
};

export const getSavingsCashflow = async (userId, range = null) => summarizeSavings(
  await SavingsEntry.aggregate([
    { $match: { ...buildOwnerScope(userId), ...(range ? { date: { $gte: range.start, $lt: range.end } } : {}) } },
    { $group: { _id: '$type', total: { $sum: '$amount' } } },
  ]),
);

// Expenses already include purchases funded by savings. Add those back here
// because the money left the available balance when it was deposited.
export const calculateAvailableMoney = (income, expenses, cashflow) =>
  income - expenses - cashflow.deposits + cashflow.withdrawals + cashflow.spending;
