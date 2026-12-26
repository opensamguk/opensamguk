import { displayName } from '../game/names';
import type { CSSProperties } from 'react';
import { pigmentHex, readableTextColor } from './color';
import styles from './NationBadge.module.css';

// 국가색은 이름표와 지도에만 쓴다 (UI 지침 원칙 3).
// 나라 이름은 그 나라 색을 칠한 표에 적는다(D-122).
// 자료의 색은 순색이라 물감 색으로 가라앉혀 쓴다. 글자색은 실제로 칠한 색에 맞춰 고른다.

/** 이름이 없는 땅(공백지, 재야)은 옅은 바탕에 흐린 글자로 둔다. */
const NONE_COLOR = '#cfc6b4';

export function NationBadge({ name, color }: { name: string; color: string | null }) {
  const tint = color === null ? NONE_COLOR : pigmentHex(color);
  return (
    <span
      className={styles.badge}
      data-none={color === null ? 'true' : undefined}
      style={{ '--nation': tint, color: readableTextColor(tint) } as CSSProperties}
    >
      {displayName(name)}
    </span>
  );
}
