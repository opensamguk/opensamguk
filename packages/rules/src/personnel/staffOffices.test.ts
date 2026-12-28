import { describe, expect, it } from 'vitest';
import { commandWorld } from '../../test/commandFixture';
import { applyCampaignRelationship } from '../campaign/relationships';
import { emptyCampaignState, readCampaignState } from '../campaign/state';
import { commandConditionStats } from '../general/condition';
import { defaultOfficeEffects, residentOfficeBonuses } from './residentOffice';
import {
  clearLostStaffOffices,
  defaultStaffOffices,
  initialStaffOffices,
  staffOfficeHolders,
  staffOfficeSlots,
  type StaffOffices,
} from './staffOffices';
import type { StaffOfficeKey } from './officeNames';

// 1번 군주가 2, 3, 4번을 가신으로 둔 나라.
function fixture() {
  const world = commandWorld();
  world.officeEffects = structuredClone(defaultOfficeEffects);
  for (const general of Object.values(world.generals))
    Object.assign(general, { politics: 70, charm: 55, crew: 0, cityKey: 1, activeFromYear: 0 });
  Object.assign(world.generals[1]!, { officerLevel: 12, nationId: 1, userId: 'owner' });
  for (const id of [2, 3, 4]) Object.assign(world.generals[id]!, { nationId: 1, officerLevel: 1, intel: 70 });
  world.cities[1]!.nationId = 1;
  world.campaign = {
    ...emptyCampaignState(world, 'staff-offices', 'test-five-stats'),
    links: [2, 3, 4].map((personId) => ({ masterId: 1, personId, relation: 'STAFF' as const })),
    staffOffices: initialStaffOffices(defaultStaffOffices),
  };
  const assign = (personId: number, office: StaffOfficeKey | null, actorId = 1) => {
    const outcome = applyCampaignRelationship(
      world,
      { type: 'staffOffice', personId, office, revision: world.campaign!.revision },
      actorId,
      world.campaign!,
      { tick: 0, userId: 'owner', userActive: true },
    );
    if (outcome.ok) world.campaign = outcome.campaign;
    return outcome;
  };
  const offices = () => world.campaign!.staffOffices as StaffOffices;
  return { world, assign, offices };
}

describe('속관 (D-119)', () => {
  it('가신에게 직함을 주고, 같은 직함은 새 사람으로 바뀌며, 거둘 수 있다', () => {
    const f = fixture();
    expect(f.assign(2, 'revenue')).toMatchObject({ ok: true });
    expect(f.assign(3, 'revenue')).toMatchObject({ ok: true });
    expect(f.offices().holders).toEqual([{ masterId: 1, personId: 3, office: 'revenue' }]);
    expect(f.assign(3, 'secretary')).toMatchObject({ ok: true });
    expect(f.offices().holders).toEqual([{ masterId: 1, personId: 3, office: 'secretary' }]);
    expect(() => readCampaignState(f.world.campaign, f.world, 'staff-offices')).not.toThrow();
    expect(f.assign(3, null)).toMatchObject({ ok: true });
    expect(f.offices().holders).toEqual([]);
    expect(f.assign(3, null)).toMatchObject({ ok: false, code: 'STAFF_OFFICE' });
  });
  it('자리, 가신 관계, 능력, 관직 겸임을 검사한다', () => {
    const f = fixture();
    f.world.generals[2]!.politics = 59;
    expect(f.assign(2, 'granary')).toMatchObject({ ok: false, message: '정치 60 이상이어야 합니다.' });
    f.world.generals[3]!.officerLevel = 3;
    expect(f.assign(3, 'granary')).toMatchObject({ ok: false });
    f.world.campaign!.links = f.world.campaign!.links.map((link) =>
      link.personId === 4 ? { ...link, relation: 'GUEST' as const } : link,
    );
    expect(f.assign(4, 'granary')).toMatchObject({ ok: false });
    f.world.generals[1]!.officerLevel = 1;
    expect(f.assign(2, 'secretary')).toMatchObject({ ok: false });
  });
  it('기능이 생기기 전 월드는 임명할 수 없고 효과도 없다', () => {
    const f = fixture();
    delete f.world.campaign!.staffOffices;
    expect(f.assign(2, 'revenue')).toMatchObject({ ok: false, code: 'STAFF_OFFICE' });
    expect(staffOfficeHolders(f.world)).toEqual([]);
    expect(residentOfficeBonuses(f.world, 191).get(1)).toBeUndefined();
  });
  it('자리에 따라 속관 수가 다르다', () => {
    const f = fixture();
    const slots = (officerLevel: number, level: number) => {
      Object.assign(f.world.generals[2]!, { officerLevel });
      f.world.nations[1]!.level = level;
      return staffOfficeSlots(f.world, 2);
    };
    expect(staffOfficeSlots(f.world, 1)).toBe(4);
    expect([slots(11, 5), slots(11, 4), slots(10, 7), slots(9, 7), slots(9, 4)]).toEqual([4, 2, 3, 3, 2]);
    expect([slots(4, 4), slots(3, 4), slots(1, 4)]).toEqual([2, 0, 0]);
  });
  it('상관이 머무는 자기 나라 도시에 관직 효과와 더하고 합은 15%를 넘지 않는다', () => {
    const f = fixture();
    f.assign(2, 'revenue');
    f.assign(3, 'granary');
    const bonus = () => residentOfficeBonuses(f.world, 191).get(1);
    expect(bonus()).toEqual({ tax: { percent: 2, generalId: 2 }, supplyLoss: { percent: 3, generalId: 3 } });
    // 태수 10%와 더한다.
    Object.assign(f.world.generals[4]!, { officerLevel: 4, officerCityKey: 1 });
    expect(bonus()!.tax).toEqual({ percent: 12, generalId: 4 });
    f.offices().tax = 20;
    expect(bonus()!.tax!.percent).toBe(15);
    f.world.cities[1]!.nationId = 2;
    expect(bonus()).toBeUndefined();
  });
  it('주부는 상관의 통솔을 1 올린다', () => {
    const f = fixture();
    const before = commandConditionStats(f.world, f.world.generals[1]!, f.world.generals[1]!).leadership;
    f.assign(2, 'secretary');
    expect(commandConditionStats(f.world, f.world.generals[1]!, f.world.generals[1]!).leadership).toBe(before + 1);
  });
  it('자리를 잃거나 관계가 끊기면 직함만 사라지고 가신 관계는 남는다', () => {
    const f = fixture();
    f.assign(2, 'revenue');
    f.world.generals[1]!.officerLevel = 1;
    clearLostStaffOffices(f.world);
    expect(f.offices().holders).toEqual([]);
    expect(f.world.campaign!.links).toHaveLength(3);
  });
});
