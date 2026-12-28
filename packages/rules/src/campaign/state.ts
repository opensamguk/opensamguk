import { rememberParse } from '../plainJson';
import { commandLeadership } from '../general/combatSpecialty';
import { cityUpgradeStateSchema, readCityUpgrade } from '../cityUpgrade/state';
import { readCityLand } from '../construction/land';
import { cityLandStateSchema } from '../construction/catalog';
import { readSupplyLedger, supplyLedgerSchema, unitSupplySchema } from './supply';
import { z } from 'zod';
import type { WorldView } from '../model/world';
import { generalStats } from '../general/fiveStats';
import { buildRetinueHierarchy, INITIAL_RENOWN_CAPACITY, type RetinuePerson } from './retinue';
import { campaignOrdersSchema } from './orderTypes';
import { tacticalStateSchema } from '../tactical/state';
import { staffOfficesSchema } from '../personnel/staffOffices';

const integer = z.number().int().min(0).max(2_147_483_647);
const id = integer.min(1);
export const retinueRelationSchema = z.enum(['STAFF', 'LIEUTENANT', 'GUEST']);
export const campaignUnitSchema = z.strictObject({
  id,
  ownerId: id,
  commanderId: id,
  troops: integer,
  crewType: id,
  train: integer.max(100),
  atmos: integer.max(100),
  // 인구에서 빼지 않고 모은 병사 수다. 해산할 때 인구로 돌아가지 않는다.
  exempt: integer.exactOptional(),
  supply: unitSupplySchema.optional(),
});
export const campaignOfferSchema = z.strictObject({
  id,
  masterId: id,
  personId: id,
  relation: retinueRelationSchema,
  status: z.enum(['PENDING', 'ACCEPTED', 'REJECTED', 'CANCELLED']),
  createdTick: integer,
});
export const campaignStateSchema = z.strictObject({
  land: cityLandStateSchema.optional(),
  cityUpgrade: cityUpgradeStateSchema.optional(),
  version: z.literal(1),
  seed: z.string().min(1),
  revision: integer,
  nextUnitId: id,
  nextOfferId: id,
  sources: z.record(z.string(), z.string().min(1)),
  links: z.array(z.strictObject({ masterId: id, personId: id, relation: retinueRelationSchema })),
  offers: z.array(campaignOfferSchema),
  units: z.array(campaignUnitSchema),
  attempts: z.array(z.strictObject({ masterId: id, personId: id, month: integer })),
  orders: campaignOrdersSchema.optional(),
  supplyLedger: supplyLedgerSchema.optional(),
  tactical: tacticalStateSchema.optional(),
  // 속관 기능이 생기기 전 월드에는 없다 (D-119).
  staffOffices: staffOfficesSchema.optional(),
});
export type CampaignState = z.infer<typeof campaignStateSchema>;
export type CampaignUnitState = z.infer<typeof campaignUnitSchema>;

// sources는 검증한 생성 기록이나 general.create 입력을 가리킨다. 없는 두 능력치는 보간하지 않는다.
export function campaignPeople(world: WorldView, campaign: Readonly<CampaignState>): RetinuePerson[] {
  return Object.values(world.generals).map((general) => ({
    id: general.id,
    worldId: 'campaign-v1',
    nationId: general.nationId,
    stats: {
      ...generalStats(general),
      source: campaign.sources[String(general.id)] ?? '',
    },
  }));
}

const parseCampaign = rememberParse(campaignStateSchema);
function parseCampaignState(value: unknown): CampaignState {
  const ledger = value && typeof value === 'object' ? (value as { supplyLedger?: unknown }).supplyLedger : undefined;
  if (ledger === undefined) return parseCampaign(value);
  const { supplyLedger, ...rest } = value as { supplyLedger: unknown };
  const { tactical, ...state } = parseCampaign(rest);
  return { ...state, supplyLedger: readSupplyLedger(supplyLedger), ...(tactical ? { tactical } : {}) };
}

