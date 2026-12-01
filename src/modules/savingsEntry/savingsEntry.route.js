import { Router } from 'express';
import { validateRequest } from '../../helper/utils/validateRequest.js';
import { writeRateLimiter } from '../../middlewares/rateLimiter.js';
import { savingsEntryValidation } from './savingsEntry.validation.js';
import {
  createSavingsEntry,
  deleteSavingsEntry,
  getAllSavingsEntries,
  getSavingsEntryById,
  getSavingsDashboard,
  updateSavingsEntry,
} from './savingsEntry.controller.js';

const router = Router();

router.get('/', savingsEntryValidation.list, validateRequest, getAllSavingsEntries);
router.get('/summary/dashboard', getSavingsDashboard);
router.get('/:id', savingsEntryValidation.getById, validateRequest, getSavingsEntryById);
router.post('/', writeRateLimiter, savingsEntryValidation.create, validateRequest, createSavingsEntry);
router.patch('/:id', writeRateLimiter, savingsEntryValidation.update, validateRequest, updateSavingsEntry);
router.delete('/:id', writeRateLimiter, savingsEntryValidation.remove, validateRequest, deleteSavingsEntry);

export default router;
