import { z } from 'zod';
import { contestId, contestPayloadSchemas } from '@opensamguk/rules';

export const contestWorldInput = z.strictObject({ worldId: z.string().min(1).max(64) });
export const contestRequestInput = contestWorldInput.extend({ requestId: z.uuid() });
/** 앞쪽 응답의 next를 before에 넣는다. */
export const contestHistoryInput = contestWorldInput.extend({ before: contestId.optional() });
export const tournamentDetailInput = contestWorldInput.extend({ seq: contestId });
export const nationBettingDetailInput = contestWorldInput.extend({ bettingId: contestId });
export const uniqueAuctionDetailInput = contestWorldInput.extend({ auctionId: contestId });

const submit = contestRequestInput.extend({ expectedGeneralId: contestId });
export const tournamentJoinInput = submit.extend(contestPayloadSchemas['tournament.join'].shape);
export const tournamentAutoInput = submit.extend(contestPayloadSchemas['tournament.auto'].shape);
/** 화면에서 본 대회만 취소한다. */
export const tournamentCancelInput = contestRequestInput.extend(contestPayloadSchemas['tournament.cancel'].shape);
export const tournamentBetInput = submit.extend(contestPayloadSchemas['tournament.bet'].shape);
export const nationBetInput = submit.extend(contestPayloadSchemas['betting.place'].shape);
export const auctionOpenInput = submit.extend(contestPayloadSchemas['auction.open'].shape);
export const uniqueAuctionOpenInput = submit.extend(contestPayloadSchemas['auction.unique'].shape);
export const auctionBidInput = submit.extend(contestPayloadSchemas['auction.bid'].shape);
