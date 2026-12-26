import { z } from 'zod';
import { CLASH_ROUNDS } from './tables';

const count = z.number().int().min(0);
const stat = count.max(100);
const share = z.number().int().min(0).max(10_000_000);
const side = z.enum(['attack', 'defend']);
const fieldMoves = ['charge', 'volley', 'phalanx', 'feint', 'detour'] as const;
const attackTools = ['ladder', 'ram', 'tower', 'tunnel'] as const;
const defendTools = ['fireArrows', 'millstone', 'innerWall', 'counterTunnel'] as const;
export const clashMoveSchema = z.enum([...fieldMoves, ...attackTools, 'rest', ...defendTools, 'sortie']);
const signatureSlot = z.enum(['corps', 'talent']);
const preparation = z.enum([...attackTools, ...defendTools]);
const ground = z.enum(['plain', 'mountain', 'ford', 'rain', 'castle']);
const mode = z.enum(['field', 'siege']);
const talent = z.strictObject({
  name: z.string().min(1).max(40),
  move: clashMoveSchema,
  bonusPm: z.number().int().min(-500).max(500),
});
const commander = z.strictObject({
  name: z.string().min(1).max(40),
  leadership: stat,
  strength: stat,
  intel: stat,
  talents: z.array(talent).max(20),
});
const corps = z
  .strictObject({ infantry: share, archers: share, cavalry: share, pikes: share.optional(), engines: share.optional() })
  .refine(
    (value) => Object.values(value).some((share) => share !== undefined && share > 0),
    '병종이 하나도 없다. 보병, 궁병, 기병, 창극병, 병기 가운데 하나는 1 이상이어야 한다.',
  );
const troops = z.number().int().min(1).max(10_000_000);
const wallBp = count.max(10_000);

const aide = z.strictObject({
  id: count,
  name: z.string().min(1).max(40),
  leadership: stat,
  strength: stat,
  intel: stat,
  move: clashMoveSchema,
});
const armySetup = z.strictObject({
  commander: commander.extend({ talents: commander.shape.talents.optional() }),
  troops,
  morale: z.number().int().min(1).max(100).optional(),
  corps: corps.optional(),
  crewTypeId: count.optional(),
  specialty: z.string().min(1).max(20).optional(),
  preparations: z.array(preparation).optional(),
  aides: z.array(aide).max(3, '부장은 셋까지만 데려갈 수 있다.').optional(),
});
export const clashSetupSchema = z.strictObject({
  seed: z.string().min(1).max(200),
  mode,
  ground: ground.optional(),
  attack: armySetup,
  defend: armySetup,
  wallBp: wallBp.min(1).optional(),
});

const army = z.strictObject({
  commander,
  troops: count.max(10_000_000),
  startTroops: troops,
  morale: stat,
  corps: z.strictObject({ infantry: share, archers: share, cavalry: share, pikes: share, engines: share }),
  crewTypeId: count.nullable(),
  specialty: z.string().min(1).max(20).nullable(),
  usedSignatures: z.array(signatureSlot).max(2),
  preparations: z.array(preparation),
  aides: z.array(aide.extend({ wounded: z.boolean() })).max(3),
  lastMove: clashMoveSchema.nullable(),
});
const change = z.number().int();
/** 저장한 상태를 다시 읽을 때 형식을 확인한다. */
export const clashStateSchema = z.strictObject({
  version: z.literal(1),
  seed: z.string().min(1).max(200),
  mode,
  ground,
  round: count.min(1).max(CLASH_ROUNDS),
  attack: army,
  defend: army,
  frontBp: count.max(10_000),
  wallBp,
  history: z
    .array(
      z.strictObject({
        round: count.min(1).max(CLASH_ROUNDS),
        attackMove: clashMoveSchema,
        defendMove: clashMoveSchema,
        attackSignature: signatureSlot.nullable(),
        defendSignature: signatureSlot.nullable(),
        winner: side.nullable(),
        attackLoss: change,
        defendLoss: change,
        attackMorale: change,
        defendMorale: change,
        frontBp: change,
        wallBp: change,
        text: z.string(),
      }),
    )
    .max(CLASH_ROUNDS),
  result: z.strictObject({ winner: side, reason: z.enum(['troops', 'morale', 'front', 'wall', 'time']) }).nullable(),
});
