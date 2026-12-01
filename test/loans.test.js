import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { validationResult } from 'express-validator';
import { Loan } from '../src/modules/loan/loan.model.js';
import { loanService } from '../src/modules/loan/loan.service.js';
import { loanValidation } from '../src/modules/loan/loan.validation.js';
import { Sequence } from '../src/modules/sequence/sequence.model.js';
import { getLoanCashflow, summarizeLoanCashflow } from '../src/modules/loan/loanCashflow.js';

const owner = new mongoose.Types.ObjectId();
const otherOwner = new mongoose.Types.ObjectId();
const payload = (overrides = {}) => ({ type: 'loan', person: 'Alex', amount: 100, date: '2026-12-01', dueDate: '2026-12-31', ...overrides });
let rows;
let sequence;
let lastFilter;

beforeEach(() => {
  rows = new Map();
  sequence = 0;
  mock.method(Sequence, 'findOneAndUpdate', async () => ({ value: ++sequence }));
  mock.method(Loan, 'find', (filter) => ({
    select() { return this; },
    lean: async () => [...rows.values()].filter((row) => String(row.createdBy) === String(filter.createdBy)),
  }));
  mock.method(Loan.prototype, 'save', async function () {
    await this.validate();
    this.__v = (this.__v ?? -1) + 1;
    rows.set(this.publicId, this.toObject());
    return this;
  });
  mock.method(Loan, 'findOne', async (filter) => {
    lastFilter = filter;
    const row = rows.get(filter.$and[1].$or[0].publicId);
    return row && String(row.createdBy) === String(filter.$and[0].createdBy) ? Loan.hydrate(row) : null;
  });
  mock.method(Loan, 'deleteOne', async (filter) => {
    const row = rows.get(filter.$and[1].$or[0].publicId);
    if (row && String(row.createdBy) === String(filter.$and[0].createdBy) && row.__v === filter.__v) {
      rows.delete(row.publicId);
      return { deletedCount: 1 };
    }
    return { deletedCount: 0 };
  });
});
afterEach(() => mock.restoreAll());

test('creates owned loan and borrow records and ignores client ownership and repayment fields', async () => {
  for (const type of ['loan', 'borrow']) {
    const loan = await loanService.create(owner, payload({ type, createdBy: otherOwner, repayments: [{ amount: 100, date: '2026-12-01' }] }));
    const json = loan.toJSON();
    assert.equal(String(loan.createdBy), String(owner));
    assert.equal(json.remainingAmount, 100);
    assert.equal(json.paidAmount, 0);
    assert.equal(json.status, 'active');
    assert.match(json.id, /^LN\d+$/);
  }
});

test('partial repayments and full settlement use exact cents', async () => {
  const loan = await loanService.create(owner, payload({ amount: 0.3 }));
  const partial = await loanService.repay(owner, loan.publicId, { amount: 0.1, date: '2026-12-02' });
  assert.equal(partial.remainingAmount, 0.2);
  const settled = await loanService.repay(owner, loan.publicId, { amount: 0.2, date: '2026-12-03' });
  assert.equal(settled.remainingAmount, 0);
  assert.equal(settled.status, 'settled');
  await assert.rejects(loanService.repay(owner, loan.publicId, { amount: 0.01, date: '2026-12-03' }), /exceeds/);
});

test('rejects overpayments without persisting them', async () => {
  const loan = await loanService.create(owner, payload());
  await loanService.repay(owner, loan.publicId, { amount: 80, date: '2026-12-02' });
  await assert.rejects(loanService.repay(owner, loan.publicId, { amount: 21, date: '2026-12-03' }), /exceeds/);
  assert.equal(rows.get(loan.publicId).repayments.length, 1);
});

test('removing a mistaken repayment restores the outstanding balance', async () => {
  const loan = await loanService.create(owner, payload());
  const settled = await loanService.repay(owner, loan.publicId, { amount: 100, date: '2026-12-02' });
  const restored = await loanService.removeRepayment(owner, loan.publicId, settled.repayments[0]._id);
  assert.equal(restored.remainingAmount, 100);
  assert.equal(restored.status, 'active');
  await assert.rejects(loanService.removeRepayment(owner, loan.publicId, new mongoose.Types.ObjectId()), /not found/);
});

test('editing principal below recorded repayments is rejected', async () => {
  const loan = await loanService.create(owner, payload());
  await loanService.repay(owner, loan.publicId, { amount: 50, date: '2026-12-02' });
  await assert.rejects(loanService.update(owner, loan.publicId, payload({ amount: 49 })), /less than repayments/);
  const updated = await loanService.update(owner, loan.publicId, payload({ amount: 150, person: 'Updated' }));
  assert.equal(updated.remainingAmount, 100);
  assert.equal(updated.person, 'Updated');
});

