import type { Rng } from '@opensamguk/shared';
import type { WorldView } from '../model/world';
import { DOMESTIC_SPECS, makeInvestment } from './domestic/investment';
import { rest } from './rest';
import type { Actor, CommandDef, CommandResult, Failure } from './types';
import { militaryCommands } from './military';
import { personnelCommands } from './personnel';
import { personalCommands } from './personal';
import { nationCommands } from './nation';
import { attack } from './attack';
export const commands: readonly CommandDef[] = [
  ...DOMESTIC_SPECS.map(makeInvestment),
  rest,
  ...militaryCommands,
  attack,
  ...personnelCommands,
  ...personalCommands,
  ...nationCommands,
];
export const commandRegistry = new Map(commands.map((command) => [command.key, command]));
export function runCommand(
  view: WorldView,
  actor: Actor,
  key: string,
  args: unknown,
  rng: Rng,
): CommandResult | Failure {
  const command = commandRegistry.get(key);
  if (!command) return { code: 'UNKNOWN_COMMAND', message: '없는 명령입니다.' };
  if (command.target !== (actor.target ?? 'general'))
    return { code: 'BAD_ARGS', message: '여기서는 쓸 수 없는 명령입니다.' };
  const parsed = command.args.safeParse(args);
  if (!parsed.success) return { code: 'BAD_ARGS', message: '명령에 넣은 값이 맞지 않습니다.' };
  return command.check(view, actor, parsed.data) ?? command.execute(view, actor, parsed.data, rng);
}
