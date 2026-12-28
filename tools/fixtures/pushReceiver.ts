import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { PushTransport } from '../../apps/server/src/notifications/webPushTransport';

// 브라우저와 푸시 회사를 흉내 낸 수신 서버다. 서버 구현과 다른 node:crypto로 풀어 표준을 지켰는지 확인한다.
export type FakeBrowser = { endpoint: string; p256dh: string; auth: string; open: (body: Buffer) => string };

/** RFC 8291 본문을 받는 쪽 열쇠로 푼다. */
export function openPush(body: Buffer, privateKey: Buffer, auth: Buffer): string {
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(privateKey);
  const salt = body.subarray(0, 16);
  const sender = body.subarray(21, 21 + body[20]!);
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), sender]);
  const secret = Buffer.from(hkdfSync('sha256', ecdh.computeSecret(sender), auth, info, 32));
  const derive = (label: string, size: number) =>
    Buffer.from(hkdfSync('sha256', secret, salt, `Content-Encoding: ${label}\0`, size));
  const sealed = body.subarray(21 + sender.length);
  const decipher = createDecipheriv('aes-128-gcm', derive('aes128gcm', 16), derive('nonce', 12));
  decipher.setAuthTag(sealed.subarray(-16));
  const text = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]);
  if (text.at(-1) !== 2) throw Error('마지막 조각 표시가 없습니다.');
  return text.subarray(0, -1).toString('utf8');
}

export function fakeBrowser(name: string): FakeBrowser {
  const ecdh = createECDH('prime256v1');
  const point = ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    endpoint: `https://push.example/${name}`,
    p256dh: point.toString('base64url'),
    auth: auth.toString('base64url'),
    open: (body) => openPush(body, ecdh.getPrivateKey(), auth),
  };
}

/** 서명 열쇠 한 쌍을 시험 때마다 새로 만든다. */
export function vapidPair() {
  const ecdh = createECDH('prime256v1');
  const publicKey = ecdh.generateKeys().toString('base64url');
  return { publicKey, privateKey: ecdh.getPrivateKey().toString('base64url') };
}

/** Authorization 머리글의 서명을 확인하고 내용을 돌려준다. */
export function openVapid(header: string): { key: string; claims: { aud: string; exp: number; sub: string } } {
  const { token, key } = /^vapid t=(?<token>[^,]+), k=(?<key>.+)$/.exec(header)!.groups as Record<string, string>;
  const [head, claims, signature] = token!.split('.') as [string, string, string];
  const point = Buffer.from(key!, 'base64url');
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: point.subarray(1, 33).toString('base64url'),
    y: point.subarray(33).toString('base64url'),
  };
  const trusted = verify(
    'sha256',
    Buffer.from(`${head}.${claims}`),
    { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' },
    Buffer.from(signature, 'base64url'),
  );
  if (!trusted) throw Error('서명이 맞지 않습니다.');
  return { key: key!, claims: JSON.parse(Buffer.from(claims, 'base64url').toString('utf8')) };
}

export type Received = { path: string; authorization: string; ttl: string; body: Buffer };
/** loopback에서 기다리는 수신 서버와, 푸시 주소를 그리로 돌리는 보내기 함수다. */
export async function pushReceiver() {
  const received: Received[] = [];
  const state = { status: 201 };
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk as Uint8Array));
    const { authorization = '', ttl } = request.headers;
    received.push({ path: request.url!, authorization, ttl: String(ttl), body: Buffer.concat(chunks) });
    response.writeHead(state.status).end('receiver-private-text');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const transport: PushTransport = async ({ url, headers, body }) => {
    const { 'content-length': _length, ...rest } = headers;
    void _length;
    const response = await fetch(`${base}${new URL(url).pathname}`, {
      method: 'POST',
      headers: rest,
      body: new Uint8Array(body),
    });
    await response.arrayBuffer();
    return response.status;
  };
  return {
    received,
    state,
    transport,
    stop: () => new Promise<void>((resolve) => void server.close(() => resolve())),
  };
}
