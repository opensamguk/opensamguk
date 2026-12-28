import type {
  LoreEvent,
  LoreIntro,
  LoreLandmark,
  LorePerson,
  LoreSite,
  LoreTerm,
  LoreYear,
} from '@opensamguk/shared/lore';
import { useQuery } from '@tanstack/react-query';

// 사료집 자료 (D-120). 파일마다 따로 불러와 첫 화면에는 싣지 않는다.
const FILES = import.meta.glob<Record<string, unknown>>('../../../../resources/lore/*.json', { import: 'default' });

interface Lore {
  sites: Record<string, LoreSite>;
  landmarks: LoreLandmark[];
  chronology: LoreYear[];
  terms: LoreTerm[];
  events: LoreEvent[];
  people: Record<string, LorePerson>;
  intros: Record<string, LoreIntro>;
}

export async function loadLore<K extends keyof Lore>(key: K): Promise<Lore[K]> {
  const load = FILES[`../../../../resources/lore/${key}.json`];
  if (!load) throw new Error(`사료 파일이 없습니다: ${key}`);
  return (await load())[key] as Lore[K];
}

/** 자료 하나를 부른다. enabled가 false면 부르지 않는다. */
export const useLore = <K extends keyof Lore>(key: K, enabled = true) =>
  useQuery({ queryKey: ['lore', key], queryFn: () => loadLore(key), staleTime: Infinity, gcTime: Infinity, enabled });
