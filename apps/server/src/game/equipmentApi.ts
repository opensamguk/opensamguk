import { readTransactionOptions } from '../readTransaction';
import { TRPCError } from '@trpc/server';
import {
  equipmentSlotSchema,
  TREATMENT_TOOL,
  availableEquipmentTools,
  regularEquipmentBattleDescription,
  hasRareEquipment,
  rareEquipmentCatalog,
  allEquipmentTools,
  availableRareEquipmentTools,
  toolSaleProceeds,
  hasTreatmentTool,
  equipmentBonus,
  generalStats,
  withEquipmentBonus,
} from '@opensamguk/rules';
import { requirePersonnelSession } from './personnelAdmission';
import { personnelIdentity, type PersonnelActorContext } from './personnelApi';
import { requireWorld, requireGeneral, readView } from './queries';
import { worldResolver } from './resolver';
import { readWorld } from '../queries';

export function readEquipmentBoard(ctx: PersonnelActorContext, worldId: string, started = performance.now()) {
  return ctx.db.$transaction(
    async (tx) => {
      await requirePersonnelSession(tx, personnelIdentity(ctx, started));
      const world = await requireWorld(tx, worldId);
      const general = await requireGeneral(tx, worldId, ctx.user.id);
      const state = await readView(tx, worldId),
        equipment = state.equipment!;
      const command = worldResolver(world)
        .resolver.list('general')
        .find((entry) => entry.key === 'equipment_trade');
      if (!command) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: '장비 명령을 준비하지 못했습니다.' });
      const slots = equipment.generals[String(general.id)] ?? {};
      const tools = availableEquipmentTools(equipment.config);
      const actor = { generalId: general.id };
      const { leadership, strength, intel, politics, charm } = state.generals[general.id]!;
      const baseStats = generalStats({
        leadership,
        strength,
        intel,
        ...(politics === undefined ? {} : { politics }),
        ...(charm === undefined ? {} : { charm }),
      });
      const toolEntry = (tool: (typeof allEquipmentTools)[keyof typeof allEquipmentTools]) => ({
        ...tool,
        remainingCharges: slots.tool?.key === tool.key ? slots.tool.charges : 0,
        failure: command.check(state, actor, { slot: 'tool', itemKey: tool.key }),
        sale: {
          proceeds: slots.tool ? toolSaleProceeds(slots.tool, equipment.config.sellRateBp) : 0,
          failure: command.check(state, actor, { slot: 'tool', itemKey: 'none' }),
        },
      });
      return {
        generalId: general.id,
        slots,
        ...(hasTreatmentTool(equipment.config)
          ? { tool: toolEntry(slots.tool ? allEquipmentTools[slots.tool.key] : TREATMENT_TOOL) }
          : {}),
        ...(tools.length > 1 ? { tools: tools.map(toolEntry) } : {}),
        ...(hasRareEquipment(equipment.config)
          ? { rare: rareEquipmentCatalog(equipment.config).filter((item) => slots[item.slot] === item.key) }
          : {}),
        baseStats,
        stats: withEquipmentBonus(state, general.id, baseStats),
        bonus: equipmentBonus(state, general.id),
        sellRateBp: equipment.config.sellRateBp,
        tradeExperience: equipment.config.tradeExperience,
        // 게임 내 조건이다. 예턴 편집·실행의 세션·제재·진행 상태 검사는 기존 경로가 맡는다.
        items: equipment.config.items.map((item) => {
          const battleEffect = regularEquipmentBattleDescription(equipment.config, item.key);
          return {
            ...item,
            ...(battleEffect ? { battleEffect } : {}),
            failure: command.check(state, actor, { slot: item.slot, itemKey: item.key }),
          };
        }),
        sales: equipmentSlotSchema.options.map((slot) => {
          const held = equipment.config.items.find((item) => item.key === slots[slot]);
          return {
            slot,
            proceeds: held ? Math.floor((held.cost * equipment.config.sellRateBp) / 10_000) : 0,
            failure: command.check(state, actor, { slot, itemKey: 'none' }),
          };
        }),
      };
    },
    { ...readTransactionOptions },
  );
}

export function readRareEquipment(db: PersonnelActorContext['db'], worldId: string) {
  return readWorld(db, worldId, async (tx) => {
    const state = await readView(tx, worldId);
    const equipment = state.equipment!;
    if (!hasRareEquipment(equipment.config)) return { enabled: false, items: [] };
    return {
      enabled: true,
      items: [...rareEquipmentCatalog(equipment.config), ...availableRareEquipmentTools(equipment.config)].map(
        (item) => {
          const match = Object.entries(equipment.generals).find(
            ([, slots]) => (item.slot === 'tool' ? slots.tool?.key : slots[item.slot]) === item.key,
          );
          const owner = match ? state.generals[Number(match[0])] : undefined;
          const nation = owner?.nationId != null ? state.nations[owner.nationId] : undefined;
          return {
            ...item,
            auction: state.contest?.auction.unique.some((row) => row.itemKey === item.key) ?? false,
            owner: owner
              ? {
                  id: owner.id,
                  name: owner.name,
                  portraitId: owner.portraitId,
                  nation: nation ? { id: nation.id, name: nation.name, color: nation.color } : null,
                }
              : null,
          };
        },
      ),
    };
  });
}
