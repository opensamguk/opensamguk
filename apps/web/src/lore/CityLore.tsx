import { Panel } from '../main/Panel';
import { useLore } from './loreData';
import styles from './LorePage.module.css';
import { PlaceLink } from './LoreParts';
import { findSite } from './loreView';

// 도시 화면의 사료 칸 (D-120). 연혁만 보이고 명승은 이름만 적어 사료집으로 보낸다. 글이 없는 도시에는 칸을 두지 않는다.
export function CityLore({ worldId, cityName }: { worldId: string; cityName: string }) {
  const sites = useLore('sites');
  const landmarks = useLore('landmarks');
  const found = sites.data ? findSite(sites.data, cityName) : undefined;
  if (!found) return null;
  const [id, site] = found;
  const names = (landmarks.data ?? []).filter((row) => row.site === id).map((row) => row.name);
  return (
    <Panel title="사료">
      <p className={styles.meta}>
        {site.province} {site.commandery}, 지금의 {site.modern}
      </p>
      <p className={styles.text}>{site.text}</p>
      <p className={styles.meta}>출처: {site.source}</p>
      {names.length > 0 ? <p className={styles.text}>둘레의 명승: {names.join(', ')}</p> : null}
      <p className={styles.links}>
        <PlaceLink worldId={worldId} name={site.name}>
          사료집에서 보기
        </PlaceLink>
      </p>
    </Panel>
  );
}
