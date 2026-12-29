import { fail } from '../commands/support';
import type { Failure } from '../commands/types';
import type { WorldState, WorldView } from '../model/world';
import { readCampaignState, type CampaignState } from './state';

/** 그 장수와 휘하 전체. 첫 칸이 자신이다. */
export function descendants(campaign: CampaignState, id: number): number[] {
  const ids = [id];
  for (let index = 0; index < ids.length; index++)
    ids.push(...campaign.links.filter((link) => link.masterId === ids[index]).map((link) => link.personId));
  return ids;
}

/** 휘하 관계 때문에 소속을 바꿀 수 없는 까닭. */
export function allegianceFailure(
  view: WorldView,
  generalId: number,
  campaign = view.campaign && readCampaignState(view.campaign, view),
): Failure | null {
  if (!campaign) return null;
  if (campaign.links.some((link) => link.personId === generalId))
    return fail('BAD_STATE', '휘하 관계를 해제한 뒤 소속을 바꿀 수 있습니다.');
  if (
    descendants(campaign, generalId)
      .slice(1)
      .some((id) => view.generals[id]!.userId !== null)
  )
    return fail('BAD_STATE', '휘하에 둔 사람 장수의 동의 없이는 소속을 바꿀 수 없습니다. 먼저 관계를 해제하세요.');
  return null;
}

/** 소속을 바꾼 장수를 NPC 휘하가 따라간다. before는 바뀌기 전 월드다. */
export function followAllegiance(before: WorldView, state: WorldState, generalId: number): void {
  if (!before.campaign) return;
  const owner = state.generals[generalId]!;
  for (const id of descendants(readCampaignState(before.campaign, before), generalId).slice(1)) {
    const child = state.generals[id]!;
    if (child.nationId === owner.nationId) continue;
    if (child.userId !== null) throw new Error('다른 사람의 소속을 강제로 바꿀 수 없습니다.');
    child.nationId = owner.nationId;
    child.officerLevel = owner.nationId === null ? 0 : 1;
  }
}