test('all record mutations enforce ownership', async () => {
  const loan = await loanService.create(owner, payload());
  for (const action of [
    () => loanService.update(otherOwner, loan.publicId, payload()),
    () => loanService.remove(otherOwner, loan.publicId),
    () => loanService.repay(otherOwner, loan.publicId, { amount: 1, date: '2026-12-02' }),
    () => loanService.removeRepayment(otherOwner, loan.publicId, new mongoose.Types.ObjectId()),
  ]) await assert.rejects(action(), (error) => error.statusCode === 404);
  assert.equal(String(lastFilter.$and[0].createdBy), String(otherOwner));
  assert.equal(rows.size, 1);
});

test('list query is scoped to the signed-in user', async () => {
  let filter;
  mock.method(Loan, 'find', (value) => { filter = value; return { sort: async () => [] }; });
  await loanService.getAll(owner);
  assert.deepEqual(filter, { createdBy: owner });
});

test('rejects due dates and repayment dates before start, including edits', async () => {
  await assert.rejects(loanService.create(owner, payload({ dueDate: '2026-11-30' })), /Due date/);
  const loan = await loanService.create(owner, payload());
  await assert.rejects(loanService.repay(owner, loan.publicId, { amount: 1, date: '2026-11-30' }), /Repayment date/);
  await loanService.repay(owner, loan.publicId, { amount: 1, date: '2026-12-02' });
  await assert.rejects(loanService.update(owner, loan.publicId, payload({ date: '2026-12-03' })), /Repayment date/);
});

test('version conflict is reported as a retryable conflict', async () => {
  const loan = await loanService.create(owner, payload());
  mock.method(Loan.prototype, 'save', async () => { const error = new Error('changed'); error.name = 'VersionError'; throw error; });
  await assert.rejects(loanService.repay(owner, loan.publicId, { amount: 1, date: '2026-12-02' }), (error) => error.statusCode === 409);
});

test('deletion uses document version and reports concurrent changes', async () => {
  const loan = await loanService.create(owner, payload());
  mock.method(Loan, 'deleteOne', async (filter) => { assert.equal(filter.__v, loan.__v); return { deletedCount: 0 }; });
  await assert.rejects(loanService.remove(owner, loan.publicId), (error) => error.statusCode === 409);
});

test('deletes an owned record with its embedded repayments', async () => {
  const loan = await loanService.create(owner, payload());
  await loanService.repay(owner, loan.publicId, { amount: 1, date: '2026-12-02' });
  await loanService.remove(owner, loan.publicId);
  assert.equal(rows.size, 0);
});

test('request validation rejects invalid money, names, types, and dates', async () => {
  for (const changes of [{ amount: 0 }, { amount: -1 }, { amount: 1.001 }, { amount: 'Infinity' }, { amount: 1000000000 }, { person: ' ' }, { type: 'expense' }, { date: '2026-02-30' }, { dueDate: 'bad' }]) {
    const req = { body: payload(changes) };
    for (const rule of loanValidation.create) await rule.run(req);
    assert.equal(validationResult(req).isEmpty(), false, JSON.stringify(changes));
  }
  const req = { body: payload({ dueDate: null, amount: 0.01 }) };
  for (const rule of loanValidation.create) await rule.run(req);
  assert.equal(validationResult(req).isEmpty(), true);
});

test('loan and borrow creation, partial repayments, settlement, edits, and deletion adjust available money', async () => {
  for (const [type, direction] of [['loan', -1], ['borrow', 1]]) {
    const loan = await loanService.create(owner, payload({ type }));
    assert.equal(await getLoanCashflow(owner), direction * 100);
    const partial = await loanService.repay(owner, loan.publicId, { amount: 40, date: '2026-12-02' });
    assert.equal(await getLoanCashflow(owner), direction * 60);
    await loanService.repay(owner, loan.publicId, { amount: 60, date: '2026-12-03' });
    assert.equal(await getLoanCashflow(owner), 0);
    await loanService.removeRepayment(owner, loan.publicId, partial.repayments[0]._id);
    assert.equal(await getLoanCashflow(owner), direction * 40);
    await loanService.update(owner, loan.publicId, payload({ type, amount: 150 }));
    assert.equal(await getLoanCashflow(owner), direction * 90);
    assert.equal(await getLoanCashflow(otherOwner), 0);
    await loanService.remove(owner, loan.publicId);
    assert.equal(await getLoanCashflow(owner), 0);
  }
});

test('repayments use their own dates and range boundaries, even after full settlement', () => {
  const records = [{ type: 'loan', amount: 100, date: '2026-11-01', repayments: [
    { amount: 40, date: '2026-12-01' }, { amount: 60, date: '2027-01-01' },
  ] }, { type: 'borrow', amount: 20, date: '2026-11-01', repayments: [{ amount: 20, date: '2026-12-15' }] }];
  const range = { start: new Date('2026-12-01'), end: new Date('2027-01-01') };
  assert.equal(summarizeLoanCashflow(records, range), 20);
  assert.equal(summarizeLoanCashflow(records), 0);
  assert.equal(summarizeLoanCashflow([{ type: 'borrow', amount: 0.3, date: '2026-12-01', repayments: [{ amount: 0.1, date: '2026-12-02' }] }]), 0.2);
});
