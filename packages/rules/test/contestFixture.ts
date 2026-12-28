import { commandInitial } from './commandFixture';
import { initialReplayState } from '../src/replay';
import { providedRuleData } from '../src/providedRuleData';
import { contestHoldings } from '../src/contest/feature';
import type { WorldState, WorldView } from '../src/model/world';

/** 사람 장수 셋(1 나라1, 2 나라2, 3 재야)과 NPC를 둔 월드다. */
export function contestInitial(npcs = 40) {
  const initial = commandInitial();
  const template = initial.generals[0]!;
  initial.generals = Array.from({ length: 3 + npcs }, (_, index) => {
    const id = index + 1;
    const stat = 30 + ((id * 37) % 60);
    return {
      ...template,
      id,
      name: `장수${id}`,
      userId: null,
      nationId: id === 3 ? null : id % 2 ? 1 : 2,
      cityKey: id % 2 ? 1 : 2,
      officerLevel: id === 1 || id === 2 ? 12 : 1,
      leadership: stat,
      strength: 30 + ((id * 23) % 60),
      intel: 30 + ((id * 11) % 60),
      gold: 3000,
      rice: 3000,
      experience: 0,
      birthYear: 160,
      deathYear: 290,
      activeFromYear: 180,
    };
  });
  return initial;
}
export function contestReplay(npcs = 40) {
  const initial = contestInitial(npcs);
  const replay = initialReplayState(initial, providedRuleData(initial, 60));
  for (const id of [1, 2, 3]) {
    replay.state.generals[id]!.userId = `user-${id}`;
    replay.residenceAnchors![id] = 0;
    replay.policy!.lastActiveTicks[id] = 0;
  }
  return { initial, replay, state: replay.state };
}
/** 장수가 가진 것과 맡아 둔 것을 더한 값이다. */
export function wealth(world: WorldView) {
  const held = contestHoldings(world);
  for (const general of Object.values(world.generals)) {
    held.gold += general.gold;
    held.rice += general.rice;
  }
  return held;
}
export const exit = (state: WorldState, id: number, successorId: number | null) => {
  const person = state.lineage!.persons[String(id)] ?? {
    parents: [] as [],
    bornTick: null,
    exit: null,
    successorId: null,
    heirId: null,
  };
  const general = state.generals[id]!;
  state.lineage!.persons[String(id)] = {
    ...person,
    exit: { tick: 0, cause: successorId === null ? 'DIED' : 'SUCCEEDED', activeFromYear: general.activeFromYear },
    successorId,
  };
  if (successorId !== null) {
    state.generals[successorId]!.gold += general.gold;
    state.generals[successorId]!.rice += general.rice;
  }
  Object.assign(general, { gold: 0, rice: 0, userId: null, activeFromYear: 2_147_483_647 });
};
