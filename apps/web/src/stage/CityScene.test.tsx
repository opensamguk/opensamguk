// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CITY_LAND as SHARED_LAND, cityLandSlots } from '@opensamguk/shared';
import { hasPublicImage } from '@opensamguk/shared/public-images';
import type { TurnDraftState } from '../turns/useTurnDraft';
import { kitVariables } from '../ui/kit';
import { CastleWindow, INSIDE_BUILDINGS, insideBlock } from './CastleWindow';
import { CampScene, CityScene } from './CityScene';
import { CITY_LAND, asSiteKind, cityGrade, type CityLand, type LandBuilding } from './cityLand';
import { DISTRICTS, PICTURE_SPOTS, districtOf, pictureOf } from './cityPictures';
import { buildLine, loadTalk } from './cityTalk';
import { LotPicker, reserveInDraft } from './LotWindow';

afterEach(cleanup);

const hrefs = (container: HTMLElement) =>
  [...container.querySelectorAll('image')].map((node) => node.getAttribute('href') ?? '');

describe('성 전경 (D-106, D-123)', () => {
  it('거점 종류와 규모로 경, 특, 대, 중, 소, 현과 성 없는 거점을 고른다', () => {
    expect(cityGrade('CITY', 9)).toBe('경');
    expect(cityGrade('CITY', 8)).toBe('특');
    expect(cityGrade('CITY', 7)).toBe('대');
    expect(cityGrade('CITY', 6)).toBe('중');
    expect(cityGrade('CITY', 5)).toBe('소');
    expect(cityGrade('CITY', 2)).toBe('현');
    expect(cityGrade('PASS', 5)).toBe('현');
    expect(cityGrade('FIELD', 5)).toBeNull();
    expect(asSiteKind('BOGUS')).toBe('CITY');
  });

  it('거점 종류와 규모와 지역으로 전경 그림을 고르고 아주 큰 성은 어디서나 큰 성이다', () => {
    expect(pictureOf('PASS', 5, 'central')).toBe('pass');
    expect(pictureOf('PORT', 5, 'yang')).toBe('port');
    expect(pictureOf('FIELD', 1, 'central')).toBe('field');
    expect(pictureOf('CITY', 4, 'central')).toBe('small');
    expect(pictureOf('CITY', 6, 'central')).toBe('mid');
    expect(pictureOf('CITY', 6, 'ba-shu')).toBe('shu');
    expect(pictureOf('CITY', 9, 'ba-shu')).toBe('large');
    expect(pictureOf('CITY', 5, 'east-goguryeo')).toBe('korea');
  });

  it('그림마다 이름패, 사람, 깃발, 연기 자리가 그림 안에 있다', () => {
    for (const spots of Object.values(PICTURE_SPOTS)) {
      const all = [...Object.values(spots.tags), ...Object.values(spots.folk), ...spots.flags, ...spots.smoke];
      for (const [x, y] of all) {
        expect(x).toBeGreaterThan(0);
        expect(x).toBeLessThan(100);
        expect(y).toBeGreaterThan(0);
        expect(y).toBeLessThan(100);
      }
      expect(Object.keys(spots.tags)).toHaveLength(DISTRICTS.length);
    }
  });

  it('짓는 건물은 모두 구역 하나에 들어간다', () => {
    expect(districtOf('market', 'inside')).toBe('market');
    expect(districtOf('stable', 'outside')).toBe('camp');
    expect(districtOf('farm', 'outside')).toBe('field');
    expect(districtOf('new_building', 'inside')).toBe('homes');
  });

  it('구역 이름패 여섯을 걸고 누르면 그 구역을 연다', () => {
    const open = vi.fn();
    const land = smallLand([
      { slotId: '-0.5,-0.5', building: 'market', remainingTurns: 0, score: 50 },
      { slotId: '1.5,1.5', building: 'citadel', remainingTurns: 2, score: 0 },
    ]);
    render(<CityScene cityName="복양" kind="CITY" level={5} land={land} onOpen={open} />);
    expect(screen.getByRole('group', { name: '복양 성 화면: 소 등급, 빈 터 34칸' })).toBeTruthy();
    expect(screen.getAllByTestId('city-district')).toHaveLength(6);
    fireEvent.click(screen.getByRole('button', { name: '시장 열기, 시장' }));
    expect(open).toHaveBeenCalledWith('market');
    expect(screen.getByRole('button', { name: '성문 열기, 성채 공사 2달 남음' }).textContent).toContain(
      '성채 공사 2달',
    );
  });

  it('구역 사람을 누르면 그 자리에서 말한다', async () => {
    render(<CityScene cityName="복양" kind="CITY" level={5} />);
    fireEvent.click(await screen.findByRole('button', { name: '시장 사람의 말 듣기' }, { timeout: 5000 }));
    const bubble = screen.getByTestId('city-bubble');
    expect(bubble.textContent!.length).toBeGreaterThan(5);
    fireEvent.click(bubble);
    expect(screen.queryByTestId('city-bubble')).toBeNull();
  });

  it('AC-INT-32-6 같은 건물을 두 자리에 지어도 끝난 자리마다 다 지었다고 말한다', async () => {
    const works = (first: number, cityKey = 3) => ({
      ...smallLand([
        { slotId: '1.5,1.5', building: 'citadel', remainingTurns: first, score: 0 },
        { slotId: '-1.5,-1.5', building: 'citadel', remainingTurns: 2, score: 0 },
      ]),
      cityKey,
    });
    const page = (land: CityLand) => <CityScene cityName="복양" kind="CITY" level={5} land={land} />;
    const { rerender } = render(page(works(1)));
    await screen.findByRole('button', { name: '시장 사람의 말 듣기' }, { timeout: 5000 });
    const said = () => screen.queryByTestId('city-bubble')?.textContent ?? '';
    const pack = await loadTalk('central');
    const line = buildLine(pack, 'citadel', 'after')!.text;
    // 다른 도시로 옮긴 것은 완공이 아니다.
    rerender(page(works(0, 4)));
    expect(said()).not.toContain(line);
    rerender(page(works(1)));
    rerender(page(works(0)));
    expect(said()).toContain(line);
  });

  it('성 밖에 나와 있으면 진영 화면이고 구역이 없다', () => {
    render(<CampScene placeName="영천" />);
    expect(screen.getByRole('img', { name: '영천 진영 화면' })).toBeTruthy();
    expect(screen.queryAllByTestId('city-district')).toHaveLength(0);
  });
});

