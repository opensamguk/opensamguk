// 도시 관직 자리. 이름은 서버가 도시와 세력을 보고 정한다(D-119). 아래 이름은 서버가 이름을 주지 않을 때만 쓴다.
export const LOCAL_OFFICE_LEVELS = [4, 3, 2] as const;
export type LocalOfficeLevel = (typeof LOCAL_OFFICE_LEVELS)[number];
const defaults: Record<LocalOfficeLevel, string> = { 4: '태수', 3: '군승', 2: '공조' };

export const localOfficeName = (
  level: LocalOfficeLevel,
  titles?: Partial<Record<LocalOfficeLevel, string>> | null,
): string => titles?.[level] ?? defaults[level];
