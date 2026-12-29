import { actPart, numPart, textPart } from './logging';
import { z } from 'zod';
import { BALANCE } from '../balance';
import { defineCommand, fail, noArgs, positive, success } from './support';
import { riceMarketRate, riceMarketTrade } from '../world/riceMarket';

export const personalCommands = [
  defineCommand({
    key: 'heal',
    name: '요양',
    category: 'personal',
    args: noArgs,
    check(view, actor) {
      const g = view.generals[actor.generalId]!;
      if (g.injury <= 0) return fail('AT_MAX', '부상이 없습니다.');
      return g.gold < BALANCE.HEAL_COST ? fail('NO_GOLD', '금이 부족합니다.') : null;
    },
    change(state, actor) {
      const g = state.generals[actor.generalId]!;
      g.gold -= BALANCE.HEAL_COST;
      g.injury = Math.max(0, g.injury - BALANCE.HEAL_GAIN);
      return success([
        actPart('heal', '요양'),
        textPart('했습니다. 남은 부상은 '),
        numPart(g.injury),
        textPart('입니다.'),
      ]);
    },
  }),
  defineCommand({
    key: 'trade_rice',
    name: '군량매매',
    category: 'personal',
    args: z.strictObject({ amount: positive, buy: z.boolean() }),
    check(view, actor, args) {
      const g = view.generals[actor.generalId]!;
      const city = view.cities[g.cityKey]!;
      if (city.nationId !== null && city.nationId !== g.nationId)
        return fail('NOT_OWN_CITY', '자국 도시나 공백지의 상인과만 거래할 수 있습니다.');
      if (actor.worldSeed === undefined || riceMarketRate(actor.worldSeed, actor.tick ?? 0, city) === null)
        return fail('BAD_STATE', '이 도시에 거래할 상인이 없습니다.');
      if (args.buy && g.gold <= 0) return fail('NO_GOLD', '금이 부족합니다.');
      return !args.buy && g.rice <= 0 ? fail('NO_RICE', '쌀이 부족합니다.') : null;
    },
    change(state, actor, args) {
      const g = state.generals[actor.generalId]!;
      const rate = riceMarketRate(actor.worldSeed!, actor.tick ?? 0, state.cities[g.cityKey]!)!;
      const trade = riceMarketTrade(args.amount, args.buy, rate, g.gold, g.rice);
      g.gold += trade.gold;
      g.rice += trade.rice;
      if (g.nationId !== null) state.nations[g.nationId]!.gold += trade.tax;
      g.experience += 30;
      g.dedication += 50;
      return success([
        textPart('군량 '),
        numPart(Math.abs(trade.rice)),
        textPart('을 금 '),
        numPart(Math.abs(trade.gold)),
        textPart('에 '),
        actPart('trade_rice', args.buy ? '매입' : '매각'),
        textPart('했습니다.'),
      ]);
    },
  }),
  defineCommand({
    key: 'donate',
    name: '헌납',
    category: 'personal',
    args: z.strictObject({ resource: z.enum(['gold', 'rice']), amount: positive }),
    check(view, actor, args) {
      const g = view.generals[actor.generalId]!;
      if (g.nationId === null) return fail('NOT_NATION', '국가에 소속되어야 합니다.');
      return g[args.resource] < args.amount
        ? fail(args.resource === 'gold' ? 'NO_GOLD' : 'NO_RICE', '헌납할 자원이 부족합니다.')
        : null;
    },
    change(state, actor, args) {
      const g = state.generals[actor.generalId]!;
      g[args.resource] -= args.amount;
      state.nations[g.nationId!]![args.resource] += args.amount;
      g.dedication += args.amount;
      return success([
        textPart(args.resource === 'gold' ? '금 ' : '쌀 '),
        numPart(args.amount),
        textPart('을 '),
        actPart('donate', '헌납'),
        textPart('했습니다.'),
      ]);
    },
  }),
];
