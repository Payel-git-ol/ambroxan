import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';

const bytes = value => new TextEncoder().encode(JSON.stringify(value));
const random = size => crypto.getRandomValues(new Uint8Array(size));
export const token = () => random(32).toHex();
export const digest = async text =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).toHex();

async function derive(material, salt) {
  const key = await crypto.subtle.importKey('raw', material, 'PBKDF2', false, ['deriveBits']);
  const params = { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 };
  return new Uint8Array(await crypto.subtle.deriveBits(params, key, 512));
}

export function aes(raw) {
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function profileKeys(email, password, salt) {
  const root = await derive(bytes([email, password]), bytes(['profile-v1', salt]));
  try {
    return {
      catalog: await aes(root.subarray(0, 32)),
      binding: await crypto.subtle.importKey('raw', root.subarray(32),
        { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
    };
  } finally {
    root.fill(0);
  }
}

export async function seal(key, context, value) {
  const iv = random(12);
  const params = { name: 'AES-GCM', iv, additionalData: bytes(context) };
  const data = await crypto.subtle.encrypt(params, key, bytes(value));
  return { iv: iv.toBase64(), data: new Uint8Array(data).toBase64() };
}

export async function unseal(key, context, payload) {
  const params = {
    name: 'AES-GCM',
    iv: Uint8Array.fromBase64(payload.iv),
    additionalData: bytes(context),
  };
  const data = await crypto.subtle.decrypt(params, key, Uint8Array.fromBase64(payload.data));
  return JSON.parse(new TextDecoder().decode(data));
}

// Family names avoid locking out a profile after routine browser patch updates.
export function environment(nav = navigator) {
  const ua = nav.userAgent;
  const browser = ['Edg', 'OPR', 'Firefox', 'FxiOS', 'Chrome', 'CriOS', 'Safari'].find(id => ua.includes(id)) ?? 'other';
  return [nav.platform, ua.match(/Android|Windows|iPhone|iPad|Mac OS|Linux/)?.[0],
    browser, nav.hardwareConcurrency, nav.deviceMemory ?? null];
}

async function sign(key, value) {
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes(value)));
}

export async function attempt(profile, id, system) {
  return {
    id,
    actor: (await sign(profile.binding, ['actor', id])).toHex(),
    device: await digest(JSON.stringify([profile.device, system, id])),
  };
}

// Regenerate the ML-KEM keypair for this one operation. Only the encapsulated
// ciphertext is persisted. The profile key also binds the email and login password.
async function cellKey(profile, id, factors, kem, legacy = false) {
  const { network, publicIp, system, place, password } = factors;
  if (!network || !publicIp) throw new Error('Missing network factor');
  const inputs = [id, profile.device, network, system, place, password];
  const material = await sign(profile.binding,
    legacy ? ['cell-v1', ...inputs] : ['cell-v2', ...inputs, publicIp]);
  const seed = await derive(material, bytes(['ml-kem-768', id]));
  material.fill(0);
  const pair = ml_kem768.keygen(seed);
  seed.fill(0);
  let sharedSecret;
  try {
    if (kem === undefined) {
      const result = ml_kem768.encapsulate(pair.publicKey);
      sharedSecret = result.sharedSecret;
      kem = result.cipherText.toBase64();
    } else {
      sharedSecret = ml_kem768.decapsulate(Uint8Array.fromBase64(kem), pair.secretKey);
    }
    return { key: await aes(sharedSecret), kem };
  } finally {
    pair.secretKey.fill(0);
    sharedSecret?.fill(0);
  }
}

export async function createCell(profile, receipt, factors, fields) {
  const id = await digest(receipt);
  const { key, kem } = await cellKey(profile, id, factors);
  const payload = await seal(key, [id, 1], { receipt, fields });
  return { id, kem, payload, ip_bound: true };
}

async function decryptCell(profile, id, factors, envelope, legacy) {
  const { revision, payload, kem } = envelope;
  const { key } = await cellKey(profile, id, factors, kem, legacy);
  const { receipt, fields } = await unseal(key, [id, revision], payload);
  if (await digest(receipt) !== id) throw new Error('Invalid receipt');
  return { key, id, receipt, revision, fields };
}

export async function unlockCell(profile, id, factors, envelope) {
  if (envelope.ip_bound !== true) throw new Error('Expected IP-bound record');
  return decryptCell(profile, id, factors, envelope, false);
}

// Only for an explicit, one-time upgrade. Never retry a failed v2 decryption
// with v1. Keep the ID and receipt so the local catalog remains valid.
export async function bindLegacyCell(profile, id, factors, envelope) {
  if (envelope.ip_bound !== false) throw new Error('Expected legacy record');
  const { receipt, fields, revision } = await decryptCell(profile, id, factors, envelope, true);
  const { key, kem } = await cellKey(profile, id, factors);
  const payload = await seal(key, [id, revision + 1], { receipt, fields });
  return {
    update: { receipt, revision, payload, kem },
    cell: { key, id, receipt, revision: revision + 1, fields },
  };
}

export async function editCell({ key, id, receipt, revision, fields }, values) {
  const edited = fields.map(({ name }, index) => ({ name, value: values[index] }));
  const payload = await seal(key, [id, revision + 1], { receipt, fields: edited });
  return { receipt, revision, payload };
}
