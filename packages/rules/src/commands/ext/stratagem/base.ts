import { logSentence, actPart, cityPart, numPart, textPart } from '../../logging';
import { commandLog } from '../../support';
import { combatSpecialty, combatSpecialtyKey } from '../../../general/combatSpecialty';
import { domesticSpecialtyFor } from '../../../general/domesticSpecialty';
// core2026 df6c926 packages/logic/src/actions/turn/general/strategyCommand.ts의 계략 확률·피해 공식을 옮겼다.
// MIT (c) 2025 devsam. resources/NOTICE.md.
import { z } from 'zod';
import type { Rng } from '@opensamguk/shared';
import { toGameDate } from '../../../clock/clock';
import type { WorldView } from '../../../model/world';
import type { InitialGeneral } from '../../../world/bootstrap';
import type { CityField, Effect } from '../../effects';
import { cloneWorld } from '../../../model/clone';
import { developmentCost, DEVELOPMENT_FACTORS } from '../../developmentCost';
import { fail, ownCity, positive, relation } from '../../support';
import type { Actor, CommandResult, Failure } from '../../types';
import { fiveStatsSchema } from '../../../general/fiveStats';
import { equipmentBonus } from '../../../equipment/stats';
import { allEquipmentTools } from '../../../equipment/config';
import { consumeBattleTool } from '../../../equipment/morale';
import { commandConditionStats, generalCondition } from '../../../general/condition';

// S1: 금과 쌀 각각 개발비의 5배(첫해 100, D-113). S2: 부상은 devsam처럼 능력치를 줄인다(INT-32).
// S3: 부상 80 이상은 유지. S4: 불탐 표시·성공 횟수·별도 능력치 경험은 생략한다.
// S5: 탈취는 보급과 무관하게 대상 재고에서 뺀다. S6: 장비는 능력치에 합산하고, 귀모와 신산은 성공 확률을 더한다.
// S7: 장수 로그·다친 장수 보고·대상 국가 기록. 판정은 확률 0·0.5에도 next 한 번이다.
import { nationPhilosophy } from '../../../personnel/nationPhilosophy';

export const STRATAGEM = {
  BASE_PROBABILITY: 0.35,
  STAT_COEFFICIENT: 300,
  MAX_STAT: 255,
  MAX_PROBABILITY: 0.5,
  INJURY_PROBABILITY: 0.3,
  INJURY_MAX: 80,
  DAMAGE_MIN: 100,
  DAMAGE_MAX: 800,
} as const;

export const stratagemCost = (view: WorldView, actor: Actor) =>
  developmentCost(view, actor.tick ?? 0) * DEVELOPMENT_FACTORS.stratagem;

type Stat = 'leadership' | 'strength' | 'intel';
type General = WorldView['generals'][number];
export type StratagemSpec = {
  key: string;
  name: string;
  stat: Stat;
  fields?: readonly [CityField, CityField];
  labels?: readonly [string, string];
};
export const stratagemArgs = z.strictObject({ cityKey: positive });

export function effectiveStat(general: Pick<InitialGeneral, Stat>, stat: Stat): number {
  const cross = stat === 'strength' ? general.intel : stat === 'intel' ? general.strength : 0;
  return Math.trunc(Math.max(0, Math.min(STRATAGEM.MAX_STAT, general[stat] + Math.round(cross / 4))));
}

export function stratagemAttackScore(
  general: Pick<InitialGeneral, 'leadership' | 'strength' | 'intel' | 'politics' | 'charm' | 'id'>,
  commandKey: string,
  view?: WorldView,
): number {
  if (!Object.hasOwn(general, 'politics') && !Object.hasOwn(general, 'charm'))
    return effectiveStat(
      general,
      commandKey === 'plunder' ? 'strength' : commandKey === 'incite' ? 'leadership' : 'intel',
    );
  const { leadership, strength, intel, politics, charm } = general;
  const base = fiveStatsSchema.parse({ leadership, strength, intel, politics, charm });
  const full = view?.generals[general.id];
  const stats = view && full ? commandConditionStats(view, { ...full, ...general }, base) : base;
  if (commandKey === 'fire_attack' || commandKey === 'sabotage') return stats.intel;
  if (commandKey !== 'plunder' && commandKey !== 'incite') throw new Error('기본 계략의 명령 키를 확인하세요.');
  const primary = commandKey === 'plunder' ? stats.strength : stats.charm;
  return Math.round((primary * 70 + stats.intel * 30) / 100);
}

