import { Loan } from './loan.model.js';
import { buildOwnerScope } from '../savingsAccount/savingsAccount.service.js';

// Each movement belongs to its own date: a repayment this month can belong
// to a loan issued in an earlier month. Work in cents to avoid rounding drift.
export const summarizeLoanCashflow = (loans, range = null) => {
  const inRange = (date) => !range || (new Date(date) >= range.start && new Date(date) < range.end);
  let cents = 0;
  for (const loan of loans) {
    const direction = loan.type === 'borrow' ? 1 : -1;
    if (inRange(loan.date)) cents += direction * Math.round(loan.amount * 100);
    for (const payment of loan.repayments) {
      if (inRange(payment.date)) cents -= direction * Math.round(payment.amount * 100);
    }
  }
  return cents / 100;
};

export const getLoanCashflowRecords = (userId) => Loan.find(buildOwnerScope(userId))
  .select('type amount date repayments.amount repayments.date').lean();

export const getLoanCashflow = async (userId, range = null) =>
  summarizeLoanCashflow(await getLoanCashflowRecords(userId), range);
