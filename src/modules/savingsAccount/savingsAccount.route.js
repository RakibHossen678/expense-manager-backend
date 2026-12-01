import { Router } from 'express';
import { validateRequest } from '../../helper/utils/validateRequest.js';
import { writeRateLimiter } from '../../middlewares/rateLimiter.js';
import { savingsAccountValidation } from './savingsAccount.validation.js';
import {
  createSavingsAccount,
  deleteSavingsAccount,
  getAllSavingsAccounts,
  getSavingsAccountById,
  updateSavingsAccount,
} from './savingsAccount.controller.js';

const router = Router();

router.get('/', getAllSavingsAccounts);
router.get('/:id', savingsAccountValidation.getById, validateRequest, getSavingsAccountById);
router.post('/', writeRateLimiter, savingsAccountValidation.create, validateRequest, createSavingsAccount);
router.patch('/:id', writeRateLimiter, savingsAccountValidation.update, validateRequest, updateSavingsAccount);
router.delete('/:id', writeRateLimiter, savingsAccountValidation.remove, validateRequest, deleteSavingsAccount);

export default router;
