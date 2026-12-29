// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useSharedState } from './sharedState';

let root: Root;
let box: HTMLDivElement;
const storage = new Map<string, number>();

function Counter({ name, id }: { name: string; id: string }) {
  const [value, setValue] = useSharedState<number>(
    name,
    () => storage.get(name) ?? 0,
    (next) => void storage.set(name, next),
  );
  return (
    <button id={id} type="button" onClick={() => setValue((old) => old + 1)}>
      {value}
    </button>
  );
}

const button = (id: string) => box.querySelector<HTMLButtonElement>(`#${id}`)!;
const press = (id: string) => act(() => button(id).click());

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  storage.clear();
  box = document.createElement('div');
  document.body.append(box);
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

it('같은 키를 쓰는 두 부품은 어느 쪽에서 고쳐도 같은 값을 보이고 저장소에 남긴다', () => {
  act(() =>
    root.render(
      <>
        <Counter name="draft" id="stage" />
        <Counter name="draft" id="page" />
        <Counter name="other" id="other" />
      </>,
    ),
  );
  press('page');
  press('stage');
  expect(button('stage').textContent).toBe('2');
  expect(button('page').textContent).toBe('2');
  expect(button('other').textContent).toBe('0');
  expect(storage.get('draft')).toBe(2);
});

it('나중에 뜬 부품은 지금 값에서 이어 가고, 모두 사라지면 다음에는 저장소에서 다시 읽는다', () => {
  act(() => root.render(<Counter name="draft" id="stage" />));
  press('stage');
  act(() =>
    root.render(
      <>
        <Counter name="draft" id="stage" />
        <Counter key="page" name="draft" id="page" />
      </>,
    ),
  );
  expect(button('page').textContent).toBe('1');
  act(() => root.render(null));
  storage.set('draft', 7);
  act(() => root.render(<Counter name="draft" id="stage" />));
  expect(button('stage').textContent).toBe('7');
});
