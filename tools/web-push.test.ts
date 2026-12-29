import { createECDH } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { encryptPush, importWebPushKeys, vapidHeader } from '../apps/server/src/notifications/webPushCrypto';
import { isPublicAddress, parsePushEndpoint, resolvePublic } from '../apps/server/src/notifications/webPushTransport';
import { loadWebPush } from '../apps/server/src/notifications/webPush';
import { fakeBrowser, openPush, openVapid, vapidPair } from './fixtures/pushReceiver';

describe('웹 푸시 암호화 (AC-INT-32-6)', () => {
  it('시험용 수신기는 RFC 8291 부록 A의 본문을 푼다', () => {
    const body =
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN';
    const text = openPush(
      Buffer.from(body, 'base64url'),
      Buffer.from('q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94', 'base64url'),
      Buffer.from('BTBZMqHH6r4Tts7J_aSIgg', 'base64url'),
    );
    expect(text).toBe('When I grow up, I want to be a watermelon');
  });
  it('보내는 본문은 받는 브라우저만 풀고, 보낼 때마다 다르다', async () => {
    const [browser, other] = [fakeBrowser('a'), fakeBrowser('b')];
    const first = await encryptPush('조조가 공격했습니다.', browser);
    expect(browser.open(first)).toBe('조조가 공격했습니다.');
    expect(first.equals(await encryptPush('조조가 공격했습니다.', browser))).toBe(false);
    expect(() => other.open(first)).toThrow();
    await expect(encryptPush('가'.repeat(2000), browser)).rejects.toThrow('너무 깁니다');
  });
  it('서버 신분 표시는 푸시 회사 주소와 기한을 담아 서명한다', async () => {
    const pair = vapidPair();
    const keys = await importWebPushKeys('mailto:ops@example.invalid', pair.publicKey, pair.privateKey);
    const { key, claims } = openVapid(await vapidHeader(keys, 'https://push.example/secret-path', 1_000_000));
    expect(key).toBe(pair.publicKey);
    expect(claims).toEqual({ aud: 'https://push.example', exp: 1000 + 43_200, sub: 'mailto:ops@example.invalid' });
  });
  it('열쇠가 없으면 꺼져 있고, 짝이 안 맞거나 일부만 있으면 멈춘다', async () => {
    expect(await loadWebPush({})).toBeNull();
    await expect(loadWebPush({ WEB_PUSH_PUBLIC_KEY: 'x' })).rejects.toThrow('열쇠 설정');
    const other = createECDH('prime256v1');
    other.generateKeys();
    const wrong = other.getPrivateKey('base64url');
    const failure = importWebPushKeys('mailto:a@example.invalid', vapidPair().publicKey, wrong);
    await expect(failure).rejects.toThrow('열쇠 설정');
    await expect(failure).rejects.not.toThrow(wrong);
  });
});

describe('웹 푸시 주소 (AC-INT-32-6)', () => {
  it('https 이름 주소만 받는다', () => {
    expect(parsePushEndpoint('https://push.example/a?b=c').hostname).toBe('push.example');
    for (const bad of [
      'http://push.example/a',
      'https://push.example:8443/a',
      'https://user:pw@push.example/a',
      'https://127.0.0.1/a',
      'https://[::1]/a',
      'https://2130706433/a',
      'https://push.example/a#b',
      'file:///etc/passwd',
      '글자',
    ])
      expect(() => parsePushEndpoint(bad), bad).toThrow('브라우저 알림 주소가 올바르지 않습니다.');
  });
  it('안쪽 주소로 풀리는 이름은 하나라도 섞이면 거절한다', async () => {
    for (const inside of [
      '10.1.2.3',
      '127.0.0.1',
      '169.254.169.254',
      '172.31.0.1',
      '192.168.0.1',
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '::1',
      'fe80::1',
      'fc00::1',
      '::ffff:127.0.0.1',
      '64:ff9b::a00:1',
      '2002:7f00:1::',
      '이름',
    ])
      expect(isPublicAddress(inside), inside).toBe(false);
    expect(isPublicAddress('8.8.8.8') && isPublicAddress('2606:4700::1111')).toBe(true);
    const mixed = async () => [
      { address: '8.8.8.8', family: 4 },
      { address: '10.0.0.1', family: 4 },
    ];
    await expect(resolvePublic('push.example', mixed)).rejects.toThrow('주소가 올바르지');
    await expect(resolvePublic('push.example', async () => [])).rejects.toThrow('주소가 올바르지');
  });
});
