// 큰 지도(san10-expanded) 장수의 초상 대응표를 만든다. 이름과 초상 ID만 적는다.
// 사용: tsx tools/portrait-map/expanded.ts <시나리오 폴더>
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { scenarioSchema } from '../../packages/rules/src/index';
import { matchExpanded, parseRegistry, type ManualMatch } from './convert';

const directory = process.argv[2];
if (!directory) throw Error('시나리오 폴더를 지정하세요.');
const names = new Set<string>();
for (const file of await readdir(directory))
  if (file.startsWith('san10-expanded-'))
    for (const row of scenarioSchema.parse(JSON.parse(await readFile(join(directory, file), 'utf8'))).general)
      names.add(row[1]);
const local = async (path: string) => readFile(new URL(path, import.meta.url), 'utf8');
const { readings } = JSON.parse(await local('hanja-readings.json')) as { readings: Record<string, string> };
const known = JSON.parse(await local('../../resources/portraits/191-map.json')) as {
  portraits: Record<string, number>;
};
const { matches } = JSON.parse(await local('expanded-manual.json')) as { matches: Record<string, ManualMatch> };
const portraits = matchExpanded(
  [...names],
  parseRegistry(await local('registry.tsv')),
  readings,
  known.portraits,
  matches,
);
await writeFile(
  new URL('../../resources/portraits/san10-expanded-map.json', import.meta.url),
  `${JSON.stringify({ portraits }, null, 2)}\n`,
);
console.log(`초상 대응 ${Object.keys(portraits).length}명 / 이름 ${names.size}개`);
