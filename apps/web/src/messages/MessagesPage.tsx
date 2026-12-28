import { useHome, useWorldId, useWorldEnded } from '../game/queries';
import pageStyles from '../pages/WorldPages.module.css';
import { MessagePanel } from './MessagePanel';
import { NationBoard } from './NationBoard';

// /w/:worldId/messages: 메시지를 읽고 쓴다. 위쪽 서신 단추가 이 화면을 연다.
export function MessagesPage() {
  const worldId = useWorldId();
  const general = useHome(worldId).data?.general;
  const ended = useWorldEnded(worldId);
  return (
    <section className={pageStyles.page}>
      <header className={pageStyles.header}>
        <h1>메시지</h1>
      </header>
      <MessagePanel worldId={worldId} />
      {general?.nationId != null ? (
        <NationBoard
          key={`${worldId}:${general.id}:${general.nationId}:${general.officerLevel}`}
          worldId={worldId}
          nationId={general.nationId}
          canWrite={!ended}
        />
      ) : null}
    </section>
  );
}
