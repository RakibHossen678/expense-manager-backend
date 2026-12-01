import { body, param, query } from 'express-validator';

const idParamRule = () => param('id')
  .trim()
  .notEmpty()
  .withMessage('Invalid savings entry id')
  .matches(/^(?:[A-Z]{2,8}\d+|[0-9a-fA-F]{24})$/)
  .withMessage('Invalid savings entry id');

const amountRule = () => body('amount')
  .notEmpty()
  .withMessage('Amount is required')
  .isFloat({ gt: 0 })
  .withMessage('Amount must be greater than 0');

const typeRule = () => body('type')
  .notEmpty()
  .withMessage('Type is required')
  .isIn(['deposit', 'withdrawal', 'spend'])
  .withMessage('Type must be deposit, withdrawal or spend');

const accountRule = () => body('account')
  .trim()
  .notEmpty()
  .withMessage('Savings account is required')
  .matches(/^(?:[A-Z]{2,8}\d+|[0-9a-fA-F]{24})$/)
  .withMessage('Invalid savings account id');

const goalRule = () => body('goal')
  .optional({ values: 'falsy' })
  .trim()
  .matches(/^(?:[A-Z]{2,8}\d+|[0-9a-fA-F]{24})$/)
  .withMessage('Invalid savings goal id');

const dateRule = () => body('date')
  .notEmpty()
  .withMessage('Date is required')
  .isISO8601()
  .withMessage('Date must be a valid date');

const reasonRule = () => body('reason')
  .optional()
  .trim()
  .isLength({ max: 140 })
  .withMessage('Reason is too long');

const noteRule = () => body('note')
  .optional()
  .trim()
  .isLength({ max: 500 })
  .withMessage('Note is too long');

export const savingsEntryValidation = {
  create: [amountRule(), typeRule(), accountRule(), goalRule(), dateRule(), reasonRule(), noteRule(), body('category').optional().trim().notEmpty().isLength({ max: 40 })],
  update: [
    idParamRule(),
    amountRule().optional(),
    typeRule().optional(),
    accountRule().optional(),
    goalRule(),
    dateRule().optional(),
    reasonRule(),
    noteRule(),
    body('category').optional().trim().notEmpty().isLength({ max: 40 }),
  ],
  remove: [idParamRule()],
  getById: [idParamRule()],
  list: [
    query('type').optional().isIn(['deposit', 'withdrawal', 'spend']).withMessage('Invalid entry type'),
    query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limit must be between 1 and 100'),
  ],
};
