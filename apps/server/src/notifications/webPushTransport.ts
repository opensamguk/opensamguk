import type { LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { Agent, request } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

// 푸시 주소는 브라우저가 주지만 사용자가 꾸밀 수 있다. 밖에서 닿는 https 주소로만 보내고 응답은 짧게 읽고 버린다.
const TIMEOUT_MS = 10_000;
const MAX_RESPONSE = 16 * 1024;

export class PushEndpointError extends Error {
  constructor() {
    super('브라우저 알림 주소가 올바르지 않습니다.');
  }
}
export type PushRequest = { url: string; headers: Record<string, string>; body: Buffer };
export type PushTransport = (input: PushRequest) => Promise<number>;
export type PushResolver = (hostname: string) => Promise<LookupAddress[]>;

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const)
  blocked.addSubnet(net, prefix, 'ipv4');
// 전역 주소(2000::/3)만 받고, 그 안의 문서용, 6to4, Teredo 구역은 뺀다.
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
for (const [net, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const)
  blocked.addSubnet(net, prefix, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, 'ipv4');
  return family === 6 && globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

export function parsePushEndpoint(value: string): URL {
  const url = URL.canParse(value) ? new URL(value) : null;
  if (
    !url ||
    value.length > 2048 ||
    url.protocol !== 'https:' ||
    url.port !== '' ||
    url.username ||
    url.password ||
    url.hash ||
    // 숫자 주소는 이름 풀이를 건너뛰어 아래 검사를 피하므로 받지 않는다.
    isIP(url.hostname.replace(/^\[|\]$/g, '')) !== 0
  )
    throw new PushEndpointError();
  return url;
}

const resolveAll: PushResolver = (hostname) => lookup(hostname, { all: true });
export async function resolvePublic(hostname: string, resolver: PushResolver = resolveAll): Promise<LookupAddress[]> {
  const addresses = await resolver(hostname);
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) throw new PushEndpointError();
  return addresses;
}

// 등록할 때의 검사만으로는 나중에 바뀐 주소를 막지 못한다. 연결할 때 얻은 주소를 검사해 그 주소로만 잇는다.
const publicLookup: LookupFunction = (hostname, options, callback) => {
  resolvePublic(hostname).then(
    (all) => {
      const usable =
        options.family === 4 || options.family === 6 ? all.filter((a) => a.family === options.family) : all;
      if (!usable.length) callback(new PushEndpointError(), []);
      else if (options.all) callback(null, usable);
      else callback(null, usable[0]!.address, usable[0]!.family);
    },
    (error: Error) => callback(error, []),
  );
};
const agent = new Agent({ lookup: publicLookup, maxSockets: 10 });

/** 응답 번호만 돌려준다. 이어 보내기(3xx)는 따르지 않고, 오류에 주소를 싣지 않는다. */
export const sendPushRequest: PushTransport = ({ url, headers, body }) =>
  new Promise((resolve, reject) => {
    const failed = () => new Error('알림을 보내지 못했습니다.');
    const target = parsePushEndpoint(url);
    const outgoing = request(target, { method: 'POST', headers, agent }, (response) => {
      let bytes = 0;
      response.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > MAX_RESPONSE) outgoing.destroy(failed());
      });
      response.on('error', () => finish(failed()));
      response.on('end', () => finish(response.statusCode ?? 0));
    });
    // 소켓이 쉬는 시간만 재면 조금씩 흘려 보내는 응답을 끝없이 기다리므로 전체 시간을 잰다.
    const timer = setTimeout(() => outgoing.destroy(failed()), TIMEOUT_MS);
    const finish = (result: number | Error) => {
      clearTimeout(timer);
      if (typeof result === 'number') resolve(result);
      else reject(result);
    };
    outgoing.on('error', (error) => finish(error instanceof PushEndpointError ? error : failed()));
    outgoing.end(body);
  });
