import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicIp } from '../src/network.js';

test('each IP check is fresh, sends no vault data and normalizes IPv6', async t => {
  const replies = ['192.0.2.21', '2001:0DB8:0:0:0:0:0:1', '2001:db8::1'];
  const lookup = t.mock.method(globalThis, 'fetch', async () => Response.json({ ip: replies.shift() }));
  assert.equal(await publicIp(), '192.0.2.21');
  assert.equal(await publicIp(), '2001:db8::1');
  assert.equal(await publicIp(), '2001:db8::1');
  assert.equal(lookup.mock.callCount(), 3);
  for (const { arguments: [url, options] } of lookup.mock.calls) {
    assert.equal(url, 'https://api64.ipify.org/?format=json');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.redirect, 'error');
    assert.equal(options.body, undefined);
  }
});

test('lookup failures never substitute a local, missing or cached address', async t => {
  const lookup = t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  const fails = () => assert.rejects(publicIp(), /Не удалось определить внешний IP/);
  await fails();
  lookup.mock.mockImplementation(async () => Response.json({ ip: '192.0.2.21' }, { status: 503 }));
  await fails();
  lookup.mock.mockImplementation(async () => new Response('<html>login</html>'));
  await fails();
  for (const ip of [undefined, null, [], '', '127.0.0.1', '192.168.1.1', '999.1.2.3', '::1',
    '2001:db8::1::', '192.0.2.1, 192.0.2.2', 'example.org']) {
    lookup.mock.mockImplementation(async () => Response.json({ ip }));
    await fails();
  }
});
