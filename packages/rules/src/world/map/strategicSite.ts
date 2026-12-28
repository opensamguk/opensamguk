import type { OperationalMapResource, OperationalSite, StrategicSite } from './operational';

// 명령 등록표까지 이어지는 행군 보급이 부르므로 지도 자료 형식(zod)과 떼어 둔다.
export function isStrategicSite(map: OperationalMapResource, site: OperationalSite): site is StrategicSite {
  return (
    site.kind === 'PASS' ||
    (site.kind === 'CITY' && (map.siteClassification !== 'd096' || [1, 2, 4, 5, 6, 7, 8, 9].includes(site.level))) ||
    (map.capturableFields === true &&
      site.kind === 'FIELD' &&
      site.anchorKey !== undefined &&
      site.region !== undefined)
  );
}
