import { expect, test } from '@playwright/test';

// AC-INT-31-6: 로그인하지 않고 컴퓨터를 상대로 야전과 공성을 끝까지 한다. 장면은 건너뛸 수 있다.
for (const { title, side } of [
  { title: '계교 전투', side: '공격' },
  { title: '낙양 선양성문 전투', side: '수비' },
]) {
  test(`연습장: ${title}, ${side}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/practice');
    await page.getByRole('button', { name: new RegExp(title) }).click();
    await page.getByRole('button', { name: new RegExp(`^${side}`) }).click();
    await page.getByRole('button', { name: '출진' }).click();
    await expect(page.getByRole('list', { name: '부장의 진언' }).getByRole('listitem')).toHaveCount(3);

    const hand = page.getByRole('region', { name: /이번 전법|전투 중|싸움이 끝났습니다/ });
    const again = page.getByRole('button', { name: '다시 싸우기' });
    for (let round = 1; round <= 6 && !(await again.isVisible()); round++) {
      await hand.getByRole('button', { name: /유리:/, disabled: false }).first().click();
      await page.getByRole('button', { name: '장면 넘기기' }).click();
    }
    await expect(page.getByRole('heading', { name: /이겼습니다|졌습니다/ })).toBeFocused();
    await again.click();
    await expect(page.getByRole('heading', { name: '이번 전법' })).toBeVisible();
    expect(errors).toEqual([]);
  });
}
