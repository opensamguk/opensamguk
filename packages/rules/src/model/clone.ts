import { cloneCampaign } from '../campaign/clone';
import { syncLandScores } from '../construction/land';
import type { PresetRules } from '../world/preset';
import { cloneExtStateWithRegistry, extRegistryForRuleFeatures, type ExtStateRegistry } from '../commands/ext/state';
import type { WorldState, WorldView } from './world';

// 모든 가변 필드를 복제한다. 평평한 장수 수백 명을 매 턴 직렬화하지 않는다.
export function cloneWorld(view: WorldView): WorldState {
  const state = cloneWorldWithRegistry(view, extRegistryForRuleFeatures());
  syncLandScores(state);
  return state;
}

export function cloneWorldWithRegistry(view: WorldView, registry: ExtStateRegistry): WorldState {
  const ext = Object.hasOwn(view, 'ext') ? cloneExtStateWithRegistry(view.ext, registry) : undefined;
  const cities: WorldState['cities'] = {};
  const nations: WorldState['nations'] = {};
  const generals: WorldState['generals'] = {};
  for (const key in view.cities) {
    const { conflictOrder, ...city } = view.cities[key]!;
    cities[key] = {
      ...city,
      connections: [...city.connections],
      ...(conflictOrder ? { conflictOrder: [...conflictOrder] } : {}),
    };
  }
  for (const key in view.nations) {
    const { npcSettings, ...nation } = view.nations[key]!;
    nations[key] = nation;
    if (npcSettings) {
      const { generalPriority, nationPriority, ...settings } = npcSettings;
      nations[key]!.npcSettings = {
        ...settings,
        ...(generalPriority ? { generalPriority: [...generalPriority] } : {}),
        ...(nationPriority ? { nationPriority: [...nationPriority] } : {}),
      };
    }
  }
  for (const key in view.generals) {
    const movePath = view.generals[key]!.movePath;
    const general = { ...view.generals[key]! };
    if (movePath) general.movePath = [...movePath];
    else delete general.movePath;
    generals[key] = general as WorldState['generals'][number];
  }
  return {
    ...(view.fogOfWar === undefined ? {} : { fogOfWar: view.fogOfWar }),
    // 관계 쌍은 생성 때 고정되고 아무도 고치지 않으므로 천 쌍을 매 턴 베끼지 않는다.
    ...(view.relations ? { relations: { ...view.relations } as NonNullable<WorldState['relations']> } : {}),
    ...(view.cityOfficeVolunteers
      ? {
          cityOfficeVolunteers: structuredClone(view.cityOfficeVolunteers) as NonNullable<
            WorldState['cityOfficeVolunteers']
          >,
        }
      : {}),
    ...(view.officeEffects ? { officeEffects: structuredClone(view.officeEffects) } : {}),
    ...(view.preparedTurns
      ? { preparedTurns: structuredClone(view.preparedTurns) as NonNullable<WorldState['preparedTurns']> }
      : {}),
    ...(view.nationResearch
      ? { nationResearch: structuredClone(view.nationResearch) as NonNullable<WorldState['nationResearch']> }
      : {}),
    ...(view.nationLifecycle
      ? { nationLifecycle: structuredClone(view.nationLifecycle) as NonNullable<WorldState['nationLifecycle']> }
      : {}),
    ...(view.nationStrategy
      ? { nationStrategy: structuredClone(view.nationStrategy) as NonNullable<WorldState['nationStrategy']> }
      : {}),
    ...(view.cityRuins ? { cityRuins: structuredClone(view.cityRuins) as NonNullable<WorldState['cityRuins']> } : {}),
    ...(view.equipment ? { equipment: structuredClone(view.equipment) as NonNullable<WorldState['equipment']> } : {}),
    ...(view.stratagemCards
      ? { stratagemCards: structuredClone(view.stratagemCards) as NonNullable<WorldState['stratagemCards']> }
      : {}),
    ...(view.contest ? { contest: structuredClone(view.contest) as NonNullable<WorldState['contest']> } : {}),
    ...(view.events ? { events: structuredClone(view.events) as NonNullable<WorldState['events']> } : {}),
    ...(view.lineage ? { lineage: structuredClone(view.lineage) as NonNullable<WorldState['lineage']> } : {}),
    ...(view.governance
      ? { governance: structuredClone(view.governance) as NonNullable<WorldState['governance']> }
      : {}),
    ...(view.logistics ? { logistics: structuredClone(view.logistics) as NonNullable<WorldState['logistics']> } : {}),
    ...(view.cityResources
      ? { cityResources: structuredClone(view.cityResources) as NonNullable<WorldState['cityResources']> }
      : {}),
    ...(view.campaign ? { campaign: cloneCampaign(view.campaign) as NonNullable<WorldState['campaign']> } : {}),
    ...(ext ? { ext } : {}),
    ...(view.presetRules ? { presetRules: structuredClone(view.presetRules) as PresetRules } : {}),
    ...(view.recruitmentLocation ? { recruitmentLocation: view.recruitmentLocation } : {}),
    startYear: view.startYear,
    cities,
    nations,
    generals,
    diplomacies: view.diplomacies.map((d) => ({ ...d })),
    ...(view.treaties?.length
      ? {
          treaties: view.treaties.map((treaty) => ({
            ...treaty,
            clauses: treaty.clauses.map((clause) =>
              clause.kind === 'passage' ? { ...clause, cityKeys: [...clause.cityKeys] } : { ...clause },
            ),
          })),
        }
      : {}),
    ...(view.nationTrust?.length ? { nationTrust: view.nationTrust.map((entry) => ({ ...entry })) } : {}),
    ...(view.commandMeta
      ? {
          commandMeta: {
            nextNationId: view.commandMeta.nextNationId,
            offers: { ...view.commandMeta.offers },
            ...(view.commandMeta.lastNationRecruitmentLock
              ? { lastNationRecruitmentLock: { ...view.commandMeta.lastNationRecruitmentLock } }
              : {}),
          },
        }
      : {}),
    ...(view.nationTurns
      ? { nationTurns: structuredClone(view.nationTurns) as NonNullable<WorldState['nationTurns']> }
      : {}),
    ...(view.assignmentOffers && Object.keys(view.assignmentOffers).length
      ? {
          assignmentOffers: Object.fromEntries(
            Object.entries(view.assignmentOffers).map(([id, offer]) => [id, { ...offer }]),
          ),
        }
      : {}),
    ...(view.officeTurns && Object.keys(view.officeTurns).length
      ? { officeTurns: structuredClone(view.officeTurns) as NonNullable<WorldState['officeTurns']> }
      : {}),
  };
}
