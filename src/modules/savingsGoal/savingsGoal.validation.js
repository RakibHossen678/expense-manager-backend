import { body, param, query } from 'express-validator';

const idParamRule = () => param('id')
  .trim()
  .notEmpty()
  .withMessage('Invalid savings goal id')
  .matches(/^(?:[A-Z]{2,8}\d+|[0-9a-fA-F]{24})$/)
  .withMessage('Invalid savings goal id');

const nameRule = () => body('name')
  .trim()
  .notEmpty()
  .withMessage('Goal name is required')
  .isLength({ max: 100 })
  .withMessage('Goal name is too long');

const targetAmountRule = () => body('targetAmount')
  .notEmpty()
  .withMessage('Target amount is required')
  .isFloat({ gt: 0 })
  .withMessage('Target amount must be greater than 0');

const currentAmountRule = () => body('currentAmount')
  .optional()
  .isFloat({ min: 0 })
  .withMessage('Current amount cannot be negative');

const targetDateRule = () => body('targetDate')
  .optional({ values: 'falsy' })
  .isISO8601()
  .withMessage('Target date must be a valid date');

const priorityRule = () => body('priority')
  .optional()
  .isIn(['low', 'medium', 'high'])
  .withMessage('Priority must be low, medium, or high');

const accountRule = () => body('account')
  .optional({ values: 'falsy' })
  .trim()
  .matches(/^(?:[A-Z]{2,8}\d+|[0-9a-fA-F]{24})$/)
  .withMessage('Invalid savings account id');

const statusRule = () => body('status')
  .optional()
  .isIn(['active', 'completed', 'archived'])
  .withMessage('Invalid goal status');

const descriptionRule = () => body('description')
  .optional()
  .trim()
  .isLength({ max: 700 })
  .withMessage('Description is too long');

export const savingsGoalValidation = {
  create: [nameRule(), targetAmountRule(), currentAmountRule(), targetDateRule(), priorityRule(), accountRule(), descriptionRule()],
  update: [
    idParamRule(),
    nameRule().optional(),
    targetAmountRule().optional(),
    currentAmountRule(),
    targetDateRule(),
    priorityRule(),
    accountRule(),
    statusRule(),
    descriptionRule(),
  ],
  remove: [idParamRule()],
  getById: [idParamRule()],
  markCompleted: [idParamRule()],
  archive: [idParamRule()],
  list: [query('status').optional().isIn(['active', 'completed', 'archived', 'all']).withMessage('Invalid status')],
};
