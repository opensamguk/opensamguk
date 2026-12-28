import { createHash, webcrypto } from 'node:crypto';

// 웹 푸시 본문 암호화(RFC 8291, aes128gcm)와 서버 신분 표시(RFC 8292, VAPID)다. 표준 Web Crypto만 쓴다.
const { subtle } = webcrypto;
const P256 = { name: 'ECDH', namedCurve: 'P-256' } as const;
const RECORD_SIZE = 4096;
const TOKEN_SECONDS = 12 * 3600;
export const fromBase64url = (value: string) => Buffer.from(value, 'base64url');

export type WebPushKeys = { subject: string; publicKey: string; signingKey: webcrypto.CryptoKey };

/** 열쇠 한 쌍을 확인하고 읽는다. 형식이 틀리면 던진다. 오류에 열쇠 값을 싣지 않는다. */
export async function importWebPushKeys(subject: string, publicKey: string, privateKey: string): Promise<WebPushKeys> {
  const point = fromBase64url(publicKey);
  if (!/^(mailto:|https:\/\/)\S+$/.test(subject) || point.length !== 65 || point[0] !== 4)
    throw new Error('웹 푸시 열쇠 설정을 확인하세요.');
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: point.subarray(1, 33).toString('base64url'),
    y: point.subarray(33).toString('base64url'),
  };
  const algorithm = { name: 'ECDSA', namedCurve: 'P-256' };
  const signature = { name: 'ECDSA', hash: 'SHA-256' };
  const probe = Buffer.from('opensamguk');
  try {
    const signingKey = await subtle.importKey('jwk', { ...jwk, d: privateKey }, algorithm, false, ['sign']);
    const verifyKey = await subtle.importKey('jwk', jwk, algorithm, false, ['verify']);
    const signed = await subtle.sign(signature, signingKey, probe);
    if (!(await subtle.verify(signature, verifyKey, signed, probe))) throw new Error();
    return { subject, publicKey: point.toString('base64url'), signingKey };
  } catch {
    throw new Error('웹 푸시 열쇠 설정을 확인하세요.');
  }
}

type Bytes = Uint8Array<ArrayBuffer>;
async function hkdf(salt: Bytes, secret: Bytes, info: Bytes, bytes: number): Promise<Buffer<ArrayBuffer>> {
  const key = await subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return Buffer.from(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

export async function encryptPush(text: string, subscription: { p256dh: string; auth: string }): Promise<Buffer> {
  const receiver = fromBase64url(subscription.p256dh);
  const pair = await subtle.generateKey(P256, false, ['deriveBits']);
  const sender = Buffer.from(await subtle.exportKey('raw', pair.publicKey));
  const receiverKey = await subtle.importKey('raw', receiver, P256, false, []);
  const shared = await subtle.deriveBits({ name: 'ECDH', public: receiverKey }, pair.privateKey, 256);
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), receiver, sender]);
  const secret = await hkdf(fromBase64url(subscription.auth), Buffer.from(shared), info, 32);
  const salt = Buffer.from(webcrypto.getRandomValues(new Uint8Array(16)));
  const key = await hkdf(salt, secret, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const iv = await hkdf(salt, secret, Buffer.from('Content-Encoding: nonce\0'), 12);
  const cipherKey = await subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
  // 마지막 조각이라는 표시(2)를 본문 뒤에 붙인다.
  const body = Buffer.concat([Buffer.from(text, 'utf8'), Buffer.from([2])]);
  if (body.length + 16 > RECORD_SIZE - 86) throw new Error('알림 본문이 너무 깁니다.');
  const sealed = Buffer.from(await subtle.encrypt({ name: 'AES-GCM', iv }, cipherKey, body));
  const head = Buffer.alloc(5);
  head.writeUInt32BE(RECORD_SIZE);
  head[4] = sender.length;
  return Buffer.concat([salt, head, sender, sealed]);
}

export async function vapidHeader(keys: WebPushKeys, endpoint: string, now: number): Promise<string> {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + TOKEN_SECONDS, sub: keys.subject };
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part(claims)}`;
  const signature = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.signingKey, Buffer.from(unsigned));
  return `vapid t=${unsigned}.${Buffer.from(signature).toString('base64url')}, k=${keys.publicKey}`;
}

/** 브라우저가 준 구독 열쇠로 실제로 암호화할 수 있는지 확인한다. 곡선 위에 없는 점은 importKey가 거절한다. */
export async function validSubscriptionKeys({ p256dh, auth }: { p256dh: string; auth: string }): Promise<boolean> {
  const point = fromBase64url(p256dh);
  if (point.length !== 65 || point[0] !== 4 || fromBase64url(auth).length !== 16) return false;
  return subtle.importKey('raw', point, P256, false, []).then(
    () => true,
    () => false,
  );
}
/** 화면이 지금 브라우저의 구독을 알아보게 하는 값이다. 주소 자체는 비밀이라 돌려주지 않는다. */
export const endpointHash = (endpoint: string) => createHash('sha256').update(endpoint).digest('hex');
