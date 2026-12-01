import { Router } from 'express';
import { validateRequest } from '../../helper/utils/validateRequest.js';
import { writeRateLimiter } from '../../middlewares/rateLimiter.js';
import { savingsGoalValidation } from './savingsGoal.validation.js';
import {
  archiveSavingsGoal,
  createSavingsGoal,
  deleteSavingsGoal,
  getAllSavingsGoals,
  getSavingsGoalById,
  markSavingsGoalCompleted,
  updateSavingsGoal,
} from './savingsGoal.controller.js';

const router = Router();

router.get('/', savingsGoalValidation.list, validateRequest, getAllSavingsGoals);
router.get('/:id', savingsGoalValidation.getById, validateRequest, getSavingsGoalById);
router.post('/', writeRateLimiter, savingsGoalValidation.create, validateRequest, createSavingsGoal);
router.patch('/:id', writeRateLimiter, savingsGoalValidation.update, validateRequest, updateSavingsGoal);
router.patch('/:id/complete', writeRateLimiter, savingsGoalValidation.markCompleted, validateRequest, markSavingsGoalCompleted);
router.patch('/:id/archive', writeRateLimiter, savingsGoalValidation.archive, validateRequest, archiveSavingsGoal);
router.delete('/:id', writeRateLimiter, savingsGoalValidation.remove, validateRequest, deleteSavingsGoal);

export default router;
