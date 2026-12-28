// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { hasPublicImage } from '@opensamguk/shared/public-images';
import { describeArgs } from './args';
import { CommandPicker, type CommandInfo } from './CommandPicker';
import { bandGroupOf, letteringSource } from './commandBand';
import { amountLimit } from './targets';

afterEach(cleanup);

const info = (key: string, name: string, properties: object = {}): CommandInfo => ({
  key,
  name,
  category: 'personal',
  argsSchema: { type: 'object', properties, required: Object.keys(properties) },
});
const id = { type: 'integer', exclusiveMinimum: 0 };
type Props = ComponentProps<typeof CommandPicker>;
const open = (command: CommandInfo, extra: Partial<Props> = {}) => {
  const input = {
    commands: [command],
    cities: [{ key: 1, name: '허창' }],
    nations: [{ id: 2, name: '촉' }],
    selectedCityKey: null,
    defaultCrewType: undefined,
    units: { all: [], defaultId: undefined, name: () => undefined } as unknown as Props['units'],
    blockedReason: null,
    targetLabel: '1번 칸',
    onPut: vi.fn(),
    ...extra,
  } satisfies Props;
  render(<CommandPicker {...input} />);
  fireEvent.change(screen.getByRole('searchbox', { name: '명령 찾기' }), { target: { value: command.name } });
  fireEvent.keyDown(screen.getByRole('searchbox', { name: '명령 찾기' }), { key: 'Enter' });
  return input;
};
const put = () => fireEvent.click(screen.getByRole('button', { name: '1번 칸에 넣기' }));

it('AC-INT-31-4 장수 따라 임관은 다른 국가 장수를 국가 이름과 함께 고른다', () => {
  const onNeed = vi.fn();
  const input = open(info('join_general', '장수 따라 임관', { generalId: id }), {
    onNeed,
    argContext: {
      here: 1,
      ownNationId: null,
      hosts: {
        list: [
          { id: 7, name: '유비', portraitId: null, isHuman: true, nationName: '촉' },
          { id: 8, name: '조조', portraitId: null, isHuman: false, nationName: '위' },
        ],
        note: null,
      },
    },
  });
  expect(onNeed.mock.calls.flat()).toEqual(['hosts']);
  fireEvent.click(
    within(screen.getByRole('radiogroup', { name: '대상 장수' })).getByRole('radio', { name: /유비 \(촉\)/ }),
  );
  put();
  expect(input.onPut).toHaveBeenCalledWith({ commandKey: 'join_general', args: { generalId: 7 }, explicit: true });
});

it('AC-INT-31-4 증여는 같은 국가 장수를 나를 빼고 고르고 가진 만큼을 빠른 값으로 둔다', () => {
  open(
    info('gift', '증여', {
      generalId: id,
      resource: { type: 'string', enum: ['gold', 'rice'] },
      amount: { ...id, maximum: 10_000 },
    }),
    {
      argContext: {
        here: 1,
        ownNationId: 1,
        wallet: { gold: 1234, rice: 900 },
        me: { id: 3, leadership: 70, crew: 0, crewType: 0, gold: 1234 },
        members: [
          { id: 3, name: '나' },
          { id: 4, name: '관우' },
        ],
      },
    },
  );
  const rows = within(screen.getByRole('radiogroup', { name: '대상 장수' })).getAllByRole('radio');
  expect(rows.map((row) => row.getAttribute('data-value'))).toEqual(['4']);
  expect(screen.getByRole('button', { name: '전부 1,234' })).toBeTruthy();
  expect(amountLimit('gift', { resource: 'rice' }, { wallet: { gold: 1, rice: 900 } })).toBe(900);
});

it('AC-INT-31-4 국기변경은 정해진 색 칸에서만 고른다', () => {
  const input = open(info('nation_flag', '국기변경', { color: { type: 'string', enum: ['#FF0000', '#0000FF'] } }));
  const colors = within(screen.getByRole('group', { name: '나라 색' })).getAllByRole('radio');
  expect(colors).toHaveLength(2);
  fireEvent.click(colors[1]!);
  put();
  expect(input.onPut).toHaveBeenCalledWith({ commandKey: 'nation_flag', args: { color: '#0000FF' }, explicit: true });
});

it('AC-INT-31-4 피장파장의 전략은 우리말로 보인다', () => {
  open(
    info('nation_tit_for_tat', '피장파장', {
      nationId: id,
      strategy: { type: 'string', enum: ['nation_false_report', 'nation_volunteers'] },
    }),
  );
  expect(screen.getByRole('option', { name: '허보' })).toBeTruthy();
  const names = { city: () => undefined, nation: () => '촉' };
  expect(describeArgs({ nationId: 2, strategy: 'nation_volunteers' }, names)).toContain('의병모집');
});

it('AC-INT-31-4 새 명령 18개가 모두 띠에 자리가 있고, 그려 둔 글자가 있으면 그 글자를 쓴다', () => {
  const groups = {
    forced_march: 'personnel',
    scout_talent: 'personnel',
    procure: 'domestic',
    gift: 'friends',
    join_general: 'conduct',
    retire: 'conduct',
    reset_domestic_trait: 'conduct',
    reset_war_trait: 'conduct',
    drill: 'military',
    travel: 'rest',
    nation_desperate: 'scheme',
    nation_flood: 'scheme',
    nation_false_report: 'scheme',
    nation_volunteers: 'scheme',
    nation_tit_for_tat: 'scheme',
    nation_scorch: 'scheme',
    nation_rename: 'domestic',
    nation_flag: 'domestic',
  };
  const keys = Object.keys(groups);
  expect(Object.fromEntries(keys.map((key) => [key, bandGroupOf({ key, category: 'unknown' })]))).toEqual(groups);
  // 이 넷은 아직 그려 둔 글자가 없어 글자로 적는다.
  expect(keys.filter((key) => !hasPublicImage(letteringSource('cmd', key)))).toEqual([
    'forced_march',
    'join_general',
    'reset_domestic_trait',
    'reset_war_trait',
  ]);
});
