const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str: string): Uint8Array {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + pad;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

async function aesKey(secret: string): Promise<CryptoKey> {
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(secret));
  return await crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function signState(uid: string, secret: string): Promise<string> {
  const nonceBytes = crypto.getRandomValues(new Uint8Array(12));
  const nonce = Array.from(nonceBytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  const payload = JSON.stringify({ uid, exp: Date.now() + 10 * 60 * 1000, nonce });
  const body = toBase64Url(encoder.encode(payload));
  const key = await hmacKey(secret);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(body)));
  return `${body}.${toBase64Url(sig)}`;
}

export async function verifyState(state: string, secret: string): Promise<{ uid: string; exp: number }> {
  const parts = String(state || '').split('.');
  if (parts.length !== 2) throw new Error('Invalid authorization state');
  const key = await hmacKey(secret);
  const sigBytes = fromBase64Url(parts[1]);
  const valid = await crypto.subtle.verify('HMAC', key, sigBytes, encoder.encode(parts[0]));
  if (!valid) throw new Error('Invalid authorization signature');
  const data = JSON.parse(decoder.decode(fromBase64Url(parts[0])));
  if (!data.uid || data.exp < Date.now()) throw new Error('Authorization link expired');
  return data;
}

export async function encrypt(value: string, secret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await aesKey(secret);
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(value)),
  );
  return `${toBase64Url(iv)}.${toBase64Url(encrypted)}`;
}

export async function decrypt(value: string, secret: string): Promise<string> {
  const parts = String(value || '').split('.');
  if (parts.length !== 2) throw new Error('Invalid encrypted payload');
  const iv = fromBase64Url(parts[0]);
  const cipher = fromBase64Url(parts[1]);
  const key = await aesKey(secret);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  return decoder.decode(plain);
}
