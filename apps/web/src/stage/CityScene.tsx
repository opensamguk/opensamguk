// 성 화면(D-123). 사용자 2026-12-26: "성 화면은 삼국지 7을 분석해줘. 다시 만들어야 할 것 같아. 저거 쇠맛 많이 나네."
// 칸마다 낱장 그림을 심던 방식을 버리고, 통짜로 칠한 전경 한 장 위에 다섯 구역과 들판의 나무패를 건다.
// 건물을 짓는 자리는 구역을 누르면 뜨는 성 도면(CastleWindow)에서 고른다. 땅 슬롯 규칙(D-107)은 그대로다.
import { useEffect, useMemo, useRef, useState } from 'react';
import { castleStyle, type SiteKind } from '../main/siteModels';
import { buildingName, cityGrade, stageArt, type CityLand } from './cityLand';
import {
  DISTRICTS,
  PICTURE_SPOTS,
  districtCounts,
  districtOf,
  pictureOf,
  type DistrictKey,
  type PictureName,
  type Season,
  restingScroll,
  tagTops,
} from './cityPictures';
import { drawScenery, moodFilter } from './cityWeather';
import { buildLine, loadTalk, talkTo, type TalkContext, type TalkPack } from './cityTalk';
import styles from './CityScene.module.css';

const NO_CONDS: readonly string[] = [];
const DEFAULT_TALK: TalkContext = { ruler: '주공', taesu: '태수', enemy: '적', generals: [] };
const TALK_EVERY = 11_000;
const TALK_FOR = 5_600;

const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;

/** 화면에 보일 수 있는 가장 가까운 철 그림. 아직 없는 철이면 가을 그림을 쓴다. */
function paintingUrl(name: string, season: Season): string | null {
  return stageArt(`city/panorama/${name}-${season}.webp`) ?? stageArt(`city/panorama/${name}-autumn.webp`);
}

/** 그림 위에서 움직이는 층(연기, 깃발, 날씨). 움직임을 줄이는 설정이면 한 틀만 그린다. */
function Motion({
  season,
  conditions,
  picture,
  factionColor,
}: {
  season: Season;
  conditions: readonly string[];
  picture: PictureName;
  factionColor: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext?.('2d');
    if (!canvas || !ctx) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    let frame = 0;
    let last = 0;
    const paint = (time: number) => {
      if (!still) frame = requestAnimationFrame(paint);
      if (time - last < 40) return; // 초당 25틀이면 연기와 깃발에 넉넉하다.
      last = time;
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      const width = Math.round(canvas.clientWidth * ratio);
      const height = Math.round(canvas.clientHeight * ratio);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      drawScenery(
        ctx,
        { width, height, season, conds: conditions, spots: PICTURE_SPOTS[picture], flagColor: factionColor },
        time / 1000,
      );
    };
    frame = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(frame);
  }, [season, conditions, picture, factionColor]);

  return <canvas ref={canvasRef} className={styles.motion} aria-hidden="true" />;
}

