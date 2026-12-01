import { Router } from 'express';
import { asyncHandler } from '../../helper/utils/asyncHandler.js';
import { sendResponse } from '../../helper/utils/sendResponse.js';
import { validateRequest } from '../../helper/utils/validateRequest.js';
import { writeRateLimiter } from '../../middlewares/rateLimiter.js';
import { loanValidation as rules } from './loan.validation.js';
import { loanService } from './loan.service.js';

const router = Router();
router.get('/', asyncHandler(async (req, res) => sendResponse(res, 200, 'Loans fetched successfully', await loanService.getAll(req.user.id))));
router.post('/', writeRateLimiter, rules.create, validateRequest, asyncHandler(async (req, res) => sendResponse(res, 201, 'Record created', await loanService.create(req.user.id, req.body))));
router.patch('/:id', writeRateLimiter, rules.update, validateRequest, asyncHandler(async (req, res) => sendResponse(res, 200, 'Record updated', await loanService.update(req.user.id, req.params.id, req.body))));
router.delete('/:id', writeRateLimiter, rules.id, validateRequest, asyncHandler(async (req, res) => {
  await loanService.remove(req.user.id, req.params.id);
  sendResponse(res, 200, 'Record deleted');
}));
router.post('/:id/repayments', writeRateLimiter, rules.repay, validateRequest, asyncHandler(async (req, res) => sendResponse(res, 201, 'Repayment recorded', await loanService.repay(req.user.id, req.params.id, req.body))));
router.delete('/:id/repayments/:repaymentId', writeRateLimiter, rules.removeRepayment, validateRequest, asyncHandler(async (req, res) => sendResponse(res, 200, 'Repayment removed', await loanService.removeRepayment(req.user.id, req.params.id, req.params.repaymentId))));
export default router;