export function stratagemDistance(view: WorldView, from: number, to: number): number {
  const seen = new Set([from]);
  let frontier = [from];
  for (let distance = 1; distance <= 5; distance++) {
    const next: number[] = [];
    for (const key of frontier) {
      for (const neighbor of view.cities[key]?.connections ?? []) {
        if (seen.has(neighbor) || !view.cities[neighbor]) continue;
        if (neighbor === to) return distance;
        seen.add(neighbor);
        next.push(neighbor);
      }
    }
    frontier = next;
  }
  return 99;
}

export function stratagemDefenders(view: WorldView, cityKey: number, year: number): General[] {
  return Object.values(view.generals)
    .filter((g) => g.cityKey === cityKey && g.nationId === view.cities[cityKey]!.nationId && g.activeFromYear <= year)
    .sort((a, b) => a.id - b.id);
}

export function stratagemProbability(
  view: WorldView,
  actor: Actor,
  cityKey: number,
  stat: Stat,
  commandKey?: string,
): number {
  const general = view.generals[actor.generalId]!;
  const city = view.cities[cityKey]!;
  const year = toGameDate(view.startYear, actor.tick ?? 0).year;
  const defenders = stratagemDefenders(view, cityKey, year);
  const attack = stratagemAttackScore(general, commandKey ?? '', view) / STRATAGEM.STAT_COEFFICIENT;
  const defence =
    Math.max(0, ...defenders.map((g) => generalCondition(g, 0).injuredStats.intel + equipmentBonus(view, g.id).intel)) /
      STRATAGEM.STAT_COEFFICIENT +
    (Math.log2(defenders.length + 1) - 1.25) * 0.04 +
    developmentRatio(view, city.security, city.securityMax) / 5 +
    (city.supplied ? 0.1 : 0);
  const nation = general.nationId === null ? undefined : view.nations[general.nationId];
  const bonus = nationPhilosophy(nation?.philosophy)?.stratagem ?? 0;
  const base = (STRATAGEM.BASE_PROBABILITY + attack - defence) / stratagemDistance(view, general.cityKey, cityKey);
  const specialty =
    (domesticSpecialtyFor(general, 'stratagem')?.successBonus ?? 0) +
    (combatSpecialty(combatSpecialtyKey(general))?.stratagemBonus ?? 0);
  const normal = Math.min(STRATAGEM.MAX_PROBABILITY, Math.max(0, base + bonus + specialty));
  return normal + (stratagemTool(view, general.id)?.stratagemBonus ?? 0);
}

function stratagemTool(view: WorldView, generalId: number) {
  const equipment = view.equipment;
  if (!equipment || !('fullRareEquipment' in equipment.config)) return undefined;
  const key = equipment.generals[generalId]?.tool?.key;
  const tool = key && allEquipmentTools[key];
  return tool && 'stratagemBonus' in tool ? tool : undefined;
}

// 폐허의 내림으로 최대치가 0이 된 새 월드만 비율을 0으로 읽는다. 기존 공식은 보존한다.
function developmentRatio(view: WorldView, value: number, max: number): number {
  return max === 0 ? 0 : value / max;
}

export function plunderYearCoefficient(startYear: number, year: number): number {
  return Math.sqrt(1 + Math.max(0, year - startYear) / 4) / 2;
}

