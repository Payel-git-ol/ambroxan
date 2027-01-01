// Run against a disposable local Ambroxan + MongoDB instance. Uses synthetic data only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  attempt, createCell, digest, editCell, profileKeys, token, unlockCell,
} from '../frontend/src/crypto.js';

const base = 'http://127.0.0.1:8080/api/';
async function post(path, body, status = 200) {
  const response = await fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, status, path + ' ' + await response.clone().text());
  assert.equal(response.headers.get('cache-control'), 'no-store');
  if (status === 200) return response.json();
}

async function create() {
  const receipt = token();
  const id = await digest(receipt);
  const network = await post('context', { id });
  const factors = { network, publicIp: '192.0.2.21', system: ['test'], place: 'demo', password: token() };
  const profile = { ...await profileKeys('example@example.test', token(), token()), device: token() };
  const fields = [{ name: 'USER', value: 'demo' }, { name: 'PASSWORD', value: 'secret' }];
  const cell = await createCell(profile, receipt, factors, fields);
  const request = await attempt(profile, id, factors.system);
  await post('cells', cell, 201);
  return { id, receipt, request, cell, profile, fields, factors };
}

test('only ciphertext is accepted, success resets attempts and edits preserve the KEM', async () => {
  const { id, request, cell, profile, fields, factors } = await create();
  await post('cells', cell, 409);
  await post('cells', { ...cell, password: 'never accepted' }, 422);
  await post('cells', { ...cell, kem: 'invalid' }, 400);
  await post('cells', { ...cell, ip_bound: false }, 400);
  await post('open', { ...request, id: token() }, 404);

  for (let i = 0; i < 9; i++) await post('open', request);
  const envelope = await post('open', request);
  assert.equal(envelope.network, factors.network);
  assert.equal(envelope.ip_bound, true);
  assert.deepEqual(Object.keys(envelope).sort(), ['ip_bound', 'kem', 'network', 'payload', 'revision', 'sequence']);
  const unlocked = await unlockCell(profile, id, factors, envelope);
  assert.deepEqual(unlocked.fields, fields);
  await post('confirm', { receipt: unlocked.receipt, sequence: envelope.sequence }, 204);
  const edit = await editCell(unlocked, ['new', 'another secret']);
  await post('update', { ...edit, kem: 'invalid' }, 400);
  await post('update', { ...edit, kem: cell.kem }, 409);
  await post('update', { ...edit, receipt: token() }, 409);
  await post('update', edit, 204);
  await post('update', edit, 409);
  const next = await post('open', request);
  assert.equal(next.kem, envelope.kem);
  assert.equal(next.revision, 2);
  assert.notEqual(next.payload.iv, envelope.payload.iv);
  const result = await unlockCell(profile, id, factors, next);
  assert.deepEqual(result.fields, [{ name: 'USER', value: 'new' }, { name: 'PASSWORD', value: 'another secret' }]);
});

test('ten concurrent reservations per record, independent of caller labels', async () => {
  const { request, receipt } = await create();
  const responses = await Promise.all(Array.from({ length: 12 }, () =>
    fetch(base + 'open', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...request, actor: token(), device: token() }),
    })));
  const statuses = responses.map(r => r.status).sort();
  assert.deepEqual(statuses, [...Array(10).fill(200), 429, 429]);
  await post('confirm', { receipt, sequence: 1 }, 204);
  await post('confirm', { receipt: token(), sequence: 10 }, 204);
  await post('open', request, 429);
  await post('open', (await create()).request);

  if (process.env.CHECK_EXPIRY) {
    await delay(15 * 60 * 1000);
    await post('open', request);
  }
});
