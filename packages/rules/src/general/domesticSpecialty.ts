import type { WorldView } from '../model/world';

const specialties: Record<string, readonly string[]> = {
  경작: ['farm'],
  상재: ['commerce'],
  통찰: ['security'],
  인덕: ['goodwill', 'settle'],
  수비: ['defence'],
  축성: ['wall'],
  발명: ['research'],
  귀모: ['stratagem'],
  // 아래 넷은 우리 게임이 더했다(D-121). 두 명령에 듣는 대신 한 명령만 듣는 특기보다 약하다.
  둔전: ['farm', 'defence'],
  균수: ['commerce', 'settle'],
  교화: ['security', 'goodwill'],
  영조: ['wall', 'research'],
};
const BROAD: readonly string[] = ['둔전', '균수', '교화', '영조'];

export function domesticSpecialtyNames() {
  return Object.keys(specialties);
}

export function domesticSpecialty(key: string | null | undefined) {
  const name = key?.replace(/^che_/, '');
  if (!name || !Object.hasOwn(specialties, name)) return undefined;
  const commands = specialties[name]!;
  if (BROAD.includes(name)) return { name, commands, score: 1.07, cost: 0.85, successBonus: 0.07 };
  return name === '귀모'
    ? { name, commands, score: 1, cost: 1, successBonus: 0.2 }
    : { name, commands, score: 1.1, cost: 0.8, successBonus: 0.1 };
}

export function domesticSpecialtyFor(general: WorldView['generals'][number], key: string) {
  const trait = domesticSpecialty(general.special);
  return trait?.commands.includes(key) ? trait : undefined;
}