// DB와 재생에서 같은 상태를 검사하며 잘못된 관계를 빈 목록으로 읽지 않는다.
export function readCampaignState(value: unknown, world: WorldView, expectedSeed?: string): CampaignState {
  const state = parseCampaignState(value);
  if (state.cityUpgrade) readCityUpgrade(state.cityUpgrade, world);
  if (state.land) readCityLand({ ...world, campaign: state });
  if (expectedSeed !== undefined && state.seed !== expectedSeed) throw new Error('휘하 상태와 월드 시드가 다릅니다.');
  const people = campaignPeople(world, state);
  if (
    Object.keys(state.sources).length !== people.length ||
    Object.keys(state.sources).some((key) => !world.generals[Number(key)] || String(Number(key)) !== key)
  )
    throw new Error('휘하 인물의 생성 출처 대응이 다릅니다.');
  const tree = buildRetinueHierarchy(people, state.links);
  if (state.orders) {
    const orders = state.orders.items;
    if (
      new Set(orders.map((order) => order.id)).size !== orders.length ||
      orders.some(
        (order) =>
          order.id >= state.orders!.nextId ||
          order.issuerId === order.recipientId ||
          !world.generals[order.issuerId] ||
          !world.generals[order.recipientId] ||
          ((order.status === 'PENDING' || order.status === 'REJECTED') &&
            (order.firstSlot !== null || order.turnRevision !== null)) ||
          ((order.status === 'READY' || order.status === 'EXECUTED' || order.status === 'FAILED') &&
            (order.firstSlot === null || order.turnRevision === null)) ||
          (['PENDING', 'READY'].includes(order.status)
            ? order.resolvedTick !== null || order.result !== null
            : order.resolvedTick === null || order.result === null),
      )
    )
      throw new Error('휘하 지시의 번호·참조·처리 상태가 다릅니다.');
    const active = orders.filter((order) => order.status === 'READY' || order.status === 'PENDING');
    if (new Set(active.map((order) => order.recipientId)).size !== active.length)
      throw new Error('같은 장수의 미처리 지시가 중복됐습니다.');
  }
  for (const person of people)
    if (!tree.withinCapacity(person.id, INITIAL_RENOWN_CAPACITY)) throw new Error('휘하 명망 수용량을 넘었습니다.');
  if (
    new Set(state.units.map((unit) => unit.id)).size !== state.units.length ||
    new Set(state.offers.map((offer) => offer.id)).size !== state.offers.length ||
    state.units.some((unit) => unit.id >= state.nextUnitId) ||
    state.offers.some((offer) => offer.id >= state.nextOfferId)
  )
    throw new Error('휘하와 부곡 번호가 중복되거나 다음 번호를 넘었습니다.');
  const commandedTroops = new Map<number, number>();
  for (const unit of state.units) {
    if (unit.supply && (!state.supplyLedger || unit.supply.remaining > unit.supply.loaded))
      throw new Error('부곡 보급 잔량이나 칸 원장을 확인하세요.');
    const owner = world.generals[unit.ownerId],
      commander = world.generals[unit.commanderId];
    if (
      !owner ||
      !commander ||
      owner.nationId !== commander.nationId ||
      (owner.id !== commander.id &&
        (commander.userId !== null ||
          !state.links.some(
            (link) => link.masterId === owner.id && link.personId === commander.id && link.relation === 'LIEUTENANT',
          )))
    )
      throw new Error('부곡 소유자와 실제 지휘관의 관계가 다릅니다.');
    const commanded = commandedTroops.get(commander.id) ?? 0;
    if (unit.troops > commandLeadership(commander) * 100 - commanded)
      throw new Error('실제 지휘관의 병력 상한을 넘었습니다.');
    commandedTroops.set(commander.id, commanded + unit.troops);
  }
  if (state.staffOffices?.holders.some((row) => !world.generals[row.masterId] || !world.generals[row.personId]))
    throw new Error('속관 직함의 인물 참조가 다릅니다.');
  const pairs = new Set<string>();
  for (const attempt of state.attempts) {
    const pair = `${attempt.masterId}:${attempt.personId}`;
    if (!world.generals[attempt.masterId] || !world.generals[attempt.personId] || pairs.has(pair))
      throw new Error('NPC 서약의 월별 시도 원장이 다릅니다.');
    pairs.add(pair);
  }
  for (const offer of state.offers)
    if (!world.generals[offer.masterId] || !world.generals[offer.personId] || offer.masterId === offer.personId)
      throw new Error('휘하 제안의 인물 참조가 다릅니다.');
  return state;
}

export function emptyCampaignState(world: WorldView, seed: string, scenarioKey: string): CampaignState {
  return readCampaignState(
    {
      version: 1,
      seed,
      revision: 0,
      nextUnitId: 1,
      nextOfferId: 1,
      sources: Object.fromEntries(
        Object.values(world.generals).map((general) => [
          String(general.id),
          `scenario:${scenarioKey}#general:${general.id}`,
        ]),
      ),
      links: [],
      offers: [],
      units: [],
      attempts: [],
    },
    world,
    seed,
  );
}
