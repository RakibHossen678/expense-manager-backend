import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { Expense } from '../src/modules/expense/expense.model.js';
import { Sequence } from '../src/modules/sequence/sequence.model.js';
import { expenseService } from '../src/modules/expense/expense.service.js';

const owner = new mongoose.Types.ObjectId();
const entry = (id, date, createdAt) => ({
  _id: new mongoose.Types.ObjectId(id.toString(16).padStart(24, '0')),
  publicId: `EXP${id}`, createdBy: owner, title: `Expense ${id}`, amount: 10, category: 'Food',
  date: new Date(`${date}T00:00:00Z`), createdAt: new Date(createdAt),
  month: Number(date.slice(5, 7)), year: Number(date.slice(0, 4)),
});
const records = [
  entry(1, '2026-12-01', '2026-12-01T12:00:00Z'),
  entry(2, '2026-12-02', '2026-12-02T12:00:00Z'),
  entry(3, '2026-11-01', '2026-11-01T12:00:00Z'),
  entry(4, '2026-12-01', '2026-12-03T12:00:00Z'),
  entry(5, '2026-11-01', '2026-12-03T12:00:00Z'),
];
const matches = (row, filter) => Object.entries(filter).every(([key, value]) => {
  if (key === '$and') return value.every((item) => matches(row, item));
  if (key === '$or') return value.some((item) => matches(row, item));
  if (value && typeof value === 'object' && !(value instanceof mongoose.Types.ObjectId)) {
    if ('$exists' in value) return (row[key] !== undefined) === value.$exists;
    return (!('$gte' in value) || row[key] >= value.$gte) && (!('$lt' in value) || row[key] < value.$lt);
  }
  return String(row[key]) === String(value);
});
const adapter = (rows = records) => {
  mock.method(Expense, 'find', (filter) => {
    let result = rows.filter((row) => matches(row, filter));
    return {
      sort(fields) {
        result = [...result].sort((a, b) => {
          for (const [key, direction] of Object.entries(fields)) {
            const left = a[key] instanceof mongoose.Types.ObjectId ? String(a[key]) : a[key];
            const right = b[key] instanceof mongoose.Types.ObjectId ? String(b[key]) : b[key];
            if (left < right) return -direction;
            if (left > right) return direction;
          }
          return 0;
        });
        return this;
      },
      skip(amount) { result = result.slice(amount); return this; },
      limit(amount) { result = result.slice(0, amount); return this; },
      lean() { return Promise.resolve(result); },
    };
  });
  mock.method(Expense, 'countDocuments', async (filter) => rows.filter((row) => matches(row, filter)).length);
};
afterEach(() => mock.restoreAll());

test('December 1 added on December 3 stays after December 2 and with December 1 expenses', async () => {
  adapter();
  const { items } = await expenseService.getAll(owner, { month: 12, year: 2026 });
  assert.deepEqual(items.map((row) => row.id), ['EXP2', 'EXP4', 'EXP1']);
});

test('November 1 added on December 3 stays in November with the November 1 expenses', async () => {
  adapter();
  const { items } = await expenseService.getAll(owner, { month: 11, year: 2026 });
  assert.deepEqual(items.map((row) => row.id), ['EXP5', 'EXP3']);
  const all = await expenseService.getAll(owner, {});
  assert.deepEqual(all.items.map((row) => row.id), ['EXP2', 'EXP4', 'EXP1', 'EXP5', 'EXP3']);
});

test('expense-date sorting happens before pagination and equal timestamps have a stable order', async () => {
  adapter([...records, entry(6, '2026-12-01', '2026-12-03T12:00:00Z')]);
  const first = await expenseService.getAll(owner, { page: 1, limit: 2 });
  const second = await expenseService.getAll(owner, { page: 2, limit: 2 });
  assert.deepEqual(first.items.map((row) => row.id), ['EXP2', 'EXP6']);
  assert.deepEqual(second.items.map((row) => row.id), ['EXP4', 'EXP1']);
});

test('creating or editing a backdated entry derives its month and year from the chosen date', async () => {
  mock.method(Sequence, 'findOneAndUpdate', async () => ({ value: 1 }));
  mock.method(Expense, 'create', async (payload) => payload);
  const created = await expenseService.create(owner, { title: 'November expense added today', amount: 10, category: 'Food', date: '2026-11-01', month: 12, year: 2026 });
  assert.equal(created.month, 11);
  assert.equal(created.year, 2026);
  assert.equal(created.date.toISOString(), '2026-11-01T00:00:00.000Z');
  mock.method(Expense, 'findOne', () => ({ lean: async () => records[0] }));
  mock.method(Expense, 'findOneAndUpdate', async (filter, payload) => payload);
  const updated = await expenseService.update(owner, 'EXP1', { date: '2025-11-01', month: 12, year: 2026 });
  assert.equal(updated.month, 11);
  assert.equal(updated.year, 2025);
});
