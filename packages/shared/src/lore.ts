import { z } from 'zod';

// 사료집 자료(resources/lore/*.json)의 형식 (D-120). 화면은 형식만 가져오고, 검사는 시험에서 한다.
const text = z.string().min(5).max(400);
const source = z.string().min(3).max(80);
const siteId = z.string().regex(/^(city|pass|field):\d+$/);
const name = z.string().min(1).max(30);
const file = <K extends string, T extends z.ZodType>(key: K, value: T) =>
  z.strictObject({ note: z.string().min(5), [key]: value } as { note: z.ZodString } & Record<K, T>);

export const loreSite = z.strictObject({
  name,
  /** 작은 지도에서 쓰는 다른 이름 */
  also: name.optional(),
  province: name,
  commandery: name,
  modern: name,
  text,
  source,
});
export const loreLandmark = z.strictObject({
  name,
  site: siteId,
  era: z.enum(['산천', '선사', '은과 주', '춘추전국', '진시황 때', '전한', '후한', '삼국', '서진 이후']),
  text,
  source,
  url: z.url({ protocol: /^https$/ }),
});
export const loreYear = z.strictObject({ year: z.int().min(100).max(330), text, source });
export const loreTerm = z.strictObject({ name, kind: name, text, source });
export const loreEvent = z.strictObject({
  name,
  year: z.int().min(150).max(300),
  sites: z.array(siteId).min(1),
  people: z.array(name),
  text,
  source,
});
export const lorePerson = z.strictObject({
  birth: z.int(),
  death: z.int(),
  courtesy: name.optional(),
  home: name.optional(),
  source: source.optional(),
  father: name.optional(),
  mother: name.optional(),
  spouse: name.optional(),
  sworn: z.array(name).min(1).optional(),
  /** 연의에서 온 관계 */
  romance: z.array(z.enum(['sworn', 'spouse'])).optional(),
  served: z.array(name).min(1).optional(),
});
export const loreIntro = z.strictObject({ text, source });

export const LORE_FILES = {
  sites: file('sites', z.record(siteId, loreSite)),
  landmarks: file('landmarks', z.array(loreLandmark)),
  chronology: file('chronology', z.array(loreYear)),
  terms: file('terms', z.array(loreTerm)),
  events: file('events', z.array(loreEvent)),
  people: file('people', z.record(name, lorePerson)),
  intros: file('intros', z.record(name, loreIntro)),
};
export type LoreSite = z.infer<typeof loreSite>;
export type LoreLandmark = z.infer<typeof loreLandmark>;
export type LoreYear = z.infer<typeof loreYear>;
export type LoreTerm = z.infer<typeof loreTerm>;
export type LoreEvent = z.infer<typeof loreEvent>;
export type LorePerson = z.infer<typeof lorePerson>;
export type LoreIntro = z.infer<typeof loreIntro>;
