import mongoose from 'mongoose';
import { ApiError } from '../../errors/ApiError.js';

const monthIndex = (date) => date.getUTCFullYear() * 12 + date.getUTCMonth();

export const getReportBounds = ({ preset = 'month', startDate, endDate, months }, now = new Date()) => {
  let start;
  let end;
  if (preset === 'custom') {
    start = startDate ? new Date(startDate) : new Date(0);
    end = endDate ? new Date(endDate) : new Date(now);
    // Date input ranges include the entire last day. Queries use an exclusive end.
    if (endDate) end.setUTCDate(end.getUTCDate() + 1);
  } else if (months) {
    start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - Number(months) + 1, 1));
    end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  } else {
    start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    if (preset === 'year') {
      start = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
      end = new Date(Date.UTC(now.getUTCFullYear() + 1, 0, 1));
    } else if (preset === 'today' || preset === 'week') {
      start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (preset === 'week' ? now.getUTCDay() : 0)));
      end = new Date(start);
      end.setUTCDate(end.getUTCDate() + (preset === 'week' ? 7 : 1));
    }
  }
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start >= end) {
    throw new ApiError(400, 'Choose a valid date range with the start on or before the end.');
  }
  return { start, end };
};

export const buildReportMatches = (scope, options, range) => {
  const lastDay = new Date(range.end.getTime() - 1);
  const income = {
    ...scope,
    ...(options.incomeCategory ? { category: options.incomeCategory } : {}),
    $expr: mongoose.trusted({ $and: [
      { $gte: [{ $add: [{ $multiply: ['$year', 12] }, '$month'] }, monthIndex(range.start) + 1] },
      { $lte: [{ $add: [{ $multiply: ['$year', 12] }, '$month'] }, monthIndex(lastDay) + 1] },
    ] }),
  };
  const expense = {
    ...scope,
    date: mongoose.trusted({ $gte: range.start, $lt: range.end }),
    ...(options.expenseCategory ? { category: options.expenseCategory } : {}),
  };
  return { income, expense, monthCount: monthIndex(lastDay) - monthIndex(range.start) + 1 };
};
