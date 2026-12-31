import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import vaultRoutes from '../src/modules/vault/vault.route.js';

test('vault API scopes reads and writes to the session and rejects conflicting saves', async t => {
  const records = new Map();
  const Vault = mongoose.model('Vault');
  t.mock.method(Vault, 'create', async record => {
    if (records.has(record._id)) throw Object.assign(new Error(), { code: 11000 });
    records.set(record._id, record);
  });
  t.mock.method(Vault, 'findById', id => ({ select: () => ({ lean: async () => records.get(id) || null }) }));
  t.mock.method(Vault, 'updateOne', async (filter, update) => {
    const current = records.get(filter._id);
    if (current?.revision !== filter.revision || current.salt !== filter.salt) return { matchedCount: 0 };
    Object.assign(current, update.$set);
    current.revision++;
    return { matchedCount: 1 };
  });
  const app = express();
  app.use(express.json(), (req, res, next) => {
    req.user = { id: req.get('test-account'), publicId: req.get('test-account') };
    next();
  }, vaultRoutes);
  app.use((err, req, res, next) => res.status(err.statusCode || 500).end());
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => server.close());
  const call = (account, body) => fetch('http://127.0.0.1:' + server.address().port, {
    method: body ? 'PUT' : 'GET', headers: { 'test-account': account, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const payload = { account: 'one', revision: 0, salt: Buffer.alloc(16).toString('base64'),
    iv: Buffer.alloc(12).toString('base64'), ciphertext: Buffer.alloc(20).toString('base64') };
  assert.equal((await call('one', payload)).status, 200);
  assert.equal((await call('one', payload)).status, 409);
  assert.equal((await call('two', payload)).status, 403);
  assert.deepEqual(await (await call('two')).json(), { data: null });
  assert.equal((await call('one', { ...payload, revision: 1 })).status, 200);
  assert.equal((await call('one', { ...payload, revision: 1 })).status, 409);
  assert.equal((await call('one', { ...payload, ciphertext: 'plaintext' })).status, 400);
});
