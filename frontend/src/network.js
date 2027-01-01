// A local server or reverse proxy can see the same TCP peer on both sides
// of a VPN switch. Query an IP-only HTTPS endpoint from the owner's browser.
export async function publicIp() {
  try {
    const response = await fetch('https://api64.ipify.org/?format=json', {
      cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
      redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (response.ok) {
      const { ip } = await response.json();
      const address = normalize(ip);
      if (address) return address;
    }
  } catch {
    // Don't expose the response, address or network error in diagnostics.
  }
  if (import.meta.env?.VITE_LOG_ERRORS === '1') console.warn('Public IP lookup failed');
  throw new Error('Не удалось определить внешний IP-адрес. Проверьте доступ к api64.ipify.org и повторите попытку.');
}

function normalize(ip) {
  if (typeof ip !== 'string') return;
  // Accept only dotted decimal or IPv6 global unicast. URL validates the
  // octets/hextets and canonicalizes different spellings of the same IPv6.
  if (/^[23][\da-f]{3}:[\da-f:.]+$/i.test(ip)) {
    return new URL('https://[' + ip + ']').hostname.slice(1, -1);
  }
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip) || new URL('https://' + ip).hostname !== ip) return;
  const [a, b] = ip.split('.').map(Number);
  if (a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)) return;
  return ip;
}
