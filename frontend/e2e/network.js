// Simulate a VPN change without changing the loopback connection to Ambroxan.
export async function mockPublicIp(page) {
  const network = { ip: '192.0.2.21' };
  await page.route('https://api64.ipify.org/**', route => route.fulfill({
    headers: { 'Access-Control-Allow-Origin': '*' },
    json: { ip: network.ip },
  }));
  return network;
}
