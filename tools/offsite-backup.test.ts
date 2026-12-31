import { spawn, spawnSync } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';

const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/bash';
const script = fileURLToPath(new URL('./offsite-backup.sh', import.meta.url)).replaceAll('\\', '/');
const keyId = 'TESTKEYID';
const secret = 'testSecretKey0123456789';
const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data).digest();

// 서명을 실제로 계산해 맞는 요청만 받는 가짜 S3 보관소다.
const objects = new Map<string, Buffer>();
const calls: string[] = [];
let broken: 'none' | 'put' | 'corrupt' = 'none';
function signed(request: IncomingMessage, body: Buffer) {
  const match =
    /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/(\w+)\/s3\/aws4_request, ?SignedHeaders=([^,]+), ?Signature=(\w+)$/.exec(
      request.headers.authorization ?? '',
    );
  if (!match) return false;
  const [, id, day, region, names, signature] = match as unknown as string[];
  const payload = String(request.headers['x-amz-content-sha256']);
  const headers = names!.split(';').map((name) => `${name}:${String(request.headers[name]).trim()}\n`);
  const canonical = [request.method, request.url, '', headers.join(''), names, payload].join('\n');
  const scope = `${day}/${region}/s3/aws4_request`;
  const text = ['AWS4-HMAC-SHA256', request.headers['x-amz-date'], scope, sha(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${secret}`, day!), region!), 's3'), 'aws4_request');
  return id === keyId && payload === sha(body) && hmac(key, text).toString('hex') === signature;
}
const server = createServer(async (request, response) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const body = Buffer.concat(chunks);
  calls.push(request.method!);
  if (!signed(request, body)) return void response.writeHead(403).end();
  if (request.method === 'PUT') {
    if (broken === 'put') return void response.writeHead(500).end();
    objects.set(request.url!, body);
    return void response.writeHead(200).end();
  }
  const found = objects.get(request.url!);
  if (!found) return void response.writeHead(404).end();
  response.writeHead(200).end(broken === 'corrupt' ? Buffer.concat([found, Buffer.from('x')]) : found);
});

let keys: string;
let root: string;
const openssl = (args: string[], cwd: string) => {
  const result = spawnSync(bash, ['-c', 'openssl "$@"', 'openssl', ...args], {
    cwd,
    env: { ...process.env, MSYS_NO_PATHCONV: '1' },
  });
  if (result.status !== 0) throw new Error(result.stderr.toString());
};
beforeAll(async () => {
  keys = await mkdtemp(join(tmpdir(), 'offsite-keys-'));
  openssl(
    // prettier-ignore
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=backup', '-days', '2', '-keyout', 'key.pem', '-out', 'cert.pem'],
    keys,
  );
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
}, 60_000);
afterAll(async () => {
  await new Promise((done) => server.close(done));
  await rm(keys, { recursive: true, force: true });
});
beforeEach(async () => {
  objects.clear();
  calls.length = 0;
  broken = 'none';
  root = await mkdtemp(join(tmpdir(), 'offsite-unit-'));
  await mkdir(join(root, 'backup dir'));
  await config();
});
afterEach(() => rm(root, { recursive: true, force: true }));

const config = (change: Record<string, string> = {}) =>
  writeFile(
    join(root, 'offsite.env'),
    Object.entries({
      ENDPOINT: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      BUCKET: 'backup-test',
      ACCESS_KEY_ID: keyId,
      SECRET_ACCESS_KEY: secret,
      ...change,
    })
      .map(([name, value]) => `${name}=${value}\n`)
      .join(''),
  );
async function backup(id: string, ageDays = 0, hash?: string) {
  const name = `backup-20261231t191005z-${id.repeat(32)}`;
  const dump = Buffer.from([80, 71, 68, 77, 80, 0, 13, 10, 255, id.charCodeAt(0)]);
  const created = Math.floor(Date.now() / 1000) - ageDays * 86_400;
  await writeFile(join(root, 'backup dir', `${name}.dump`), dump);
  await writeFile(
    join(root, 'backup dir', `${name}.manifest.json`),
    `{\n"format":"t215-pg-custom-v1",\n"createdUnix":${created},\n"size":${dump.length},\n"sha256":"${hash ?? sha(dump)}",\n"success":true\n}\n`,
  );
  return { name, dump };
}
const run = () =>
  new Promise<{ code: number | null; out: string; err: string }>((done, reject) => {
    const slash = (path: string) => path.replaceAll('\\', '/');
    const child = spawn(bash, [
      ...[script, '--backup-dir', slash(join(root, 'backup dir')), '--certificate', slash(join(keys, 'cert.pem'))],
      ...['--config', slash(join(root, 'offsite.env'))],
    ]);
    let out = '';
    let err = '';
    child.stdout.on('data', (data) => (out += String(data)));
    child.stderr.on('data', (data) => (err += String(data)));
    child.on('error', reject);
    child.on('close', (code) => done({ code, out, err }));
  });
const leftovers = async () => (await readdir(join(root, 'backup dir'))).filter((name) => name.startsWith('.'));

it('AC-M2-09 잠근 백업을 올리고 개인 열쇠로만 원래 백업을 되찾는다', async () => {
  const { name, dump } = await backup('a');
  expect(await run()).toEqual({ code: 0, out: 'ok sent=1 kept=0\n', err: '' });
  const sealed = objects.get(`/backup-test/${name}.tar.cms`)!;
  expect(sealed.includes(dump)).toBe(false);
  await writeFile(join(root, 'got.cms'), sealed);
  await writeFile(join(root, 'key.pem'), await readFile(join(keys, 'key.pem')));
  openssl(
    ['cms', '-decrypt', '-binary', '-inform', 'DER', '-in', 'got.cms', '-inkey', 'key.pem', '-out', 'got.tar'],
    root,
  );
  expect(spawnSync(bash, ['-c', 'tar -xf got.tar'], { cwd: root }).status).toBe(0);
  expect(await readFile(join(root, `${name}.dump`))).toEqual(dump);
  expect(await readFile(join(root, `${name}.manifest.json`))).toEqual(
    await readFile(join(root, 'backup dir', `${name}.manifest.json`)),
  );

  // 이미 있는 것은 다시 올리지 않고 빠진 것만 채운다.
  await backup('b');
  calls.length = 0;
  expect(await run()).toMatchObject({ code: 0, out: 'ok sent=1 kept=1\n' });
  expect(calls.sort()).toEqual(['GET', 'HEAD', 'HEAD', 'PUT']);
  expect(await leftovers()).toEqual([]);
}, 60_000);

it('AC-M2-09 이틀이 지난 백업은 올리지 않아 처리방침의 7일을 넘기지 않는다', async () => {
  await backup('a', 3);
  expect(await run()).toMatchObject({ code: 1, err: 'failed NO_BACKUP\n' });
  await backup('b', 1);
  expect(await run()).toMatchObject({ code: 0, out: 'ok sent=1 kept=0\n' });
  expect([...objects.keys()].join()).toContain('b'.repeat(32));
}, 60_000);

it('AC-M2-09 깨진 백업, 거절, 잘못 저장된 사본은 실패로 끝나고 열쇠를 남기지 않는다', async () => {
  await backup('a', 0, 'f'.repeat(64));
  expect(await run()).toMatchObject({ code: 1, err: 'failed DUMP_HASH\n' });
  expect(objects.size).toBe(0);
  await backup('a');
  broken = 'put';
  expect(await run()).toMatchObject({ code: 1, err: 'failed PUT_500\n' });
  broken = 'corrupt';
  expect(await run()).toMatchObject({ code: 1, err: 'failed VERIFY\n' });
  await config({ SECRET_ACCESS_KEY: 'wrongSecret' });
  const denied = await run();
  expect(denied).toMatchObject({ code: 1, err: 'failed HEAD_403\n' });
  expect(denied.out + denied.err).not.toContain('wrongSecret');
  await config({ ENDPOINT: 'http://example.com' });
  expect(await run()).toMatchObject({ code: 1, err: 'failed CONFIG\n' });
  expect(await leftovers()).toEqual([]);
}, 60_000);
