import mongoose from 'mongoose';
import { baseModelPlugin } from '../../utils/baseModelPlugin.js';
import { isValidCategory, resolveCreatedByFromContext } from '../../helper/utils/categoryValidator.js';

/**
 * A budget is monthly and scoped to a specific expense category, OR can be
 * an "overall" budget (category: null) covering total spending for the
 * month. The dashboard surfaces the overall budget; the Budget page
 * surfaces both, with progress bars and exceeded warnings per category.
 */
const budgetSchema = new mongoose.Schema({
  category: {
    type: String,
    default: null, // null = overall monthly budget, not category-specific
    // null is valid (overall budget); any non-null value must be a real
    // expense category owned by the current user.
    validate: {
      validator: function validateBudgetCategory(value) {
        return value === null || isValidCategory(value, 'expense', resolveCreatedByFromContext(this));
      },
      message: (props) => `"${props.value}" is not a valid expense category`,
    },
  },
  amount: {
    type: Number,
    required: [true, 'Budget amount is required'],
    min: [0.01, 'Budget amount must be greater than 0'],
  },
  month: {
    // 1-12
    type: Number,
    required: [true, 'Month is required'],
    min: 1,
    max: 12,
  },
  year: {
    type: Number,
    required: [true, 'Year is required'],
  },
  publicId: {
    type: String,
    unique: true,
    sparse: true,
    index: true,
    trim: true,
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: [true, 'Creator is required'],
    index: true,
  },
});

// One budget per category (or overall, where category is null) per month
budgetSchema.index({ createdBy: 1, category: 1, month: 1, year: 1 }, { unique: true });

budgetSchema.index({ createdBy: 1, year: -1, month: -1, category: 1 });

budgetSchema.plugin(baseModelPlugin);

export const Budget = mongoose.model('Budget', budgetSchema);
