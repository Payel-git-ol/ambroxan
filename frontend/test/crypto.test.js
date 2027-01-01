import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindLegacyCell, createCell, environment, profileKeys, seal, token, unlockCell, unseal } from '../src/crypto.js';

const email = 'tester@example.test';
const salt = token();
const password = token();
const profile = { ...await profileKeys(email, password, salt), device: token() };

test('only matching local credentials decrypt a catalog', async () => {
  const catalog = { name: 'Hidden folder', device: profile.device };
  const stored = await seal(profile.catalog, email, catalog);
  assert(!JSON.stringify(stored).includes(catalog.name));
  const login = await profileKeys(email, password, salt);
  assert.deepEqual(await unseal(login.catalog, email, stored), catalog);
  for (const [name, pass] of [[email, 'wrong'], ['other@example.test', password]]) {
    const wrong = await profileKeys(name, pass, salt);
    await assert.rejects(unseal(wrong.catalog, email, stored));
  }
});

test('all factors and the authenticated revision are needed to open a record', async () => {
  const device = { platform: 'test', userAgent: 'Linux Chrome', hardwareConcurrency: 4 };
  const factors = {
    password: token(), place: 'demo', system: environment(device),
    network: token(), publicIp: '192.0.2.21',
  };
  const fields = [{ name: 'Ключ', value: 'demo\nsecret' }];
  const receipt = token();
  const record = { ...await createCell(profile, receipt, factors, fields), revision: 1 };
  for (const text of [receipt, fields[0].name, 'secret', email, profile.device, factors.password, factors.publicIp]) {
    assert(!JSON.stringify(record).includes(text));
  }
  const open = (p, f, r = record) => unlockCell(p, record.id, f, r);
  assert.deepEqual((await open(profile, factors)).fields, fields);
  for (const change of [
    { publicIp: '198.51.100.42' }, { network: token() }, { password: token() }, { place: 'other' },
    { system: environment({ ...device, userAgent: 'Windows Chrome' }) },
  ]) {
    await assert.rejects(open(profile, { ...factors, ...change }));
  }
  for (const [name, pass] of [[email, 'wrong'], ['other@example.test', password]]) {
    const keys = await profileKeys(name, pass, salt);
    await assert.rejects(open({ ...profile, ...keys }, factors));
  }
  await assert.rejects(createCell(profile, receipt, { ...factors, publicIp: '' }, fields));
  await assert.rejects(bindLegacyCell(profile, record.id, factors, record));
  await assert.rejects(open({ ...profile, device: token() }, factors));
  await assert.rejects(open(profile, factors, { ...record, revision: 2 }));
});