export function checkStratagem(view: WorldView, actor: Actor, raw: unknown, key?: string): Failure | null {
  const failure = ownCity(view, actor);
  if (failure) return failure;
  const parsed = stratagemArgs.safeParse(raw);
  if (!parsed.success) return fail('BAD_ARGS', '명령에 넣은 값이 맞지 않습니다.');
  const general = view.generals[actor.generalId]!;
  const city = view.cities[parsed.data.cityKey];
  if (!city) return fail('BAD_TARGET', '없는 도시입니다.');
  if (city.kind === 'FIELD' || (city.kind === 'PASS' && key !== 'sabotage'))
    return fail('BAD_TARGET', '계략은 도시에만 쓸 수 있습니다.');
  if (city.nationId === general.nationId) return fail('BAD_TARGET', '자국 도시에는 계략을 쓸 수 없습니다.');
  if (city.nationId === null) return fail('BAD_TARGET', '공백지에는 계략을 쓸 수 없습니다.');
  if (relation(view, general.nationId!, city.nationId)?.state === 'NON_AGGRESSION')
    return fail('BAD_TARGET', '불가침 중인 국가입니다.');
  const cost = stratagemCost(view, actor);
  if (general.gold < cost) return fail('NO_GOLD', '금이 부족합니다.');
  if (general.rice < cost) return fail('NO_RICE', '쌀이 부족합니다.');
  return null;
}

