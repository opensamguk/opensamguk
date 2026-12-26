import { operationalMapSchema, type OperationalMapResource } from '../../packages/rules/src/world/map/operational';

type Site = OperationalMapResource['sites'][number];
export type HsgLayout = {
  basemap: OperationalMapResource['basemap'];
  positions: Record<string, { x: number; y: number }>;
  sites: Array<
    { id: string; name: string; description: string; position: { x: number; y: number } } & (
      { kind: 'PASS'; anchorKey: number; parent: string } | { kind: 'PORT'; parentCityId: string }
    )
  >;
  routes: OperationalMapResource['routes'];
};

/** 3판 지도의 거점은 두고 자리, 새 관문과 항구, 길을 후삼국지11에서 뽑은 배치로 바꾼다(D-124). */
export function applyHsgLayout(base: OperationalMapResource, layout: HsgLayout): OperationalMapResource {
  const byId = new Map(base.sites.map((site) => [site.id, site]));
  const moved = base.sites.map((site): Site => {
    const position = layout.positions[site.id];
    if (!position) throw Error(`자리가 없는 거점: ${site.name}`);
    return { ...site, position };
  });
  const added = layout.sites.map((site): Site => {
    if (site.kind === 'PORT') return site;
    const { parent, ...pass } = site;
    const owner = byId.get(parent);
    if (owner?.kind !== 'CITY') throw Error(`관문이 딸린 도시가 없습니다: ${site.name}`);
    const defence = { initial: 5000, max: 10_000 };
    return { ...pass, region: owner.region, defence, wall: defence };
  });
  return operationalMapSchema.parse({
    ...base,
    basemap: layout.basemap,
    sites: [...moved, ...added],
    routes: layout.routes,
  });
}
