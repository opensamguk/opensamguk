import type { PublicGeography } from '@opensamguk/shared';
import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { MapCity } from '../game/types';
import { pigmentHex, readableTextColor } from '../ui/color';
import { FlagMaskDef, MapSiteMarker } from './MapSiteMarker';
import { RoadPixelLayer, WaterLaneLayer } from './RoadPixelLayer';
import { TerrainTileLayer, useTerrainGrid } from './TerrainTileLayer';
import { roadWalks, showTiles, waterLanes } from './terrainTiles';
import { ROAD_CELL, passNeighbours } from './roadPixels';
import { markerBox, markerGates, markerUnits, passAxis, type DrawnNation } from './siteMarkers';
import type { SiteGate } from './terrainTiles';
import { basemapForOperationalMap } from './operationalGeography';
import { mapTapTargets, tapCandidates, type MapView } from './mapTapTargets';
import type { MapGeneral } from './mapGeneralList';
import { buildMapModel, describeSite, mapLabel, SITE_KIND_LABELS } from './mapModel';
import { MapSiteChooser, MapTooltip, tooltipPlacement } from './MapParts';
import { NationLands, PaintedBase, PaintedNames, PaintedRoads, PaintedSite } from './PaintedMapLayers';
import { isPaintedMap, placeSites } from './paintedMapModel';
import { PinchTracker, type PinchPoint, type PinchStep } from '../ui/pinch';
import styles from './OperationalWorldMap.module.css';

type MapData = PublicGeography;
type DrawnCity = Pick<MapCity, 'key' | 'name' | 'kind' | 'x' | 'y' | 'nationId' | 'ruin' | 'events'> & {
  // 지역 이름 (world.map regionName, INT-26). 영토 재생처럼 지역을 받지 않는 지도는 없다.
  regionName?: string | null | undefined;
  supplied?: boolean;
  recorded?: boolean;
  level?: number;
  region?: number | undefined;
};
type View = MapView;
const labels = SITE_KIND_LABELS;
// 가장 깊이 확대한 보기 너비(지도 단위). 가장 큰 표식(경 13단위)도 화면 하나에 거의 차게 보인다.
export const MIN_VIEW_WIDTH = 8;
// 그림 지도(D-124)는 붓 자국이 뭉개지지 않는 데까지만 확대한다.
const PAINTED_MIN_VIEW_WIDTH = 110;
/** 처음 열 때 내 성 둘레를 보이는 배율. 이웃 나라 서너 곳이 한눈에 든다. */
const HOME_ZOOM = 2.6;
const clamp = (view: View, canvas: MapData['canvas']): View => ({
  ...view,
  x: Math.max(0, Math.min(canvas.width - view.width, view.x)),
  y: Math.max(0, Math.min(canvas.height - view.height, view.y)),
});

/** 지도 점 (cx, cy)를 화면의 같은 자리에 둔 채 factor배 확대한다. 너비는 [MIN_VIEW_WIDTH, maxWidth]로 묶는다. */
export function zoomAround(
  view: View,
  factor: number,
  cx: number,
  cy: number,
  maxWidth: number,
  ratio: number,
  minWidth = MIN_VIEW_WIDTH,
): View {
  const width = Math.min(maxWidth, Math.max(minWidth, view.width / factor));
  const scale = width / view.width;
  return { x: cx - (cx - view.x) * scale, y: cy - (cy - view.y) * scale, width, height: width * ratio };
}

/** 두 손가락이 짚은 땅이 손가락을 따라오게 보기를 옮기고 확대한다. 손가락 자리는 지도 상자 왼쪽 위에서 잰 px이다. */
export function pinchView(
  view: View,
  box: { width: number; height: number },
  { from, to }: PinchStep,
  maxWidth: number,
  ratio: number,
  minWidth = MIN_VIEW_WIDTH,
): View {
  const at = (of: View, point: PinchPoint) => {
    const perUnit = Math.min(box.width / of.width, box.height / of.height);
    return {
      x: of.x + of.width / 2 + (point.x - box.width / 2) / perUnit,
      y: of.y + of.height / 2 + (point.y - box.height / 2) / perUnit,
    };
  };
  const held = at(view, from);
  const next = zoomAround(view, to.distance / from.distance, held.x, held.y, maxWidth, ratio, minWidth);
  const now = at(next, to);
  return { ...next, x: next.x + held.x - now.x, y: next.y + held.y - now.y };
}

// 휴대폰과 태블릿은 가로로 들면 폭이 767px을 넘는다. 폭이 좁거나 손가락으로 누르는 기기면 누르는 자리를 넓힌다.
const touchLayout = () => window.innerWidth <= 767 || window.matchMedia?.('(pointer: coarse)').matches === true;
// 한 번에 이보다 많은 거점이 겹치면 목록 대신 그 자리를 확대한다.
const MAX_CHOICES = 6;

