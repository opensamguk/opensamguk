// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CityLore } from './CityLore';
import { loadLore } from './loreData';
import { LoreBook } from './LorePage';
import { factText, findPerson, findSite, initialOf, matches, parseLoreSearch } from './loreView';

afterEach(cleanup);
// jsdom에는 창 스크롤이 없다.
window.scrollTo = vi.fn() as typeof window.scrollTo;

function open(path: string) {
  const root = createRootRoute();
  const lore = createRoute({
    getParentRoute: () => root,
    path: '/w/$worldId/lore',
    validateSearch: parseLoreSearch,
    component: () => {
      const { tab, name } = lore.useSearch();
      return <LoreBook worldId="w1" tab={tab} name={name} />;
    },
  });
  const city = createRoute({
    getParentRoute: () => root,
    path: '/city',
    component: () => <CityLore worldId="w1" cityName="낙양" />,
  });
  const router = createRouter({
    routeTree: root.addChildren([lore, city]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
}
const wait = { timeout: 10_000 };

describe('사료집의 순수 함수 (D-120)', () => {
  it('주소의 갈래와 이름을 가려 읽는다', () => {
    expect(parseLoreSearch({ tab: 'places', name: ' 낙양 ' })).toEqual({ tab: 'places', name: '낙양' });
    expect(parseLoreSearch({ tab: 'years', name: '낙양' })).toEqual({ tab: 'years' });
    expect(parseLoreSearch({ tab: '없음', name: 3 })).toEqual({ tab: 'people' });
  });
  it('첫 글자와 띄어쓰기 없는 찾기', () => {
    expect(['조조', '까치', '유비', 'A'].map(initialOf)).toEqual(['ㅈ', 'ㄱ', 'ㅇ', '']);
    expect(matches('적벽 대전', '적벽대전')).toBe(true);
    expect(matches('적벽', undefined, '관도')).toBe(false);
  });
  it('괄호가 다른 이름도 찾고, 같은 이름이 여럿이면 모두 준다', async () => {
    const people = await loadLore('people');
    expect(findPerson(people, '제갈량')).toEqual(['제갈량']);
    expect(findPerson(people, '왕윤').length).toBeGreaterThan(0);
    expect(findPerson(people, '없는장수')).toEqual([]);
    const sites = await loadLore('sites');
    expect(findSite(sites, '허창')?.[1].name).toBe('허');
  });
  it('소개가 없으면 표의 사실로 문장을 만든다', () => {
    const base = { birth: 170, death: 220 };
    expect(factText('노육', { ...base, home: '탁군 탁현', courtesy: '자가', served: ['조비', '조예'] })).toBe(
      '노육은 탁군 탁현 사람이다. 자는 자가라고 했다. 역사 시나리오에서는 조비, 조예 순서로 여러 세력에 나온다.',
    );
    expect(factText('유초(劉劭)', base)).toBe('유초는 이름과 생몰년만 전한다.');
  });
});

describe('사료집 화면 (D-120)', () => {
  it('인물 글과 사건을 보이고, 한자 괄호를 뺀다', async () => {
    open(`/w/w1/lore?tab=people&name=${encodeURIComponent('장비(張飛)')}`);
    const article = await screen.findByText('나오는 사건', {}, wait);
    const person = article.closest('article')!;
    expect(person.textContent).toContain('의형제 (연의)');
    expect(person.textContent).toContain('장판의 추격');
    expect(document.body.textContent).not.toMatch(/\([一-鿿]+\)/u);
  });
  it('직접 만든 장수는 사료가 없다고 알린다', async () => {
    open(`/w/w1/lore?tab=people&name=${encodeURIComponent('없는장수')}`);
    expect(await screen.findByText('없는장수의 사료가 없습니다', {}, wait)).toBeTruthy();
  });
  it('도시 글에 명승을 붙이고 출처를 바깥 창으로 연다', async () => {
    open(`/w/w1/lore?tab=places&name=${encodeURIComponent('낙양')}`);
    const heading = await screen.findByText(/^명승 \d+곳$/, {}, wait);
    const link = within(heading.closest('article')!).getAllByRole('link')[0]!;
    expect(link.getAttribute('href')).toMatch(/^https:/);
    expect(link.getAttribute('rel')).toBe('noreferrer');
  });
  it('찾기는 모든 갈래를 함께 보고, 갈래를 누르면 닫힌다', async () => {
    open('/w/w1/lore?tab=years');
    fireEvent.change(await screen.findByRole('searchbox', {}, wait), { target: { value: '적벽' } });
    expect(await screen.findByRole('heading', { name: /^사건 \d+개$/ }, wait)).toBeTruthy();
    expect(screen.getByRole('heading', { name: /^연표 \d+줄$/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: '용어와 사건' }));
    expect(await screen.findByRole('button', { name: '사건' }, wait)).toBeTruthy();
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
  });
  it('도시 화면의 사료 칸은 사료집으로 이어진다', async () => {
    open('/city');
    const link = await screen.findByRole('link', { name: '사료집에서 보기' }, wait);
    expect(decodeURIComponent(link.getAttribute('href')!)).toBe('/w/w1/lore?tab=places&name=낙양');
  });
});
