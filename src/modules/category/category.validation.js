import { body, param } from 'express-validator';

const nameRule = body('name')
  .trim()
  .notEmpty()
  .withMessage('Name is required')
  .isLength({ max: 40 })
  .withMessage('Name must be 40 characters or fewer');

const typeRule = body('type')
  .trim()
  .notEmpty()
  .withMessage('Type is required')
  .isIn(['income', 'expense'])
  .withMessage('Type must be either "income" or "expense"');

const idParamRule = param('id')
  .trim()
  .notEmpty()
  .withMessage('Invalid category id')
  .matches(/^(?:[A-Z]{2,5}\d+|[0-9a-fA-F]{24})$/)
  .withMessage('Invalid category id');

const appearanceRules = () => [
  body('icon').optional().isString().bail().matches(/^[A-Za-z][A-Za-z0-9]{0,39}$/).withMessage('Invalid icon'),
  body('color').optional().isString().bail().matches(/^#[0-9a-fA-F]{6}$/).withMessage('Color must be a six-digit hex color'),
];

export const categoryValidation = {
  create: [nameRule, typeRule, ...appearanceRules()],
  update: [idParamRule, nameRule.optional(), typeRule.optional(), ...appearanceRules()],
  remove: [idParamRule],
  getById: [idParamRule],
};