// 휠 한 번(100px)에 약 1.35배. 터치패드의 작은 이동도 같은 비율로 부드럽게 따라간다.
export function wheelFactor(deltaY: number, deltaMode: number): number {
  const pixels = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.min(2, Math.max(0.5, Math.exp(-pixels * 0.003)));
}

export function operationalOverview(map: MapData): View {
  if (map.id !== 'san10') return { x: 0, y: 0, width: map.canvas.width, height: map.canvas.height };
  const xs = map.sites.map((site) => site.position.x),
    ys = map.sites.map((site) => site.position.y);
  const x = Math.max(0, Math.min(...xs) - 55),
    y = Math.max(0, Math.min(...ys) - 55);
  return {
    x,
    y,
    width: Math.min(map.canvas.width, Math.max(...xs) + 55) - x,
    height: Math.min(map.canvas.height, Math.max(...ys) + 55) - y,
  };
}

/** 남쪽 성이 북쪽 성 앞에 서도록 위에서 아래로 그린다. */
const byDepth = <T extends { position: { y: number } }>(sites: readonly T[]) =>
  [...sites].sort((a, b) => a.position.y - b.position.y);

export function matchesOperationalGeography(map: MapData, cities: readonly DrawnCity[]) {
  const basemap = basemapForOperationalMap(map);
  if (
    map.version !== 3 ||
    !basemap ||
    map.basemap.projection !== (isPaintedMap(map) ? 'hsg11-hex' : 'WGS84 plate carree') ||
    JSON.stringify(map.basemap.bounds) !== JSON.stringify(basemap.bounds)
  )
    return false;
  const anchors = map.sites.filter((site) => site.anchorKey !== undefined);
  if (
    anchors.length !== cities.length ||
    new Set(map.sites.map((site) => site.id)).size !== map.sites.length ||
    new Set(anchors.map((site) => site.anchorKey)).size !== anchors.length ||
    new Set(cities.map((city) => city.key)).size !== cities.length
  )
    return false;
  return anchors.every((site) => {
    const city = cities.find((row) => row.key === site.anchorKey);
    return (
      city &&
      city.kind === site.kind &&
      city.name === site.name &&
      city.x === site.position.x &&
      city.y === site.position.y
    );
  });
}

// 거점 고르기 묶음은 지도 모형(mapModel)에 있다. 기존 호출부를 위해 여기서도 내보낸다.
export { chooserGroups, chooserTag, type ChooserTag } from './mapModel';

