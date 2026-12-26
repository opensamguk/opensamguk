// 그림 지도(D-124)의 그리는 층. 조작과 고르기는 OperationalWorldMap이 맡고 여기서는 보이는 것만 그린다.
import type { PublicGeography } from '@opensamguk/shared';
import { memo, useEffect, useMemo, useState } from 'react';
import { PAINTED, routePaths, siteSprite, TILE_UNITS, TILES_FROM, tintLands, type PlacedSite } from './paintedMapModel';
import { pigment } from '../ui/color';
import styles from './PaintedMap.module.css';

type View = { x: number; y: number; width: number; height: number };
type Canvas = PublicGeography['canvas'];

export function PaintedBase({ canvas, view, scale }: { canvas: Canvas; view: View; scale: number }) {
  const tiles: Array<[number, number]> = [];
  if (scale > TILES_FROM) {
    const last = { row: canvas.height / TILE_UNITS - 1, column: canvas.width / TILE_UNITS - 1 };
    const top = Math.max(0, Math.floor(view.y / TILE_UNITS));
    const left = Math.max(0, Math.floor(view.x / TILE_UNITS));
    for (let row = top; row <= Math.min(last.row, Math.floor((view.y + view.height) / TILE_UNITS)); row++)
      for (let column = left; column <= Math.min(last.column, Math.floor((view.x + view.width) / TILE_UNITS)); column++)
        tiles.push([row, column]);
  }
  return (
    <g aria-hidden="true" pointerEvents="none" data-testid="geographic-basemap">
      <image
        href={PAINTED.whole()}
        width={canvas.width}
        height={canvas.height}
        preserveAspectRatio="none"
        data-testid="geographic-relief"
      />
      {tiles.map(([row, column]) => (
        // 조각 사이에 실금이 보이지 않게 조금 겹쳐 놓는다.
        <image
          key={`${row}-${column}`}
          href={PAINTED.tile(row, column)}
          x={column * TILE_UNITS}
          y={row * TILE_UNITS}
          width={TILE_UNITS + 0.15}
          height={TILE_UNITS + 0.15}
          preserveAspectRatio="none"
        />
      ))}
    </g>
  );
}

let landsPromise: Promise<ImageData> | null = null;
function loadLands(): Promise<ImageData> {
  landsPromise ??= new Promise<ImageData>((resolve, reject) => {
    const image = new Image();
    // 그림은 이미지 저장소에 있다. CORS로 받아야 canvas에서 픽셀을 읽을 수 있다.
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) return reject(new Error('canvas'));
      context.drawImage(image, 0, 0);
      try {
        resolve(context.getImageData(0, 0, canvas.width, canvas.height));
      } catch (error) {
        reject(error);
      }
    };
    image.onerror = () => reject(new Error('image'));
    image.src = PAINTED.lands();
  }).catch((error) => {
    landsPromise = null;
    throw error;
  });
  return landsPromise;
}

