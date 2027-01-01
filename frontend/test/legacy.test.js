import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { open } from '../src/api.js';
import { aes, digest, environment, profileKeys, seal, token } from '../src/crypto.js';

// Produce a pre-upgrade record independently of the current writer.
async function legacyRecord(profile, receipt, network, password, fields) {
  const id = await digest(receipt);
  const inputs = ['cell-v1', id, profile.device, network, environment(), 'demo', password];
  const material = await crypto.subtle.sign('HMAC', profile.binding, Buffer.from(JSON.stringify(inputs)));
  const seed = pbkdf2Sync(material, JSON.stringify(['ml-kem-768', id]), 600000, 64, 'sha256');
  const { publicKey } = ml_kem768.keygen(seed);
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(publicKey);
  const payload = await seal(await aes(sharedSecret), [id, 3], { receipt, fields });
  return { kem: cipherText.toBase64(), payload, network, ip_bound: false, revision: 3, sequence: 1 };
}

test('only an explicit owner upgrade can release legacy fields, once the update succeeds', async t => {
  const profile = { ...await profileKeys('owner@example.test', token(), token()), device: token() };
  const receipt = token();
  const id = await digest(receipt);
  const password = token();
  const network = token();
  const fields = [{ name: 'TOKEN', value: 'example-only' }];
  let envelope = await legacyRecord(profile, receipt, network, password, fields);
  let ip = '192.0.2.21';
  let conflict = true;
  const writes = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://api64.ipify.org/?format=json') return Response.json({ ip });
    if (url === '/api/context') return Response.json(network);
    if (url === '/api/open') return Response.json(envelope);
    writes.push(url);
    if (url === '/api/update') {
      if (conflict) return new Response(null, { status: 409 });
      const update = JSON.parse(options.body);
      assert.equal(update.receipt, receipt);
      assert.equal(update.revision, 3);
      assert.notEqual(update.kem, envelope.kem);
      envelope = { ...envelope, kem: update.kem, payload: update.payload, ip_bound: true, revision: 4 };
    }
    return new Response(null, { status: 204 });
  });

  const read = consent => open(profile, id, password, 'demo', consent);
  await assert.rejects(read(), /Сначала откройте/); // Guest copy approval
  await assert.rejects(read(() => false), /Сначала откройте/);
  await assert.rejects(read(() => { ip = '198.51.100.42'; return true; }), /Сеть изменилась/);
  assert.deepEqual(writes, []);
  ip = '192.0.2.21';
  await assert.rejects(read(() => true), /Запись изменилась/);
  assert.deepEqual(writes, ['/api/update']);
  conflict = false;
  const migrated = await read(() => true);
  assert.equal(migrated.revision, 4);
  assert.deepEqual(migrated.fields, fields);
  assert.deepEqual((await read()).fields, fields);
  ip = '198.51.100.42';
  await assert.rejects(read(() => true), /Не удалось расшифровать/);
  assert.deepEqual(writes, ['/api/update', '/api/update', '/api/confirm', '/api/confirm']);
});
