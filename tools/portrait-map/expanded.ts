// 큰 지도(san10-expanded) 시나리오의 모든 장수가 초상 대응표에 있는지 본다. 빠진 이름이 있으면 실패한다.
// 새 장수는 그림을 그려 이미지 저장소에 올리고 PORTRAIT_ID_MAX 다음 번호를 표에 더한다 (docs/image-assets.md §2).
// 사용: tsx tools/portrait-map/expanded.ts <시나리오 폴더>
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { portraitMapSchema, scenarioSchema } from '../../packages/rules/src/index';

const directory = process.argv[2];
if (!directory) throw Error('시나리오 폴더를 지정하세요.');
const names = new Set<string>();
for (const file of await readdir(directory))
  if (file.startsWith('san10-expanded-'))
    for (const row of scenarioSchema.parse(JSON.parse(await readFile(join(directory, file), 'utf8'))).general)
      names.add(row[1]);
const { portraits } = portraitMapSchema.parse(
  JSON.parse(await readFile(new URL('../../resources/portraits/san10-expanded-map.json', import.meta.url), 'utf8')),
);
const missing = [...names].filter((name) => !Object.hasOwn(portraits, name)).sort();
if (missing.length) throw Error(`초상이 없는 장수 ${missing.length}명: ${missing.join(', ')}`);
console.log(`장수 ${names.size}명 모두 초상이 있습니다.`);
