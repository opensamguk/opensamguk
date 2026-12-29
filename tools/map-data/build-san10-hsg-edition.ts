import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { hashState } from '../../packages/shared/src/node/hashState';
import { buildInitialWorld } from '../../packages/rules/src/world/bootstrap';
import { operationalMapSchema } from '../../packages/rules/src/world/map/operational';
import { correctExpandedPeople } from './expanded-people';
import { applyHsgLayout, type HsgLayout } from './hsg-layout';
import { scenarioSchema, type ScenarioResource } from '../../packages/rules/src/world/resources';
import { validateWorldResources } from '../../packages/rules/src/world/validate';

// 큰 지도 4판(D-124). 3판 자료의 거점과 91판 시나리오는 그대로 두고, 땅의 자리와 관문, 항구, 길을
// 후삼국지11에서 뽑은 배치(resources/map/san10-expanded-hsg-layout.json)로 바꾼다.
const [inputDir, outputDir, ...extra] = process.argv.slice(2);
if (!inputDir || !outputDir || extra.length) throw Error('3판 자료 디렉터리와 새 출력 디렉터리를 지정하세요.');
const local = async (path: string) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const input = async (path: string) => JSON.parse(await readFile(join(inputDir, path), 'utf8'));
const layout: HsgLayout = await local('../../resources/map/san10-expanded-hsg-layout.json');
const manifest = await input('manifest.json');
if (manifest.resourceVersion !== 3) throw Error('3판 자료가 필요합니다.');
const { descriptions } = await local('../../resources/map/san10-expanded-descriptions.json');
const old = operationalMapSchema.parse(await input('map.json'));
// 설명 글은 저장소의 정본을 쓴다.
const base = {
  ...old,
  sites: old.sites.map((site) => (descriptions[site.id] ? { ...site, description: descriptions[site.id] } : site)),
};
const byId = new Map(base.sites.map((site) => [site.id, site]));
const map = applyHsgLayout(base, layout);

// 새 관문은 딸린 도시를 가진 나라가 함께 가지고 시작한다. 그 도시가 비어 있으면 관문도 비어 있다.
const passes = layout.sites.flatMap((site) =>
  site.kind === 'PASS' ? [{ name: site.name, parent: byId.get(site.parent)!.name }] : [],
);
const materials = {
  map,
  unitSet: await local('../../resources/unitset/expanded.json'),
  statRules: await local('../../resources/scenario/five-stats.json'),
  portraitMap: { portraits: {} },
};
await mkdir(outputDir);
const write = (name: string, value: unknown) => writeFile(join(outputDir, name), JSON.stringify(value) + '\n');
const scenarios = [];
for (const entry of manifest.scenarios) {
  const source = correctExpandedPeople(scenarioSchema.parse(await input(entry.path)));
  const scenario: ScenarioResource = scenarioSchema.parse({
    ...source,
    nation: source.nation.map((nation) => {
      const cities = nation[8] as string[];
      return [
        ...nation.slice(0, 8),
        [...cities, ...passes.filter(({ parent }) => cities.includes(parent)).map(({ name }) => name)],
      ];
    }),
  });
  const report = validateWorldResources({ ...materials, scenario });
  if (report.status !== 'pass') throw Error(`${scenario.id}: ${JSON.stringify(report).slice(0, 1000)}`);
  const initial = buildInitialWorld({ ...materials, scenario, seed: 'san10-expanded-import' });
  await write(entry.path, scenario);
  scenarios.push({ ...entry, contentHash: hashState(scenario), initialHash: hashState(initial) });
}
await write('map.json', map);
await write('manifest.json', {
  ...manifest,
  resourceVersion: 4,
  map: { path: 'map.json', contentHash: hashState(map) },
  scenarios,
});
console.log(JSON.stringify({ sites: map.sites.length, routes: map.routes.length, scenarios: scenarios.length }));
