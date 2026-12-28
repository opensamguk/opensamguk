import { z } from 'zod';
import type { WorldState, WorldView } from '../model/world';
import { seatTitle, staffOfficeInfo, type StaffOfficeKey } from './officeNames';

// 속관(D-119). 자리를 맡은 장수가 자기 가신(STAFF)에게 직함을 준다.
export const STAFF_OFFICES_FEATURE = 'staff-offices-v1';
const id = z.number().int().min(1).max(2_147_483_647);
const percent = z.number().int().min(0).max(50);
export const staffOfficeKeySchema = z.enum(['revenue', 'granary', 'secretary']);
export const staffOfficesConfigSchema = z.strictObject({
  version: z.literal(1),
  minimumAbility: z.number().int().positive().max(100),
  tax: percent,
  supplyLoss: percent,
  leadership: z.number().int().min(0).max(10),
  cityCap: percent,
});
export const staffOfficesSchema = staffOfficesConfigSchema.extend({
  holders: z
    .array(z.strictObject({ masterId: id, personId: id, office: staffOfficeKeySchema }))
    .refine((rows) => new Set(rows.map((row) => row.personId)).size === rows.length)
    .refine((rows) => new Set(rows.map((row) => `${row.masterId}:${row.office}`)).size === rows.length),
});
export type StaffOffices = z.infer<typeof staffOfficesSchema>;
type Holder = Readonly<StaffOffices['holders'][number]>;

export const defaultStaffOffices: z.infer<typeof staffOfficesConfigSchema> = {
  version: 1,
  minimumAbility: 60,
  tax: 2,
  supplyLoss: 3,
  leadership: 1,
  cityCap: 15,
};
export const initialStaffOffices = (config: unknown): StaffOffices => ({
  ...staffOfficesConfigSchema.parse(config),
  holders: [],
});

/** 그 장수가 지금 자리로 둘 수 있는 속관 수. 자리가 없으면 0이다. */
export function staffOfficeSlots(view: WorldView, masterId: number): number {
  const master = view.generals[masterId];
  const nation = master?.nationId == null ? undefined : view.nations[master.nationId];
  if (!master || !nation || master.removedAt !== undefined) return 0;
  const court = view.governance?.court;
  const level = master.officerLevel;
  if (level === 12 || court?.chancellor?.generalId === masterId || court?.grandMarshal?.generalId === masterId)
    return 4;
  if (level === 11 && nation.level >= 5) return 4;
  if (court?.minister?.generalId === masterId) return 3;
  if (level >= 5) return /장군$|대사마$|^태위$|^사공$/.test(seatTitle(level, nation) ?? '') ? 3 : 2;
  return level === 4 ? 2 : 0;
}

/** 지금도 유효한 속관. 상관이 자리를 잃거나 가신 관계가 끊기거나 본인이 관직을 맡으면 빠진다. */
export function staffOfficeHolders(view: WorldView, masterId?: number): Holder[] {
  const holders = view.campaign?.staffOffices?.holders;
  if (!holders?.length) return [];
  const used = new Map<number, number>();
  return holders.filter((row) => {
    if (masterId !== undefined && row.masterId !== masterId) return false;
    const master = view.generals[row.masterId];
    const person = view.generals[row.personId];
    if (
      !master ||
      !person ||
      person.removedAt !== undefined ||
      person.officerLevel > 1 ||
      person.nationId !== master.nationId ||
      !view.campaign!.links.some(
        (link) => link.masterId === row.masterId && link.personId === row.personId && link.relation === 'STAFF',
      )
    )
      return false;
    const count = used.get(row.masterId) ?? 0;
    if (count >= staffOfficeSlots(view, row.masterId)) return false;
    used.set(row.masterId, count + 1);
    return true;
  });
}

/** 유효하지 않은 직함을 지운다. 가신 관계는 그대로 둔다. */
export function clearLostStaffOffices(state: WorldState): void {
  const offices = state.campaign?.staffOffices;
  if (!offices?.holders.length) return;
  const holders = staffOfficeHolders(state);
  if (holders.length !== offices.holders.length) offices.holders = holders.map((row) => ({ ...row }));
}

/** 주부가 있으면 상관의 통솔에 더하는 값. */
export function staffLeadership(view: WorldView, generalId: number): number {
  return staffOfficeHolders(view, generalId).some((row) => row.office === 'secretary')
    ? view.campaign!.staffOffices!.leadership
    : 0;
}

/** 이 장수에게 직함을 줄 수 없는 까닭. 줄 수 있으면 null이다. */
export function staffOfficeFailure(
  view: WorldView,
  masterId: number,
  personId: number,
  office: StaffOfficeKey,
): string | null {
  const offices = view.campaign?.staffOffices;
  if (!offices) return '이 월드에서는 속관을 둘 수 없습니다.';
  const slots = staffOfficeSlots(view, masterId);
  if (slots === 0) return '군주, 수뇌, 태수처럼 자리를 맡은 장수만 속관을 둡니다.';
  const person = view.generals[personId];
  if (
    !person ||
    !view.campaign!.links.some(
      (link) => link.masterId === masterId && link.personId === personId && link.relation === 'STAFF',
    )
  )
    return '자기 가신만 속관으로 임명할 수 있습니다.';
  if (person.officerLevel > 1) return '관직을 맡은 장수는 속관을 겸할 수 없습니다.';
  const { stat } = staffOfficeInfo.find((row) => row.key === office)!;
  if ((person[stat] ?? 0) < offices.minimumAbility)
    return `${stat === 'politics' ? '정치' : '지력'} ${offices.minimumAbility} 이상이어야 합니다.`;
  // 같은 직함을 가진 속관과 본인이 전에 맡던 직함은 새 임명으로 비워진다.
  const staying = staffOfficeHolders(view, masterId).filter(
    (row) => row.personId !== personId && row.office !== office,
  );
  return staying.length >= slots ? `속관은 ${slots}명까지 둘 수 있습니다.` : null;
}

/** 검사를 마친 뒤 직함을 주거나(office) 거둔다(null). */
export function assignStaffOffice(
  offices: StaffOffices,
  masterId: number,
  personId: number,
  office: StaffOfficeKey | null,
): void {
  offices.holders = offices.holders.filter(
    (row) => row.personId !== personId && !(row.masterId === masterId && row.office === office),
  );
  if (office) offices.holders.push({ masterId, personId, office });
}
