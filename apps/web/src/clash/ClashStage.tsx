import { CLASH_SCENE_MS, type ClashEvent, type ClashSide, type ClashView } from '@opensamguk/rules/clash';
import { useEffect, useRef, useState } from 'react';
import styles from './ClashPage.module.css';
import { createFieldScene } from './stage/fieldScene';
import { CREW_ROLES, dressActors, type RoundScene, type Scene, type SceneLook } from './stage/scene';
import { createSiegeScene } from './stage/siegeScene';
import { loadStageImages, STAGE_H, STAGE_W } from './stage/sprites';

export interface PlayingRound extends RoundScene {
  events: ClashEvent[];
  names: Record<ClashSide, string>;
}

/** 화면에 크게 띄우는 사건. 숫자가 바뀐 사건은 위쪽 막대가 보여 준다. */
const LOUD = new Set<ClashEvent['kind']>(['aide', 'strike', 'blocked', 'even', 'duel', 'wounded', 'rout', 'end']);

/** 장면 그림판. 규칙이 이미 정한 결과를 보여 주기만 한다. */
export function ClashStage({
  view,
  look,
  round,
  onDone,
}: {
  view: ClashView;
  look: SceneLook;
  round: PlayingRound | null;
  onDone: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const started = useRef<number | null>(null);
  const [scene, setScene] = useState<Scene | null>(null);
  const [caption, setCaption] = useState<ClashEvent | null>(null);
  const { mode } = view;

  useEffect(() => {
    let alive = true;
    // 그림을 읽고 옷에 색을 입힌 뒤에 무대를 세운다. 한 싸움 동안 다시 세우지 않는다.
    const build = async () => {
      const images = await loadStageImages(
        CREW_ROLES.flatMap((role) => [look.attack.crews[role], look.defend.crews[role]]),
      );
      const actors = await dressActors(images, look);
      if (!alive) return;
      const small = window.innerWidth < 820;
      setScene((mode === 'field' ? createFieldScene : createSiegeScene)(images, actors, look, small));
    };
    void build();
    return () => {
      alive = false;
      setScene(null);
    };
  }, [look, mode]);

  useEffect(() => {
    const pen = canvas.current?.getContext('2d');
    if (!pen || !scene) return;
    let frame = 0;
    const draw = (now: number) => {
      const elapsed = started.current === null ? null : (now - started.current) / 1_000;
      scene.draw(pen, now / 1_000, elapsed);
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [scene]);

  useEffect(() => {
    if (!scene) return;
    if (!round) {
      started.current = null;
      scene.rest(view);
      return;
    }
    scene.play(round);
    started.current = performance.now();
    const timers = round.events
      .filter((event) => LOUD.has(event.kind))
      .map((event) => window.setTimeout(() => setCaption(event), event.at));
    timers.push(
      window.setTimeout(() => {
        setCaption(null);
        onDone();
      }, CLASH_SCENE_MS),
    );
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      setCaption(null);
    };
  }, [scene, round, view, onDone]);

  return (
    <div className={styles.stage}>
      <canvas ref={canvas} width={STAGE_W} height={STAGE_H} aria-hidden="true" />
      <p className={styles.caption} data-on={caption !== null} aria-hidden="true">
        {caption?.text}
      </p>
    </div>
  );
}
