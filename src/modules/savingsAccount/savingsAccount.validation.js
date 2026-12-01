import { body, param } from 'express-validator';

const idParamRule = () => param('id')
  .trim()
  .notEmpty()
  .withMessage('Invalid savings account id')
  .matches(/^(?:[A-Z]{2,8}\d+|[0-9a-fA-F]{24})$/)
  .withMessage('Invalid savings account id');

const nameRule = () => body('name')
  .trim()
  .notEmpty()
  .withMessage('Account name is required')
  .isLength({ max: 80 })
  .withMessage('Account name is too long');

const balanceRule = () => body('balance')
  .optional()
  .isFloat({ min: 0 })
  .withMessage('Balance cannot be negative');

const colorRule = () => body('color')
  .optional()
  .trim()
  .matches(/^#(?:[0-9a-fA-F]{3}){1,2}$/)
  .withMessage('Color must be a valid hex color');

const iconRule = () => body('icon')
  .optional()
  .trim()
  .isLength({ min: 1, max: 40 })
  .withMessage('Icon is invalid');

const descriptionRule = () => body('description')
  .optional()
  .trim()
  .isLength({ max: 500 })
  .withMessage('Description is too long');

export const savingsAccountValidation = {
  create: [nameRule(), balanceRule(), colorRule(), iconRule(), descriptionRule()],
  update: [idParamRule(), nameRule().optional(), balanceRule(), colorRule(), iconRule(), descriptionRule()],
  remove: [idParamRule()],
  getById: [idParamRule()],
};
