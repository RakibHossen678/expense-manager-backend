import { Router } from 'express';
import { query } from 'express-validator';
import { validateRequest } from '../../helper/utils/validateRequest.js';
import { getSummary, getMonthlyBreakdown } from './reports.controller.js';

const router = Router();
const filters = () => [
  query('preset').optional().isIn(['today', 'week', 'month', 'year', 'custom']).withMessage('Invalid reporting period'),
  query('startDate').optional().isISO8601().withMessage('startDate must be a valid date'),
  query('endDate').optional().isISO8601().withMessage('endDate must be a valid date'),
  query('incomeCategory').optional().isString().trim().isLength({ min: 1, max: 40 }),
  query('expenseCategory').optional().isString().trim().isLength({ min: 1, max: 40 }),
  query('months').optional().isInt({ min: 1, max: 24 }).withMessage('months must be between 1 and 24'),
];
router.get('/summary', filters(), validateRequest, getSummary);
router.get('/monthly', filters(), validateRequest, getMonthlyBreakdown);

export default router;
