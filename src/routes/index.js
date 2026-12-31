import { Router } from 'express';
import vaultRoutes from '../modules/vault/vault.route.js';
import categoryRoutes from '../modules/category/category.route.js';
import dashboardRoutes from '../modules/dashboard/dashboard.route.js';
import incomeRoutes from '../modules/income/income.route.js';
import expenseRoutes from '../modules/expense/expense.route.js';
import budgetRoutes from '../modules/budget/budget.route.js';
import reportsRoutes from '../modules/reports/reports.route.js';
import authRoutes from '../modules/auth/auth.route.js';
import savingsAccountRoutes from '../modules/savingsAccount/savingsAccount.route.js';
import savingsGoalRoutes from '../modules/savingsGoal/savingsGoal.route.js';
import savingsEntryRoutes from '../modules/savingsEntry/savingsEntry.route.js';
import { requireAuth } from '../middlewares/auth.js';
import loanRoutes from '../modules/loan/loan.route.js';

const router = Router();

router.use('/auth', authRoutes);

router.get('/health', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'API is healthy',
    timestamp: new Date().toISOString(),
  });
});

router.use(requireAuth);
router.use('/vault', vaultRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/income', incomeRoutes);
router.use('/expense', expenseRoutes);
router.use('/budget', budgetRoutes);
router.use('/category', categoryRoutes);
router.use('/reports', reportsRoutes);
router.use('/savings-accounts', savingsAccountRoutes);
router.use('/savings-goals', savingsGoalRoutes);
router.use('/savings-entries', savingsEntryRoutes);
router.use('/loans', loanRoutes);

export default router;
