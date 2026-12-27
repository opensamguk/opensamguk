import { z } from 'zod';

// Public, fixed geography only. No economy, troops, ownership, or people are accepted here.
const id = z.string().regex(/^[a-z][a-z0-9:_-]{0,63}$/);
const point = z.object({ x: z.number().finite().min(0).max(4096), y: z.number().finite().min(0).max(4096) });
const site = z
  .object({
    id,
    name: z.string().min(1).max(60),
    kind: z.enum(['CITY', 'PASS', 'PORT', 'FIELD']),
    position: point,
    /** 거점 설명(시나리오 기획판 아티팩트의 사서 요약, 사용자 2026-11-14: "설명을 아티팩트에 있는거를 가져와"). */
    description: z.string().max(600).optional(),
    siteLevel: z.number().int().min(0).max(9).optional(),
    anchorKey: z.number().int().positive().optional(),
    parentCityId: id.optional(),
  })
  .superRefine((value, ctx) => {
    const anchor =
      (value.kind === 'CITY' &&
        (value.siteLevel === undefined || [1, 2, 4, 5, 6, 7, 8, 9].includes(value.siteLevel))) ||
      value.kind === 'PASS' ||
      (value.kind === 'FIELD' && value.anchorKey !== undefined);
    if (anchor !== (value.anchorKey !== undefined))
      ctx.addIssue({ code: 'custom', message: '거점 앵커를 확인하세요.' });
    if ((value.kind === 'PORT') !== (value.parentCityId !== undefined))
      ctx.addIssue({ code: 'custom', message: '항구 소속을 확인하세요.' });
  });
/** 땅 그림을 까는 그림 지도인지 본다. */
export const paintedBasemap = (basemap: { source: string }): boolean => basemap.source === 'hsg11-terrain';
export const publicGeographySchema = z
  .object({
    id,
    version: z.literal(3),
    canvas: z.object({ width: z.number().int().min(1).max(4096), height: z.number().int().min(1).max(4096) }),
    basemap: z.object({
      source: z.enum(['natural-earth-5.1.2', 'hsg11-terrain']),
      projection: z.enum(['WGS84 plate carree', 'hsg11-hex']),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      bounds: z.tuple([z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite()]),
    }),
    sites: z.array(site).min(1).max(500),
    routes: z
      .array(
        z.object({
          id,
          from: id,
          to: id,
          mode: z.enum(['LAND', 'FORD', 'BRIDGE', 'RIVER', 'SEA']),
          direction: z.enum(['BOTH', 'FORWARD']),
          enabled: z.boolean(),
          via: z.array(id).max(200).optional(),
          portIds: z.tuple([id, id]).optional(),
          /** 가도와 물길의 실제 굽이(D-124). 출발 거점에서 도착 거점까지의 꺾은 점이다. */
          path: z
            .array(z.tuple([z.number().finite(), z.number().finite()]))
            .min(2)
            .max(200)
            .optional(),
        }),
      )
      .max(2000),
  })
  .superRefine((value, ctx) => {
    if (
      value.canvas.width * value.canvas.height > 4194304 ||
      value.sites.some((site) => site.position.x > value.canvas.width || site.position.y > value.canvas.height)
    )
      ctx.addIssue({ code: 'custom', message: '지도 범위와 거점 좌표를 확인하세요.' });
    // 굽은 길은 그림 지도에서만 그린다. 다른 지도는 직선 길만 안다(D-124).
    if (!paintedBasemap(value.basemap) && value.routes.some((route) => route.path !== undefined))
      ctx.addIssue({ code: 'custom', path: ['routes'], message: '굽은 길은 그림 지도에서만 쓸 수 있습니다.' });
    const anchors = value.sites.filter((site) => site.anchorKey !== undefined);
    if (
      new Set(value.sites.map((site) => site.id)).size !== value.sites.length ||
      new Set(anchors.map((site) => site.anchorKey)).size !== anchors.length
    )
      ctx.addIssue({ code: 'custom', message: '지도 거점 ID가 중복됩니다.' });
  });
export type PublicGeography = z.infer<typeof publicGeographySchema>;
