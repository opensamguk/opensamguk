// 이 월드의 진행 정보. 전체 메뉴를 열었을 때만 보인다(INT-25 진행 정보 줄을 옮김). 못 받은 값은 뺀다.
import { useQuery } from '@tanstack/react-query';
import { retryUnlessClientError } from '../game/errors';
import type { WorldSummary } from '../game/types';
import { humanQuotaText, seasonOf, settingTags } from '../main/mainProgress';
import { useTRPC } from '../trpc';
import styles from './StageMenu.module.css';

const buildRevision = import.meta.env.VITE_SOURCE_REVISION;
const releaseRevision = /^[a-f0-9]{40}$/.test(buildRevision ?? '') ? buildRevision : undefined;
const serverClock = new Intl.DateTimeFormat('ko-KR', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function WorldProgress({
  worldId,
  world,
  nations,
  sites,
}: {
  worldId: string;
  world: WorldSummary;
  nations: number;
  sites: number;
}) {
  const trpc = useTRPC();
  const mine = useQuery(trpc.general.mine.queryOptions({ worldId }));
  // 시나리오 제목은 로비 목록에서 읽는다. 목록은 끝난 월드를 빼므로 끝난 판이면 함께 달라고 한다.
  const lobbyWorlds = useQuery({
    ...trpc.lobby.worlds.queryOptions(world.status === 'ENDED' ? { includeEnded: true } : undefined),
    retry: retryUnlessClientError,
  });
  const row = lobbyWorlds.data?.find((entry) => entry.id === worldId);
  const listed = row?.status === 'UNKNOWN' ? undefined : row;
  const season = seasonOf(world.gameDate.month);
  const humans = humanQuotaText(world.quota ?? listed?.humanGenerals);
  const settings = settingTags({
    truce: world.truce,
    generalCreationEnabled: mine.data?.creationRules.generalCreationEnabled,
    npcPlayEnabled: mine.data?.creationRules.npcPlayEnabled,
  });
  return (
    <section className={styles.progress} aria-label="게임 진행 정보" data-testid="main-progress">
      <strong className={styles.worldName}>{world.name}</strong>
      <span>
        {world.gameDate.year}년 {world.gameDate.month}월
        {season ? <span data-testid="main-season"> {season}</span> : null}
      </span>
      <span>턴 {world.turnTermMinutes}분</span>
      <span>국가 {nations}</span>
      <span>거점 {sites}</span>
      {humans ? <span data-testid="main-humans">{humans}</span> : null}
      {typeof world.npcCount === 'number' ? (
        <span data-testid="main-npcs">NPC {world.npcCount.toLocaleString('ko-KR')}명</span>
      ) : null}
      {world.serverTime ? (
        <span>
          지금 <time dateTime={world.serverTime}>{serverClock.format(new Date(world.serverTime))}</time>
        </span>
      ) : null}
      {world.technologyEra ? (
        <span title="기준에 도달한 국가는 기술 연구 증가량이 4분의 1로 줄어듭니다">
          기술 {world.technologyEra.level}등급까지
          {world.technologyEra.nextYear ? ` (${world.technologyEra.nextYear}년에 한 등급 오름)` : ''}
        </span>
      ) : null}
      {world.scenarioType ? (
        <span data-testid="main-scenario-type">{world.scenarioType === 'historical' ? '역사' : '가상'}</span>
      ) : null}
      {listed ? <span data-testid="main-scenario">{listed.scenarioTitle}</span> : null}
      {settings.map((tag) => (
        <span key={tag} data-testid="main-setting">
          {tag}
        </span>
      ))}
      {releaseRevision ? (
        <span title={releaseRevision}>
          빌드 <code>{releaseRevision.slice(0, 8)}</code>
        </span>
      ) : null}
    </section>
  );
}