/** 나라 땅을 세력색으로 옅게 칠한다. 땅 그림을 못 읽으면 칠하지 않는다(깃발과 이름으로 주인을 안다). */
export function NationLands({
  canvas,
  cities,
  nations,
}: {
  canvas: Canvas;
  cities: readonly { key: number; nationId: number | null }[];
  nations: readonly { id: number; color: string }[];
}) {
  const [href, setHref] = useState<string | null>(null);
  const key = `${cities.map((city) => `${city.key}:${city.nationId ?? 0}`).join()}|${nations.map((nation) => `${nation.id}:${nation.color}`).join()}`;
  useEffect(() => {
    if (typeof document === 'undefined') return;
    let live = true;
    let made: string | null = null;
    const [cityPart, nationPart] = key.split('|') as [string, string];
    const owner = new Map(cityPart.split(',').map((row) => row.split(':').map(Number) as [number, number]));
    const colors = new Map(
      nationPart
        .split(',')
        .filter(Boolean)
        .map((row) => {
          const at = row.indexOf(':');
          return [Number(row.slice(0, at)), pigment(row.slice(at + 1))] as const;
        }),
    );
    loadLands().then(
      ({ data, width, height }) => {
        if (!live) return;
        const target = document.createElement('canvas');
        target.width = width;
        target.height = height;
        const image = new ImageData(width, height);
        image.data.set(tintLands(data, width, height, owner, colors));
        target.getContext('2d')?.putImageData(image, 0, 0);
        // 칸 모서리가 계단으로 보이지 않게 두 배로 키우며 번지게 한다.
        const smooth = document.createElement('canvas');
        smooth.width = width * 2;
        smooth.height = height * 2;
        const brush = smooth.getContext('2d');
        if (brush) {
          brush.filter = 'blur(1.8px)';
          brush.drawImage(target, 0, 0, smooth.width, smooth.height);
        }
        smooth.toBlob((blob) => {
          if (!live || !blob) return;
          made = URL.createObjectURL(blob);
          setHref(made);
        }, 'image/webp');
      },
      () => live && setHref(null),
    );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [key]);
  if (!href) return null;
  return (
    <image
      href={href}
      width={canvas.width}
      height={canvas.height}
      preserveAspectRatio="none"
      aria-hidden="true"
      pointerEvents="none"
      data-testid="nation-lands"
    />
  );
}

/** 가도는 다져진 황톳길, 물길은 배가 다니는 옅은 점선이다. 굽이는 지도 자료의 실제 길을 따른다. */
export const PaintedRoads = memo(function PaintedRoads({ map, scale }: { map: PublicGeography; scale: number }) {
  const paths = useMemo(() => routePaths(map), [map]);
  const width = Math.min(1.5, Math.max(0.55, 2.1 / scale));
  const far = scale < 1.1;
  return (
    <g aria-hidden="true" pointerEvents="none" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path
        d={paths.water}
        className={styles.water}
        strokeWidth={width * 0.7}
        strokeDasharray={`${width * 0.2} ${width * 2.4}`}
        opacity={far ? 0.45 : 0.75}
      />
      <path d={paths.road} className={styles.roadEdge} strokeWidth={width * 1.7} opacity={far ? 0.35 : 0.5} />
      <path d={paths.road} className={styles.road} strokeWidth={width} opacity={far ? 0.75 : 0.95} />
    </g>
  );
});

const FLAG = { pole: 15, width: 13, height: 9 };

/** 성 그림 한 채와 주인 나라 깃발, 이름. 크기는 화면 px로 정하고 지도 단위로 바꿔 그린다. */
export function PaintedSite({
  site,
  level,
  region,
  placed,
  scale,
  color,
  capital,
  cut,
  ruined,
}: {
  site: PublicGeography['sites'][number];
  level: number | undefined;
  region: number | undefined;
  placed: PlacedSite;
  scale: number;
  color: string | null;
  capital: boolean;
  cut: boolean;
  ruined: boolean;
}) {
  const sprite = placed.size ? siteSprite(site, level, region) : null;
  const tint = color ? `rgb(${pigment(color).join()})` : null;
  const [width, height, anchorX, anchorY] = sprite?.box ?? [0, 0, 0, 0];
  const k = sprite ? placed.size / Math.max(width, height) : 0;
  const top = -anchorY * k;
  const flag = Math.min(1.7, Math.max(0.62, placed.size / 58)) * (capital ? 1.25 : 1);
  return (
    <g
      transform={`translate(${site.position.x} ${site.position.y}) scale(${1 / scale})`}
      data-testid={`site-icon-${site.kind.toLowerCase()}`}
    >
      {sprite ? (
        <>
          <ellipse className={styles.shade} cx={0} cy={placed.size * 0.03} rx={width * k * 0.47} ry={width * k * 0.2} />
          <image
            href={sprite.href}
            x={-anchorX * k}
            y={top}
            width={width * k}
            height={height * k}
            opacity={ruined ? 0.6 : 1}
          />
        </>
      ) : site.kind === 'FIELD' && !tint ? (
        <path d="M-3 -3L3 3M3 -3L-3 3" className={styles.field} />
      ) : (
        <circle r={tint ? 2.8 : 2.2} className={styles.dot} fill={tint ?? '#d9cba6'} />
      )}
      {tint && sprite ? (
        <g transform={`translate(${width * k * 0.16} ${top + height * k * 0.2}) scale(${flag})`}>
          <path d={`M0 0V${-FLAG.pole}`} className={styles.pole} />
          <path
            d={`M.4 ${-FLAG.pole}q3.4 -1.7 6.5 0t6.5 0v${FLAG.height}q-3.4 1.7 -6.5 0t-6.5 0z`}
            fill={tint}
            className={styles.cloth}
          />
        </g>
      ) : null}
      {cut ? <path d="M-9 -9L9 9" className={styles.cut} data-testid="marker-cut" /> : null}
    </g>
  );
}

/** 이름은 성과 점보다 나중에 한꺼번에 그려 가려지지 않게 한다. 읽기 이름은 거점 단추가 따로 가진다. */
export function PaintedNames({
  sites,
  scale,
}: {
  sites: readonly { site: PublicGeography['sites'][number]; placed: PlacedSite; capital: boolean }[];
  scale: number;
}) {
  return (
    <g aria-hidden="true" pointerEvents="none" data-testid="site-names">
      {sites.map(({ site, placed, capital }) =>
        placed.font ? (
          <text
            key={site.id}
            transform={`translate(${site.position.x} ${site.position.y}) scale(${1 / scale})`}
            y={placed.labelY}
            fontSize={placed.font}
            className={capital ? `${styles.name} ${styles.capital}` : styles.name}
          >
            {site.name}
          </text>
        ) : null,
      )}
    </g>
  );
}