describe('성 도면', () => {
  it('재야나 남의 성이면 성 안 건물 16종을 보기만 하고 조건이 안 맞는 건물은 이유를 단다', () => {
    expect(INSIDE_BUILDINGS).toHaveLength(16);
    const grand = INSIDE_BUILDINGS.find((building) => building.name === '대시장')!;
    expect(insideBlock(grand, '소', '낙양')).toBe('대 이상');
    expect(insideBlock(grand, '대', '낙양')).toBeNull();
    const close = vi.fn();
    render(<CastleWindow cityName="낙양" grade="소" onClose={close} />);
    expect(screen.getByRole('heading', { name: '낙양 성 도면' })).toBeTruthy();
    expect(screen.getByRole('img', { name: '성 안 자리 4칸, 모두 빈 터' })).toBeTruthy();
    const list = screen.getByRole('list', { name: '성 안에 지을 수 있는 건물' });
    expect(list.querySelectorAll('li')).toHaveLength(16);
    expect(screen.getByText('업 한정')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    expect(close).toHaveBeenCalled();
  });

  it('구역을 바꾸면 그 구역의 건물이 먼저 나온다', () => {
    render(<CastleWindow cityName="복양" grade="소" district="market" land={smallLand()} onClose={() => {}} />);
    const tabs = within(screen.getByRole('group', { name: '구역' }));
    expect(tabs.getByRole('button', { name: '시장' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(tabs.getByRole('button', { name: '성문' }));
    const first = screen.getByRole('list', { name: '성 밖에 지을 수 있는 건물' }).querySelector('li');
    expect(first?.textContent).toContain('성채');
  });
});

// 소 등급(성 안 4칸, 성 밖 32칸) 건설 정보. 서버 cityLandInfo와 같은 모양이다.
function smallLand(rows: LandBuilding[] = []): CityLand {
  const slots = cityLandSlots('CITY', 5);
  const specs = [
    { key: 'market', name: '시장', zone: 'inside' as const, gold: 100, wood: 10, turns: 1, unique: false },
    { key: 'grand_market', name: '대시장', zone: 'inside' as const, gold: 300, wood: 30, turns: 2, unique: true },
    { key: 'farm', name: '농지', zone: 'outside' as const, gold: 100, wood: 10, turns: 1, unique: false },
    { key: 'citadel', name: '성채', zone: 'outside' as const, gold: 100, wood: 10, turns: 2, unique: false },
    { key: 'saltworks', name: '염전', zone: 'outside' as const, gold: 100, wood: 10, turns: 1, unique: false },
  ];
  const blocked: Record<string, string> = {
    grand_market: '대 이상 성에만 지을 수 있습니다.',
    saltworks: '바닷가가 아닙니다.',
  };
  return {
    cityKey: 3,
    grade: '소',
    core: 2,
    slots: slots.map((slot) => ({ ...slot, building: rows.find((row) => row.slotId === slot.id) ?? null })),
    buildings: specs.map((spec) => ({
      ...spec,
      slots: slots
        .filter((slot) => slot.zone === spec.zone)
        .map((slot) => ({
          slotId: slot.id,
          failure: blocked[spec.key] ? { code: 'BLOCKED', message: blocked[spec.key]! } : null,
        })),
    })),
  };
}

describe('성 건설 정보 (D-107)', () => {
  it('등급표는 서버 규칙과 같은 공유 정본이다', () => {
    expect(CITY_LAND).toBe(SHARED_LAND);
  });

  it('도면은 지은 건물과 공사 중인 건물의 남은 달 수를 그린다', () => {
    const land = smallLand([
      { slotId: '-1.5,-1.5', building: 'farm', remainingTurns: 0, score: 50 },
      { slotId: '1.5,1.5', building: 'citadel', remainingTurns: 2, score: 0 },
    ]);
    const { container } = render(<CastleWindow cityName="복양" grade="소" land={land} onClose={() => {}} />);
    expect(container.querySelectorAll('[data-zone="outside"][role="button"]')).toHaveLength(32);
    expect(container.querySelector('[data-slot="-1.5,-1.5"]')?.getAttribute('data-building')).toBe('farm');
    expect(screen.getByRole('button', { name: '성 밖 1.5,1.5 성채, 공사 2달 남음' }).textContent).toMatch(/2$/);
  });

  it('빈 터 창은 성 밖 건물의 비용과 기간, 막힌 이유를 보이고 고른 건설을 넣는다', () => {
    const reserve = vi.fn(() => ({ ok: true as const, slot: 2 }));
    render(<LotPicker land={smallLand()} slotId="-1.5,-1.5" onReserve={reserve} />);
    const list = screen.getByRole('list', { name: '성 밖에 지을 수 있는 건물' });
    expect(list.querySelectorAll('li')).toHaveLength(3);
    expect(screen.getByText('바닷가가 아닙니다.')).toBeTruthy();
    expect((screen.getByRole('button', { name: /염전/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByText('금 100, 목재 10, 2달')).toHaveLength(1);
    const put = screen.getByRole('button', { name: '예턴에 넣기' }) as HTMLButtonElement;
    expect(put.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /농지/ }));
    fireEvent.click(put);
    expect(reserve).toHaveBeenCalledWith({ commandKey: 'build', args: { slotId: '-1.5,-1.5', building: 'farm' } });
    expect(screen.getByRole('status').textContent).toContain('예턴 3번 칸에 넣었습니다');
  });

  it('지은 자리 창은 건물 이름과 철거를 보인다', () => {
    const reserve = vi.fn(() => ({ ok: false as const, message: '예턴에 빈 칸이 없습니다.' }));
    const land = smallLand([{ slotId: '1.5,1.5', building: 'citadel', remainingTurns: 1, score: 0 }]);
    render(<LotPicker land={land} slotId="1.5,1.5" onReserve={reserve} />);
    expect(screen.getByText('성채')).toBeTruthy();
    expect(screen.getByText('공사 중, 1달 남음')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '철거 예턴에 넣기' }));
    expect(reserve).toHaveBeenCalledWith({ commandKey: 'demolish', args: { slotId: '1.5,1.5' } });
    expect(screen.getByRole('status').textContent).toBe('예턴에 빈 칸이 없습니다.');
  });

  it('예턴에 넣을 연결이 없으면 넣기 단추를 막는다', () => {
    render(<LotPicker land={smallLand()} slotId="-1.5,-1.5" />);
    fireEvent.click(screen.getByRole('button', { name: /농지/ }));
    expect((screen.getByRole('button', { name: '예턴에 넣기' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('초안의 첫 빈 칸에 직접 넣은 칸으로 넣고 저장은 하지 않는다', () => {
    const rest = { commandKey: 'rest', args: {}, explicit: false };
    const edit = vi.fn(() => true);
    const editAndSave = vi.fn();
    const draft = {
      turns: [{ commandKey: 'train', args: {}, explicit: true }, rest, rest],
      pending: null,
      saving: false,
      edit,
      editAndSave,
    } as unknown as TurnDraftState;
    expect(reserveInDraft(draft, { commandKey: 'demolish', args: { slotId: '0,1' } })).toEqual({ ok: true, slot: 1 });
    expect(edit).toHaveBeenCalledWith({
      put: { indices: [1], turn: { commandKey: 'demolish', args: { slotId: '0,1' }, explicit: true } },
    });
    expect(editAndSave).not.toHaveBeenCalled();
    expect(reserveInDraft(null, { commandKey: 'demolish', args: { slotId: '0,1' } }).ok).toBe(false);
    const full = { ...draft, turns: [{ commandKey: 'train', args: {}, explicit: true }] } as unknown as TurnDraftState;
    expect(reserveInDraft(full, { commandKey: 'demolish', args: { slotId: '0,1' } })).toEqual({
      ok: false,
      message: '예턴에 빈 칸이 없습니다.',
    });
  });

  it('성 안 창은 서버 자리와 지은 건물, 자리별 막힌 이유를 쓴다', () => {
    const land = smallLand([{ slotId: '-0.5,-0.5', building: 'market', remainingTurns: 0, score: 50 }]);
    const reserve = vi.fn(() => ({ ok: true as const, slot: 0 }));
    const { container } = render(
      <CastleWindow cityName="복양" grade="소" land={land} onReserve={reserve} onClose={() => {}} />,
    );
    expect(screen.getByRole('group', { name: '성 안 자리 4칸, 빈 터 3칸' })).toBeTruthy();
    expect(container.querySelector('[data-slot="-0.5,-0.5"]')?.getAttribute('data-building')).toBe('market');
    expect(hrefs(container).some((href) => href.includes('facilities/icons/market'))).toBe(true);
    // 처음에는 첫 빈 자리를 고른다.
    expect(screen.getByRole('button', { name: '성 안 -0.5,0.5 빈 터' }).getAttribute('aria-pressed')).toBe('true');
    const list = screen.getByRole('list', { name: '성 안에 지을 수 있는 건물' });
    expect(list.querySelectorAll('li')).toHaveLength(2);
    expect(screen.getByText('대 이상 성에만 지을 수 있습니다.')).toBeTruthy();
    expect(screen.getByText('금 300, 목재 30, 2달')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^시장\s*금/ }));
    fireEvent.click(screen.getByRole('button', { name: '예턴에 넣기' }));
    expect(reserve).toHaveBeenCalledWith({ commandKey: 'build', args: { slotId: '-0.5,0.5', building: 'market' } });
    // 지은 자리를 고르면 철거를 보인다.
    fireEvent.click(screen.getByRole('button', { name: '성 안 -0.5,-0.5 시장' }));
    expect(screen.getByRole('button', { name: '철거 예턴에 넣기' })).toBeTruthy();
  });
});

describe('물건 그림', () => {
  it('승인 목록에 있는 그림만 CSS 변수로 만든다', () => {
    const vars = kitVariables();
    for (const name of ['leather', 'panel-bg', 'band', 'row']) {
      const listed = hasPublicImage(`apps/web/src/art/ui/gold/${name}.webp`);
      expect(Boolean(vars[`--kit-${name}`])).toBe(listed);
    }
  });
});