export function CityScene({
  cityName,
  kind,
  level,
  place,
  land,
  season = 'spring',
  conditions: conditionsProp = NO_CONDS,
  talkContext = DEFAULT_TALK,
  factionColor = '#2a56b8',
  upgrading = false,
  onOpen,
}: {
  cityName: string;
  kind: SiteKind;
  level: number | undefined;
  place?: { name?: string | undefined; region?: number | undefined } | undefined;
  season?: Season | undefined;
  /** 켜진 상황(홍수, 역병, 전투, 풍년 등 cityTalk/common.json의 situations 키). */
  conditions?: readonly string[] | undefined;
  /** 대사 속 이름 자리(군주, 태수, 적 세력, 성 안 장수). */
  talkContext?: TalkContext | undefined;
  /** 세력 색(깃발). */
  factionColor?: string | undefined;
  /** 증축, 감축 준비 중이면 이름 패에 알린다(INT-30). */
  upgrading?: boolean | undefined;
  /** 서버 건설 정보. 재야나 적 성이면 없다. */
  land?: CityLand | null | undefined;
  /** 구역 나무패를 누르면 그 구역의 도면을 연다. */
  onOpen?: ((district: DistrictKey) => void) | undefined;
}) {
  // 부르는 쪽이 그릴 때마다 새 배열을 넘겨도 다시 그리지 않게 내용으로 묶는다.
  const condKey = conditionsProp.join(',');
  const conditions = useMemo(() => (condKey ? condKey.split(',') : NO_CONDS), [condKey]);
  const grade = cityGrade(kind, level);
  const style = castleStyle(place);
  const name = pictureOf(kind, level, style);
  const spots = PICTURE_SPOTS[name];
  const url = paintingUrl(name, season);
  const [ready, setReady] = useState<string | null>(null);
  const sceneRef = useRef<HTMLDivElement | null>(null);
  // 세로로 긴 화면에서는 성문과 시장부터 보이고, 옆으로 밀면 나머지 구역이 나온다.
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const canSlide = () => /auto|scroll/.test(getComputedStyle(scene).overflowX);
    let slides = canSlide();
    const place = () => {
      const { scrollWidth, clientWidth } = scene;
      const gate = (scrollWidth * spots.tags.gate[0]) / 100 - clientWidth / 2;
      // 밀 수 없는 넓은 창은 그대로 둔다. 자리를 옮기면 패가 장수 목록 밑에 들어가도 꺼낼 길이 없다.
      scene.scrollLeft = slides ? restingScroll(gate, scrollWidth, clientWidth, spots.tags) : gate;
    };
    place();
    // 창 크기가 바뀌면 다시 잡는다. 밀 수 있는 창에서는 보던 자리를 지킨다.
    const onResize = () => {
      const now = canSlide();
      if (now && slides) return;
      slides = now;
      place();
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [spots]);
  const counts = useMemo(() => districtCounts(land), [land]);
  const empty = land?.slots.filter((slot) => !slot.building).length;

  // 대사 꾸러미(지역 양식마다 따로 불러온다).
  const [pack, setPack] = useState<TalkPack | null>(null);
  useEffect(() => {
    let live = true;
    setPack(null);
    void loadTalk(style).then((loaded) => live && setPack(loaded));
    return () => {
      live = false;
    };
  }, [style]);
  const [bubble, setBubble] = useState<{ district: DistrictKey; who: string; text: string } | null>(null);
  const contextRef = useRef(talkContext);
  contextRef.current = talkContext;
  const speak = useMemo(() => {
    if (!pack) return null;
    return (key: DistrictKey) => {
      const district = DISTRICTS.find((entry) => entry.key === key)!;
      const at = counts.get(key)!;
      const work = at.works[0];
      // 공사 중인 구역은 일꾼이, 지은 건물이 있으면 이따금 그 건물 사람이 말한다.
      const role = at.built.size > 0 && Math.random() < 0.5 ? pick([...at.built.keys()]) : undefined;
      const speaker =
        work && Math.random() < 0.6 ? { kind: 'worker', building: work.building } : { kind: pick(district.folk), role };
      const line = talkTo(pack, speaker, {
        season,
        water: name === 'port' || name === 'south',
        conds: conditions,
        ctx: contextRef.current,
      });
      setBubble({ district: key, ...line });
    };
  }, [pack, counts, season, name, conditions]);
  // 가만히 있어도 사람들이 이따금 말을 건다. 처음 말은 조금 뜸을 들인다.
  useEffect(() => {
    if (!speak) return;
    const timer = setInterval(() => {
      if (!document.hidden) speak(pick(DISTRICTS).key);
    }, TALK_EVERY);
    return () => clearInterval(timer);
  }, [speak]);
  useEffect(() => {
    if (!bubble) return;
    const timer = setTimeout(() => setBubble(null), TALK_FOR);
    return () => clearTimeout(timer);
  }, [bubble]);
  // 공사가 끝난 달에는 그 구역에서 다 지었다는 말을 한다. 같은 건물을 여러 곳에 지을 수 있어 자리마다 따로 센다.
  // 다른 도시로 옮겼거나 공사를 거둔 자리는 완공이 아니다.
  const before = useRef<{ cityKey: number | undefined; works: Map<string, string> }>({
    cityKey: undefined,
    works: new Map(),
  });
  useEffect(() => {
    const works = new Map<string, string>();
    for (const { id, zone, building: row } of land?.slots ?? []) {
      if (!row) continue;
      if (row.remainingTurns > 0) works.set(id, row.building);
      else if (pack && before.current.cityKey === land?.cityKey && before.current.works.get(id) === row.building) {
        const line = buildLine(pack, row.building, 'after');
        if (line) setBubble({ district: districtOf(row.building, zone), who: line.who, text: line.text });
      }
    }
    before.current = { cityKey: land?.cityKey, works };
  }, [land, pack]);

  const tops = tagTops(spots.tags);
  const openTops = tagTops(spots.tags, 20);
  const at = ([x, y]: readonly [number, number]) => ({ left: `${x}%`, top: `${y}%` });
  return (
    <div
      ref={sceneRef}
      className={styles.scene}
      role="group"
      aria-label={`${cityName} 성 화면${grade ? `: ${grade} 등급` : ''}${empty === undefined ? '' : `, 빈 터 ${empty}칸`}${upgrading ? ', 성 규모를 바꾸는 중' : ''}`}
      data-testid="city-scene"
      data-grade={grade ?? 'open'}
      data-picture={name}
      data-season={season}
      data-ready={url !== null && ready === url}
    >
      <div className={styles.picture}>
        {url ? (
          <img
            key={url}
            src={url}
            alt=""
            className={styles.paint}
            style={{ filter: moodFilter(conditions) }}
            onLoad={() => setReady(url)}
          />
        ) : null}
        <Motion season={season} conditions={conditions} picture={name} factionColor={factionColor} />
        {speak
          ? DISTRICTS.map((district) => (
              <button
                key={district.key}
                type="button"
                className={styles.folk}
                style={at(spots.folk[district.key])}
                aria-label={`${district.name} 사람의 말 듣기`}
                onClick={() => speak(district.key)}
              />
            ))
          : null}
        {DISTRICTS.map((district) => {
          const { built, works } = counts.get(district.key)!;
          const names = [...built].map(([key, n]) => `${land ? buildingName(land, key) : key}${n > 1 ? ` ${n}` : ''}`);
          return (
            <button
              key={district.key}
              type="button"
              className={styles.tag}
              style={{
                ['--x' as string]: `${spots.tags[district.key][0]}%`,
                ['--top' as string]: tops[district.key],
                ['--open-top' as string]: openTops[district.key],
              }}
              data-testid="city-district"
              data-district={district.key}
              aria-label={[
                `${district.name} 열기`,
                ...names,
                ...works.map((w) => `${land ? buildingName(land, w.building) : w.building} 공사 ${w.turns}달 남음`),
              ].join(', ')}
              onClick={() => onOpen?.(district.key)}
            >
              <span className={styles.tagName}>{district.name}</span>
              {names.length > 0 ? (
                <span className={styles.tagNote}>
                  {names.slice(0, 3).join(', ')}
                  {names.length > 3 ? ' 외' : ''}
                </span>
              ) : null}
              {works.length > 0 ? (
                <span className={`${styles.tagNote} ${styles.works}`}>
                  {works.length === 1
                    ? `${land ? buildingName(land, works[0]!.building) : ''} 공사 ${works[0]!.turns}달`
                    : `공사 ${works.length}곳`}
                </span>
              ) : null}
            </button>
          );
        })}
        {bubble ? (
          <button
            type="button"
            className={styles.bubble}
            style={at(spots.folk[bubble.district])}
            data-testid="city-bubble"
            role="status"
            onClick={() => setBubble(null)}
          >
            <b>{bubble.who}</b>
            {bubble.text}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** 진영 화면: 장수가 거점 밖에 나와 있을 때. 들판에 친 군막 그림이고 구역은 없다. */
export function CampScene({
  placeName,
  season = 'spring',
  factionColor = '#2a56b8',
}: {
  placeName: string;
  season?: Season | undefined;
  factionColor?: string | undefined;
}) {
  const url = paintingUrl('field', season);
  return (
    <div className={styles.scene} role="img" aria-label={`${placeName} 진영 화면`} data-testid="camp-scene" data-ready>
      <div className={styles.picture}>
        {url ? <img src={url} alt="" className={styles.paint} /> : null}
        <Motion season={season} conditions={NO_CONDS} picture="field" factionColor={factionColor} />
      </div>
      <p className={styles.placard}>
        <strong>{placeName}</strong>
        <span>진영</span>
      </p>
    </div>
  );
}