export function executeStratagem(
  spec: StratagemSpec,
  view: WorldView,
  actor: Actor,
  raw: unknown,
  rng: Rng,
): CommandResult {
  const failure = checkStratagem(view, actor, raw, spec.key);
  if (failure) throw new Error(failure.message);
  const { cityKey } = stratagemArgs.parse(raw);
  const general = view.generals[actor.generalId]!;
  const city = view.cities[cityKey]!;
  const year = toGameDate(view.startYear, actor.tick ?? 0).year;
  const success = rng.next() < stratagemProbability(view, actor, cityKey, spec.stat, spec.key);
  const injuries: Effect[] = [];
  const reports: NonNullable<CommandResult['reports']> = [];
  if (success && spec.fields) {
    for (const defender of stratagemDefenders(view, cityKey, year)) {
      if (rng.next() >= STRATAGEM.INJURY_PROBABILITY) continue;
      // 80 이상도 같은 난수를 소비해 뒤의 피해·성장 스트림을 보존한다.
      const injury = rng.int(1, 16);
      if (defender.injury < STRATAGEM.INJURY_MAX)
        injuries.push({
          kind: 'general',
          id: defender.id,
          field: 'injury',
          op: 'set',
          value: Math.min(80, defender.injury + injury),
        });
      for (const field of ['crew', 'atmos', 'train'] as const)
        injuries.push({
          kind: 'general',
          id: defender.id,
          field,
          op: 'set',
          value: Math.round(defender[field] * 0.98),
        });
      reports.push({ generalId: defender.id, ...logSentence([cityPart(city), textPart(': 계략으로 다쳤습니다.')]) });
    }
  }
  const damage: Effect[] = [];
  let primary = 0;
  let secondary = 0;
  if (success) {
    primary = rng.int(STRATAGEM.DAMAGE_MIN, STRATAGEM.DAMAGE_MAX);
    secondary =
      spec.key === 'incite' ? (100 + rng.next() * 700) / 50 : rng.int(STRATAGEM.DAMAGE_MIN, STRATAGEM.DAMAGE_MAX);
    if (spec.fields) {
      primary = Math.min(primary, city[spec.fields[0]]);
      secondary = Math.min(secondary, city[spec.fields[1]]);
      damage.push(
        { kind: 'city', id: cityKey, field: spec.fields[0], op: 'add', value: -primary },
        { kind: 'city', id: cityKey, field: spec.fields[1], op: 'add', value: -secondary },
      );
    } else {
      const targetNation = view.nations[city.nationId!]!;
      const coefficient = city.level * plunderYearCoefficient(view.startYear, year);
      primary = Math.min(
        primary * coefficient * (0.25 + developmentRatio(view, city.commerce, city.commerceMax) / 4),
        Math.max(0, targetNation.gold),
      );
      secondary = Math.min(
        secondary * coefficient * (0.25 + developmentRatio(view, city.agriculture, city.agricultureMax) / 4),
        Math.max(0, targetNation.rice),
      );
      // 정수 자원 효과의 .5 반올림으로 자원이 늘지 않도록 총량을 먼저 고정한다.
      primary = Math.round(primary);
      secondary = Math.round(secondary);
      const goldShare = Math.round(primary * 0.7);
      const riceShare = Math.round(secondary * 0.7);
      damage.push(
        { kind: 'nation', id: targetNation.id, field: 'gold', op: 'add', value: -primary },
        { kind: 'nation', id: targetNation.id, field: 'rice', op: 'add', value: -secondary },
        { kind: 'nation', id: general.nationId!, field: 'gold', op: 'add', value: goldShare },
        { kind: 'nation', id: general.nationId!, field: 'rice', op: 'add', value: riceShare },
        { kind: 'general', id: general.id, field: 'gold', op: 'add', value: primary - goldShare },
        { kind: 'general', id: general.id, field: 'rice', op: 'add', value: secondary - riceShare },
      );
    }
  }
  const experience = success ? rng.int(201, 300) : rng.int(1, 100);
  const dedication = success ? rng.int(141, 210) : rng.int(1, 70);
  const cost = stratagemCost(view, actor);
  const effects: Effect[] = [
    { kind: 'general', id: general.id, field: 'gold', op: 'add', value: -cost },
    { kind: 'general', id: general.id, field: 'rice', op: 'add', value: -cost },
    { kind: 'general', id: general.id, field: 'experience', op: 'add', value: experience },
    { kind: 'general', id: general.id, field: 'dedication', op: 'add', value: dedication },
    ...(success && city.state != null
      ? [
          { kind: 'city' as const, id: cityKey, field: 'state' as const, op: 'set' as const, value: 32 },
          { kind: 'city' as const, id: cityKey, field: 'stateTerm' as const, op: 'set' as const, value: 3 },
        ]
      : []),
    ...injuries,
    ...damage,
  ];
  if (!success)
    return {
      effects,
      logs: [
        commandLog(
          [
            cityPart(city),
            textPart(' 대상 '),
            actPart(spec.key, spec.name),
            textPart(' 시도가 '),
            { t: 'tone', v: 'bad', parts: [textPart('실패했습니다.')] },
          ],
          'failure',
        ),
      ],
    };
  const tool = stratagemTool(view, general.id);
  if (tool) {
    // 도구만 먼저 쓰고 나머지 효과는 그대로 둔다. 부곡에 옮길 부상을 다음 단계가 이 목록에서 찾는다.
    const state = cloneWorld(view);
    consumeBattleTool(state, general.id);
    effects.unshift({ kind: 'world', state });
  }
  const amounts = spec.fields
    ? [
        textPart(`${spec.labels![0]} `),
        numPart(primary),
        textPart(`, ${spec.labels![1]} `),
        numPart(secondary, spec.key === 'incite' ? 1 : 0),
        textPart(' 감소'),
      ]
    : [textPart('금 '), numPart(Math.round(primary)), textPart(', 쌀 '), numPart(Math.round(secondary))];
  return {
    stratagemSucceeded: true,
    effects,
    logs: [
      {
        ...commandLog([
          cityPart(city),
          textPart(' 대상 '),
          actPart(spec.key, spec.name),
          { t: 'tone', v: 'good', parts: [textPart(' 성공: ')] },
          ...(spec.fields
            ? [
                textPart(`${spec.labels![0]} `),
                numPart(primary),
                textPart(`, ${spec.labels![1]} `),
                numPart(secondary, spec.key === 'incite' ? 1 : 0),
                textPart(' 감소, 장수 '),
                numPart(reports.length),
                textPart('명 부상'),
              ]
            : [
                textPart('금 '),
                numPart(Math.round(primary)),
                textPart(', 쌀 '),
                numPart(Math.round(secondary)),
                textPart(' 획득'),
              ]),
          ...(tool ? [textPart(`, ${tool.name} 사용`)] : []),
        ]),
      },
    ],
    ...(spec.fields ? { reports } : {}),
    history: [
      {
        nationId: city.nationId!,
        ...logSentence([
          cityPart(city),
          textPart(': '),
          ...(spec.fields ? [actPart(spec.key, spec.name), textPart(spec.key === 'incite' ? '으로 ' : '로 ')] : []),
          ...amounts,
          ...(spec.fields ? [] : [textPart(' 도난')]),
        ]),
      },
    ],
  };
}