export function OperationalWorldMap({
  cities,
  nations,
  map,
  myCityKey,
  myNationId,
  selectedKey,
  onSelect,
  fill = false,
  focusKey = null,
  focusSeq = 0,
  focusZoom = 3,
  generals,
}: {
  cities: readonly DrawnCity[];
  nations: readonly DrawnNation[];
  map: MapData;
  /** 거점별 장수 (world.map generals, INT-26). 주면 풍선에 얼굴·이름을 쓰고 읽기 이름에 장수 수를 더한다. */
  generals?: readonly MapGeneral[] | undefined;
  myCityKey: number | null;
  /** 내 국가. 주면 지도 거점 고르기를 본국·타국·공백지로 묶는다(재야는 null). 안 주면 묶지 않는다. */
  myNationId?: number | null | undefined;
  selectedKey: number | null;
  onSelect?: (key: number) => void;
  /** 부모 상자를 가득 채운다(로그인 배경). 남는 가장자리는 바다색이다. */
  fill?: boolean;
  /** 처음 열 때 이 거점을 가운데 두고 focusZoom배로 확대한다 (인자 입력 화면, INT-25). */
  focusKey?: number | null;
  /** 연 뒤에 이 값이 바뀌면 focusKey 거점으로 부드럽게 옮긴다. */
  focusSeq?: number | undefined;
  focusZoom?: number;
}) {
  const basemap = basemapForOperationalMap(map);
  const painted = isPaintedMap(map);
  const minWidth = painted ? PAINTED_MIN_VIEW_WIDTH : MIN_VIEW_WIDTH;
  const canvas = map.canvas;
  const whole = operationalOverview(map);
  const ratio = whole.height / whole.width;
  const clampView = (value: View) => clamp(value, canvas);
  const [view, setView] = useState(() => {
    const site = focusKey === null ? undefined : map.sites.find((entry) => entry.anchorKey === focusKey);
    if (!site) return whole;
    const zoomed = zoomAround(whole, focusZoom, site.position.x, site.position.y, whole.width, ratio, minWidth);
    return clamp({ ...zoomed, x: site.position.x - zoomed.width / 2, y: site.position.y - zoomed.height / 2 }, canvas);
  });
  // anchor: 표식 위에서 시작한 데스크톱 누르기. 4px 넘게 움직여야 끌기로 보고 그때 포인터를 잡는다(그 전엔 클릭 선택).
  const drag = useRef<{
    pointerId: number;
    x: number;
    y: number;
    view: View;
    mobile: boolean;
    moved: boolean;
    anchor: boolean;
  } | null>(null);
  const pinch = useRef(new PinchTracker());
  const suppressClick = useRef(false);
  const completedTap = useRef<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [layout, setLayout] = useState({ mobile: false, width: 0, height: 0 });
  const [choices, setChoices] = useState<number[]>([]);
  // 마우스로 표식 위에 올렸을 때만 보이는 툴팁. 내용은 aria-label·선택 정보와 같다(호버 전용 정보 없음).
  // 장수 얼굴·이름은 읽기 이름에 장수 수로, 고른 도시 카드의 주둔 장수 표로 같은 내용을 본다.
  const [hover, setHover] = useState<{ siteId: string; x: number; y: number } | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const firstChoice = useRef<HTMLButtonElement>(null);
  const choiceOrigin = useRef<SVGElement | null>(null);
  const validGeography = matchesOperationalGeography(map, cities);
  const grid = useTerrainGrid(basemap?.pixels, basemap?.palette);
  const lanes = useMemo(() => (grid ? waterLanes(map, grid) : []), [grid, map]);
  const laneIds = useMemo(() => new Set(lanes.map((lane) => lane.id)), [lanes]);
  // 길은 표식에 실제로 있는 문으로만 드나든다(D-052). 문 칸은 문이 난 변까지의 반지름만큼 떨어진다.
  // 문은 도시 규모로만 정해지므로 규모가 바뀔 때만 다시 계산한다. 지도 전체 길 계산이 여기에 걸려 있다.
  const levelKey = cities.map((city) => `${city.key}:${city.level}`).join(',');
  // 관문이 바라보는 방향. 지도 자료가 바뀔 때만 센다. 그림 지도는 관문 그림에 방향이 없어 세지 않는다.
  const axes = useMemo(
    () =>
      new Map(
        painted
          ? []
          : map.sites
              .filter((site) => site.kind === 'PASS')
              .map((site) => [site.id, passAxis(site.position, passNeighbours(site.id, map))] as const),
      ),
    [painted, map],
  );
  const gateCells = useMemo(() => {
    if (painted) return () => 0;
    const levels = new Map(
      levelKey ? levelKey.split(',').map((entry) => entry.split(':').map(Number) as [number, number]) : [],
    );
    const gates = new Map<string, SiteGate>(
      map.sites.map((site) => {
        const level = site.kind === 'CITY' && site.anchorKey !== undefined ? levels.get(site.anchorKey) : undefined;
        const axis = axes.get(site.id);
        const box = markerBox(site.kind, level, axis);
        const allowed = markerGates(site.kind, level, axis);
        // 관은 길 방향 변(짧은 쪽)에 문이 있다. 나머지는 정사각형이라 어느 변이든 같다.
        const toGate = allowed && allowed.every((gate) => gate === 'N' || gate === 'S') ? box.height : box.width;
        const half = { x: Math.ceil(box.width / 2 / ROAD_CELL), y: Math.ceil(box.height / 2 / ROAD_CELL) };
        return [site.id, { cells: Math.ceil(toGate / 2 / ROAD_CELL), allowed, half }];
      }),
    );
    return (siteId: string) => gates.get(siteId) ?? 0;
  }, [levelKey, map, painted, axes]);
  // 땅길은 확대 전후 모두 같은 가로세로 칸 길로 그린다(D-055). 지형 칸을 읽으면 산을 돌고 물을 짧게 건넌다.
  // 지형은 물길(laneIds)과 같은 때 한 번 읽히므로 길 계산이 더 늘지 않는다.
  // 그림 지도는 길의 굽이가 자료에 있어 칸 길을 계산하지 않는다.
  const walks = useMemo(
    () => (painted ? new Map<string, never[]>() : roadWalks(map, laneIds, gateCells, ROAD_CELL, grid)),
    [painted, map, laneIds, gateCells, grid],
  );
  const canSelect = Boolean(onSelect);
  useEffect(() => {
    const element = svg.current;
    if (!validGeography || !element) return;
    const read = () => {
      const box = element.getBoundingClientRect();
      const next = { mobile: touchLayout(), width: box.width, height: box.height };
      setLayout((old) =>
        old.mobile === next.mobile && old.width === next.width && old.height === next.height ? old : next,
      );
    };
    read();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    observer?.observe(element);
    window.addEventListener('resize', read);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', read);
    };
  }, [validGeography]);
  // 휠 확대는 페이지 스크롤을 막아야 해서 passive가 아닌 수신기로 단다. 커서 아래 지점이 그 자리에 남는다.
  const maxWidth = whole.width;
  useEffect(() => {
    const element = svg.current;
    if (!validGeography || !element) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.deltaY) return;
      // 끌기는 시작할 때의 보기를 기준으로 옮긴다. 그 사이 확대하면 다음 이동이 되돌리므로 끌기 중엔 막는다.
      if (drag.current) {
        event.preventDefault();
        return;
      }
      const matrix = element.getScreenCTM?.();
      if (!matrix) return;
      event.preventDefault();
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
      const factor = wheelFactor(event.deltaY, event.deltaMode);
      setView((old) => clamp(zoomAround(old, factor, point.x, point.y, maxWidth, ratio, minWidth), canvas));
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [validGeography, maxWidth, minWidth, ratio, canvas]);
  useEffect(() => {
    setChoices((old) => (old.length ? [] : old));
  }, [view.x, view.y, view.width, view.height, layout.mobile, map.id, selectedKey, canSelect]);
  useEffect(() => {
    if (choices.length) firstChoice.current?.focus();
  }, [choices]);
  useEffect(() => {
    const active = drag.current;
    drag.current = null;
    pinch.current.clear();
    completedTap.current = null;
    if (active && svg.current?.hasPointerCapture?.(active.pointerId))
      svg.current.releasePointerCapture(active.pointerId);
  }, [layout.mobile]);
  const uid = useId().replaceAll(':', '');
  const arrowId = `operational-arrow-${uid}`;
  const flagMaskId = `operational-flag-${uid}`;
  // 그림 지도는 내 성 둘레부터 보인다. 내 위치는 늦게 알 수 있어, 아직 손대지 않았을 때 한 번만 옮긴다.
  const opened = useRef(false);
  const home = painted && focusKey === null ? map.sites.find((entry) => entry.anchorKey === myCityKey) : undefined;
  const homeX = home?.position.x;
  const homeY = home?.position.y;
  useEffect(() => {
    if (opened.current || homeX === undefined || homeY === undefined) return;
    opened.current = true;
    setView((old) =>
      old.width === maxWidth
        ? clampView({
            x: homeX - maxWidth / HOME_ZOOM / 2,
            y: homeY - (maxWidth * ratio) / HOME_ZOOM / 2,
            width: maxWidth / HOME_ZOOM,
            height: (maxWidth * ratio) / HOME_ZOOM,
          })
        : old,
    );
  }, [homeX, homeY]);
  // 연 뒤의 옮기기: 지금 배율에서 그 거점까지 300ms 동안 간다. 움직임을 줄인 설정이면 바로 옮긴다.
  const flown = useRef(focusSeq);
  useEffect(() => {
    if (flown.current === focusSeq) return;
    flown.current = focusSeq;
    const site = map.sites.find((entry) => entry.anchorKey === focusKey);
    if (!site) return;
    opened.current = true;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    const started = performance.now();
    let from: View | null = null;
    let frame = 0;
    const step = (now: number) => {
      const t = still ? 1 : Math.min(1, (now - started) / 300);
      const ease = 1 - (1 - t) ** 3;
      setView((old) => {
        from ??= old;
        const width = Math.min(from.width, maxWidth / HOME_ZOOM);
        const w = from.width + (width - from.width) * ease;
        const cx = from.x + from.width / 2 + (site.position.x - from.x - from.width / 2) * ease;
        const cy = from.y + from.height / 2 + (site.position.y - from.y - from.height / 2) * ease;
        return clampView({ x: cx - w / 2, y: cy - (w * ratio) / 2, width: w, height: w * ratio });
      });
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [focusSeq]);
  const selectedCity = cities.find((city) => city.key === selectedKey);
  const selectedX = selectedCity?.x;
  const selectedY = selectedCity?.y;
  useEffect(() => {
    if (selectedX === undefined || selectedY === undefined) return;
    setView((old) =>
      selectedX < old.x || selectedX > old.x + old.width || selectedY < old.y || selectedY > old.y + old.height
        ? clampView({ ...old, x: selectedX - old.width / 2, y: selectedY - old.height / 2 })
        : old,
    );
  }, [selectedX, selectedY]);
  const model = useMemo(() => buildMapModel({ map, cities, nations, generals }), [map, cities, nations, generals]);
  const paintedScale =
    layout.width > 0 && layout.height > 0 ? Math.min(layout.width / view.width, layout.height / view.height) : 0.7;
  const placed = useMemo(
    () =>
      painted
        ? placeSites(
            model.drawnSites.map((site) => {
              const shown = describeSite(model, site, { myCityKey, selectedKey });
              const city = shown.city as DrawnCity | undefined;
              return {
                site,
                level: city?.level,
                region: city?.region,
                plate: site.name,
                pinned: shown.mine || shown.selected,
                capital: shown.capital,
              };
            }),
            paintedScale,
          )
        : null,
    [painted, model, paintedScale, myCityKey, selectedKey],
  );
  if (!validGeography || !basemap) return <p role="alert">지도 판이 서로 다릅니다. 화면을 새로 불러와 주세요.</p>;
  const { cityByKey, siteById, drawnSites, anchors } = model;
  // 화면 px / 지도 단위. 크기를 아직 못 읽었으면 0이고 표식은 네모로 줄인다.
  const pixelsPerUnit =
    layout.width > 0 && layout.height > 0 ? Math.min(layout.width / view.width, layout.height / view.height) : 0;
  // 지도 요소의 화면 비율이 보기와 다르면 viewBox 바깥도 가운데 맞춤으로 보인다. 타일은 실제로 보이는 범위에 깐다.
  const shown = pixelsPerUnit
    ? {
        x: view.x - (layout.width / pixelsPerUnit - view.width) / 2,
        y: view.y - (layout.height / pixelsPerUnit - view.height) / 2,
        width: layout.width / pixelsPerUnit,
        height: layout.height / pixelsPerUnit,
      }
    : view;
  // 가득 채운 지도는 보기 양옆도 보이므로 실제로 보이는 범위로 누르는 자리를 만든다.
  const tapTargets = layout.mobile && onSelect ? mapTapTargets(cities, shown, layout) : [];
  const targetByKey = new Map(tapTargets.map((target) => [target.key, target]));
  // 화면 밖 거점은 Tab으로 건너뛴다. 방향키와 확대 단추로 지도를 옮기면 그때 보이는 거점이 순서에 든다.
  const onScreen = ({ x, y }: { x: number; y: number }) =>
    x >= shown.x && x <= shown.x + shown.width && y >= shown.y && y <= shown.y + shown.height;
  // 이름표 글자는 7단위다. 화면에서 14px보다 커지지 않게 줄인다.
  const labelScale = pixelsPerUnit > 2 ? 2 / pixelsPerUnit : 1;
  const closeChoices = (restoreFocus: boolean) => {
    setChoices([]);
    if (restoreFocus) {
      const origin = choiceOrigin.current;
      if (origin?.isConnected && svg.current?.contains(origin)) origin.focus();
      else svg.current?.focus();
    }
  };
  const zoom = (factor: number) =>
    setView((old) =>
      clampView(zoomAround(old, factor, old.x + old.width / 2, old.y + old.height / 2, whole.width, ratio, minWidth)),
    );
  const choose = (key: number, focus = false) => {
    const city = cityByKey.get(key);
    if (!city || !onSelect) return;
    onSelect(key);
    if (focus)
      setView((old) => {
        const width = Math.min(old.width, 500);
        return clampView({ x: city.x - width / 2, y: city.y - (width * ratio) / 2, width, height: width * ratio });
      });
  };
  const selectAt = (element: SVGSVGElement, clientX: number, clientY: number) => {
    const matrix = element.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    const keys = tapCandidates(tapTargets, point);
    if (keys.length === 1) {
      choose(keys[0]!);
      closeChoices(false);
    } else if (keys.length > MAX_CHOICES && view.width > minWidth) {
      closeChoices(false);
      setView((old) => clampView(zoomAround(old, 2, point.x, point.y, whole.width, ratio, minWidth)));
    } else if (keys.length > 1) {
      choiceOrigin.current = element.querySelector<SVGElement>(`[data-anchor-key="${keys[0]}"]`);
      setChoices(keys);
    }
  };
  const pinchMove = (event: PointerEvent<SVGSVGElement>) => {
    const step = pinch.current.move(event.pointerId, event.clientX, event.clientY);
    if (!step) return pinch.current.active;
    const box = event.currentTarget.getBoundingClientRect();
    if (!box.width || !box.height) return true;
    const local = (point: PinchPoint) => ({ ...point, x: point.x - box.left, y: point.y - box.top });
    const shift = { from: local(step.from), to: local(step.to) };
    setView((old) => clampView(pinchView(old, box, shift, whole.width, ratio, minWidth)));
    return true;
  };
  // 한 손가락을 떼면 남은 손가락으로 끌기를 이어 간다. 이미 움직인 것으로 보아 떼도 거점을 고르지 않는다.
  const pinchEnd = (event: PointerEvent<SVGSVGElement>) => {
    const rest = pinch.current.up(event.pointerId);
    if (!rest) return false;
    suppressClick.current = true;
    drag.current = {
      pointerId: rest.id,
      x: rest.x,
      y: rest.y,
      view,
      mobile: layout.mobile,
      moved: true,
      anchor: false,
    };
    return true;
  };
  const move = (event: PointerEvent<SVGSVGElement>) => {
    if (pinchMove(event)) return;
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (
      (active.mobile || active.anchor) &&
      !active.moved &&
      Math.hypot(event.clientX - active.x, event.clientY - active.y) < 4
    )
      return;
    if (active.anchor && !active.moved) event.currentTarget.setPointerCapture(event.pointerId);
    active.moved = true;
    const box = event.currentTarget.getBoundingClientRect();
    if (!box.width || !box.height) return;
    // 화면 비율이 보기와 달라도(가득 채우기) 손가락 아래 지점이 따라오도록 실제 px/단위로 옮긴다.
    const perUnit = Math.min(box.width / active.view.width, box.height / active.view.height);
    setView(
      clampView({
        ...active.view,
        x: active.view.x - (event.clientX - active.x) / perUnit,
        y: active.view.y - (event.clientY - active.y) / perUnit,
      }),
    );
  };
  return (
    <div
      ref={frame}
      className={fill ? `${styles.frame} ${styles.fill}` : styles.frame}
      data-testid="operational-world-map"
      onPointerDownCapture={() => {
        completedTap.current = null;
        suppressClick.current = false;
      }}
      onClickCapture={(event) => {
        if (suppressClick.current) {
          suppressClick.current = false;
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (
          layout.mobile &&
          completedTap.current !== null &&
          (event.nativeEvent as globalThis.PointerEvent).pointerId === completedTap.current
        ) {
          completedTap.current = null;
          event.preventDefault();
          event.stopPropagation();
          firstChoice.current?.focus();
        }
      }}
    >
      <div className={styles.controls}>
        <div className={styles.zoom} role="group" aria-label="지도 배율">
          <button type="button" aria-label="지도 확대" disabled={view.width <= minWidth} onClick={() => zoom(1.5)}>
            확대
          </button>
          <button
            type="button"
            aria-label="지도 축소"
            disabled={view.width >= whole.width}
            onClick={() => zoom(1 / 1.5)}
          >
            축소
          </button>
          <button type="button" aria-label="지도 전체" onClick={() => setView(whole)}>
            전체
          </button>
          <output aria-label="현재 지도 배율">{(whole.width / view.width).toFixed(1)}배</output>
        </div>
        {onSelect && (
          <MapSiteChooser
            model={model}
            selectedKey={selectedKey}
            myNationId={myNationId}
            onChoose={(key) => choose(key, map.id !== 'san10')}
          />
        )}
      </div>
      <svg
        ref={svg}
        viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
        className={[styles.map, fill && styles.mapFill, painted && styles.painted].filter(Boolean).join(' ')}
        style={fill ? undefined : { aspectRatio: `${whole.width}/${whole.height}` }}
        role="group"
        aria-label={mapLabel(model)}
        data-testid="world-map"
        tabIndex={0}
        onKeyDown={(event) => {
          const direction = (
            { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>
          )[event.key];
          if (direction) {
            event.preventDefault();
            setView((old) =>
              clampView({
                ...old,
                x: old.x + (direction[0]! * old.width) / 5,
                y: old.y + (direction[1]! * old.height) / 5,
              }),
            );
          } else if (event.key === '+' || event.key === '=') {
            event.preventDefault();
            zoom(1.5);
          } else if (event.key === '-') {
            event.preventDefault();
            zoom(1 / 1.5);
          }
        }}
        onPointerDown={(event) => {
          if (event.pointerType === 'touch' && pinch.current.down(event.pointerId, event.clientX, event.clientY)) {
            // 둘째 손가락이 닿으면 끌기와 누르기를 멈추고 벌리기로 바꾼다.
            drag.current = null;
            setHover(null);
            event.currentTarget.setPointerCapture(event.pointerId);
            return;
          }
          if (event.button !== 0 || event.isPrimary === false || drag.current) return;
          // 크게 확대하면 표식이 화면을 덮는다. 표식 위에서도 끌 수 있게 하되 움직이기 전까지는 클릭으로 둔다.
          const anchor =
            !layout.mobile && event.target instanceof Element && event.target.closest('[data-anchor-key]') !== null;
          setHover(null);
          drag.current = {
            pointerId: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            view,
            mobile: layout.mobile,
            moved: false,
            anchor,
          };
          if (!anchor) event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={move}
        onPointerUp={(event) => {
          if (pinchEnd(event)) return;
          const active = drag.current;
          if (!active || active.pointerId !== event.pointerId) return;
          drag.current = null;
          // 표식 위에서 끌고 놓으면 뒤따르는 클릭이 선택으로 번지지 않게 한 번 막는다.
          if (active.anchor && active.moved) suppressClick.current = true;
          if (active.mobile) {
            completedTap.current = event.pointerId;
            if (!active.moved) selectAt(event.currentTarget, event.clientX, event.clientY);
          }
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerLeave={(event) => {
          // 표식 위 누르기는 움직이기 전엔 포인터를 잡지 않는다. 그 사이 지도 밖에서 놓으면 pointerup이 오지 않으니 여기서 푼다.
          const active = drag.current;
          if (active?.pointerId === event.pointerId && active.anchor && !active.moved) drag.current = null;
        }}
        onPointerCancel={(event) => {
          // 취소된 손가락만 뺀다. 세지 않던 셋째 손가락이면 벌리던 두 손가락은 그대로 이어진다.
          if (pinchEnd(event)) return;
          if (drag.current?.pointerId !== event.pointerId) return;
          drag.current = null;
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onLostPointerCapture={(event) => {
          // 손가락은 처음 닿은 표식이 저절로 잡는다. 지도가 넘겨받을 때 그 표식이 보내는 알림은 끝난 것이 아니다.
          if (event.target !== event.currentTarget) return;
          if (drag.current?.pointerId !== event.pointerId) return;
          drag.current = null;
        }}
      >
        <defs>
          <marker
            id={arrowId}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="5"
            markerHeight="5"
            orient="auto-start-reverse"
          >
            <path d="M0 0L10 5L0 10" fill="context-stroke" />
          </marker>
          <FlagMaskDef id={flagMaskId} />
        </defs>
        <rect width={canvas.width} height={canvas.height} fill={painted ? '#1d3f5e' : '#2b4a6b'} />
        {painted ? (
          <>
            <PaintedBase canvas={canvas} view={shown} scale={paintedScale} />
            <NationLands
              canvas={canvas}
              cities={cities.filter((city) => city.recorded !== false && city.nationId !== null)}
              nations={nations}
            />
            <PaintedRoads map={map} scale={paintedScale} />
          </>
        ) : (
          <g aria-hidden="true" pointerEvents="none" data-testid="geographic-basemap">
            <image
              href={basemap.pixels}
              width={canvas.width}
              height={canvas.height}
              preserveAspectRatio="none"
              style={{ imageRendering: 'pixelated' }}
              data-testid="geographic-relief"
            />
          </g>
        )}
        {grid && showTiles(pixelsPerUnit) && (
          <TerrainTileLayer grid={grid} walks={walks} view={shown} idPrefix={`operational-terrain-${uid}`} />
        )}
        {painted ? null : (
          <>
            <RoadPixelLayer
              map={map}
              skip={laneIds}
              walks={walks}
              modes={grid && showTiles(pixelsPerUnit) ? ['FORD', 'RIVER'] : undefined}
            />
            <WaterLaneLayer lanes={lanes} />
          </>
        )}
        <g aria-hidden="true" pointerEvents="none">
          {map.routes
            .filter((route) => route.enabled && !(painted && route.direction === 'BOTH'))
            .map((route) => {
              const ids = [
                route.from,
                ...(route.mode === 'RIVER' && route.portIds ? [route.portIds[0]] : []),
                ...(route.via ?? []),
                ...(route.mode === 'RIVER' && route.portIds ? [route.portIds[1]] : []),
                route.to,
              ];
              // 칸 길이 있는 경로는 일방통행 선·화살표도 그 길 칸 가운데를 따른다(D-055).
              const walk = walks.get(route.id);
              const points = walk
                ? walk.map((cell) => ({ x: (cell.x + 0.5) * ROAD_CELL, y: (cell.y + 0.5) * ROAD_CELL }))
                : ids.map((id) => siteById.get(id)?.position);
              if (points.some((point) => point === undefined)) return null;
              return (
                <polyline
                  key={route.id}
                  data-route-mode={route.mode}
                  className={`${styles.route} ${route.direction === 'FORWARD' ? styles.oneWay : ''}`}
                  points={points.map((point) => `${point!.x},${point!.y}`).join(' ')}
                  markerEnd={route.direction === 'FORWARD' ? `url(#${arrowId})` : undefined}
                />
              );
            })}
        </g>
        {(painted ? byDepth(drawnSites) : drawnSites).map((site) => {
          const { city, nation, mine, selected, capital, plate, label } = describeSite(model, site, {
            myCityKey,
            selectedKey,
          });
          const action = city && onSelect ? () => choose(city.key) : undefined;
          const target = city ? targetByKey.get(city.key) : undefined;
          const level = site.kind === 'CITY' ? city?.level : undefined;
          const axis = axes.get(site.id);
          const spot = placed?.get(site.id);
          // 고름 고리의 반지름. 그림 지도는 화면 크기로 정한 성 그림에 맞춘다.
          const radius = spot ? Math.max(8, spot.size * 0.42) / paintedScale : markerUnits(site.kind, level) / 2;
          const ring = spot ? 1 / paintedScale : 1;
          // 이름표는 그림 아래 변 바로 밑에 단다. 가로 성벽 관은 그림이 낮아 더 붙는다.
          const below = spot ? 0 : markerBox(site.kind, level, axis).height / 2;
          return (
            <g
              key={site.id}
              role={action ? 'button' : 'img'}
              tabIndex={action ? ((layout.mobile ? target : onScreen(site.position)) ? 0 : -1) : undefined}
              aria-label={label}
              aria-pressed={action ? selected : undefined}
              data-anchor-key={city?.key}
              data-site-kind={site.kind}
              data-city-key={city?.key}
              data-nation-id={city?.nationId ?? ''}
              data-ruin={city?.ruin?.percent}
              data-mine={mine || undefined}
              data-selected={selected || undefined}
              className={action ? styles.anchor : styles.display}
              onPointerMove={(event) => {
                if (event.pointerType !== 'mouse' || drag.current) return;
                const box = frame.current?.getBoundingClientRect();
                if (box) setHover({ siteId: site.id, x: event.clientX - box.left, y: event.clientY - box.top });
              }}
              onPointerLeave={() => setHover((old) => (old?.siteId === site.id ? null : old))}
              onClick={
                action
                  ? (event) => {
                      if (!layout.mobile || event.detail === 0) action();
                    }
                  : undefined
              }
              onKeyDown={
                action
                  ? (event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        event.stopPropagation();
                        action();
                      }
                    }
                  : undefined
              }
            >
              {target ? (
                <rect
                  data-testid="map-tap-target"
                  data-tap-key={target.key}
                  x={target.x}
                  y={target.y}
                  width={target.width}
                  height={target.height}
                  fill="transparent"
                  pointerEvents="all"
                />
              ) : null}
              {city?.recorded === false && (
                <circle className={styles.unrecorded} cx={site.position.x} cy={site.position.y} r={radius + 2 * ring} />
              )}
              {action && (
                <circle
                  className={styles.focusRing}
                  cx={site.position.x}
                  cy={site.position.y}
                  r={radius + 3 * ring}
                  strokeWidth={2 * ring}
                />
              )}
              {mine && (
                <circle
                  cx={site.position.x}
                  cy={site.position.y}
                  r={radius + 6 * ring}
                  className={styles.mine}
                  strokeWidth={3 * ring}
                />
              )}
              {selected && (
                <circle
                  cx={site.position.x}
                  cy={site.position.y}
                  r={radius + 4 * ring}
                  className={styles.selected}
                  strokeWidth={2 * ring}
                />
              )}
              {city?.events?.[0] ? (
                <circle
                  cx={site.position.x}
                  cy={site.position.y}
                  r={radius + 2 * ring}
                  fill="none"
                  stroke={city.events[0].favorable ? 'var(--color-info)' : 'var(--color-danger)'}
                  strokeWidth={2 * ring}
                  data-city-event={city.events[0].kind}
                />
              ) : null}
              {spot ? (
                <PaintedSite
                  site={site}
                  level={level}
                  region={(city as DrawnCity | undefined)?.region}
                  placed={spot}
                  scale={paintedScale}
                  color={city && city.recorded !== false && nation ? pigmentHex(nation.color) : null}
                  capital={capital}
                  cut={city?.supplied === false && city.nationId !== null}
                  ruined={city?.ruin != null}
                />
              ) : (
                <>
                  <g data-testid={`site-icon-${site.kind.toLowerCase()}`}>
                    <MapSiteMarker
                      x={site.position.x}
                      y={site.position.y}
                      kind={site.kind}
                      level={level}
                      ruined={city?.ruin != null}
                      axis={axis}
                      color={city && city.recorded !== false && nation ? pigmentHex(nation.color) : null}
                      pixelsPerUnit={pixelsPerUnit}
                      flagMaskId={flagMaskId}
                      cut={city?.supplied === false && city.nationId !== null}
                    />
                  </g>
                  <g transform={`translate(${site.position.x} ${site.position.y + below + 2}) scale(${labelScale})`}>
                    <rect
                      x={-(Array.from(plate).length * 6 + 5) / 2}
                      y={0}
                      width={Array.from(plate).length * 6 + 5}
                      height="11"
                      rx="1"
                      fill={nation ? pigmentHex(nation.color) : '#eee8d7'}
                    />
                    <text
                      x={0}
                      y={8}
                      className={styles.label}
                      fill={nation ? readableTextColor(pigmentHex(nation.color)) : '#282d29'}
                    >
                      {plate}
                    </text>
                  </g>
                </>
              )}
            </g>
          );
        })}
        {placed ? (
          <PaintedNames
            sites={drawnSites.flatMap((site) => {
              const spot = placed.get(site.id);
              if (!spot) return [];
              return [{ site, placed: spot, capital: describeSite(model, site, { myCityKey, selectedKey }).capital }];
            })}
            scale={paintedScale}
          />
        ) : null}
      </svg>
      {hover
        ? (() => {
            const site = siteById.get(hover.siteId);
            if (!site) return null;
            return (
              <MapTooltip
                view={describeSite(model, site, { myCityKey, selectedKey })}
                model={model}
                style={tooltipPlacement(hover, { width: layout.width, height: frame.current?.clientHeight ?? 0 })}
              />
            );
          })()
        : null}
      {onSelect && layout.mobile && choices.length > 1 ? (
        <div
          className={styles.choices}
          role="group"
          aria-label="겹친 거점 선택"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              closeChoices(true);
            }
          }}
        >
          <p>거점이 겹쳐 있습니다. 어느 곳을 보시겠습니까?</p>
          <div>
            {choices.map((key, index) => {
              const site = anchors.find((entry) => entry.anchorKey === key);
              return site ? (
                <button
                  key={key}
                  ref={index === 0 ? firstChoice : undefined}
                  type="button"
                  onClick={() => {
                    choose(key);
                    closeChoices(false);
                    svg.current?.querySelector<SVGElement>(`[data-anchor-key="${key}"]`)?.focus();
                  }}
                >
                  {site.name} ({labels[site.kind]})
                </button>
              ) : null;
            })}
            <button type="button" onClick={() => closeChoices(true)}>
              선택 취소
            </button>
          </div>
        </div>
      ) : null}
      <p className={styles.help}>
        {layout.mobile
          ? '한 손가락으로 끌고 두 손가락으로 벌려 확대합니다.'
          : '끌거나 방향키로 움직이고 휠로 확대합니다.'}{' '}
        확대하면 도시와 관문을 고를 수 있습니다. 항구는 도시 시설이고 전장은 지명만 나옵니다.
      </p>
    </div>
  );
}
