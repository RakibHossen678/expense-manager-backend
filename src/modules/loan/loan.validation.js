import { body, param } from 'express-validator';

const idRule = () => param('id').matches(/^(?:LN\d+|[0-9a-fA-F]{24})$/).withMessage('Invalid loan id');
const moneyRule = () => body('amount').isFloat({ min: 0.01, max: 999999999.99 }).withMessage('Amount must be between 0.01 and 999999999.99')
  .bail().custom((value) => /^\d+(?:\.\d{1,2})?$/.test(String(value))).withMessage('Use at most two decimal places').toFloat();
const dateRule = (field) => body(field).isISO8601({ strict: true }).withMessage('Enter a valid date');
const fields = () => [
  body('type').isIn(['loan', 'borrow']).withMessage('Choose loan or borrow'),
  body('person').isString().bail().trim().isLength({ min: 1, max: 100 }).withMessage('Person name is required (up to 100 characters)'),
  moneyRule(), dateRule('date'),
  dateRule('dueDate').optional({ nullable: true }),
  body('note').optional().isString().bail().trim().isLength({ max: 500 }).withMessage('Note is too long'),
];
export const loanValidation = {
  create: fields(),
  update: [idRule(), ...fields()],
  id: [idRule()],
  repay: [idRule(), moneyRule(), dateRule('date'), body('note').optional().isString().bail().trim().isLength({ max: 500 })],
  removeRepayment: [idRule(), param('repaymentId').isMongoId().withMessage('Invalid repayment id')],
};
