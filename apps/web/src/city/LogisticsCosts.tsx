import { useId, useState } from 'react';
import {
  formatCount,
  GOOD_LABEL,
  LOGISTICS_GOODS,
  type LogisticsGood,
  type OwnLogisticsBoard,
} from '../queries/logistics';
import { marketGold, recruitPreview, RECRUIT_PREVIEW_MAX, shortGoods } from './costPreview';
import styles from './logistics.module.css';

// 모병·투자 재화 비용 (T4-93). 비용만 미리 보며 명령을 넣거나 실행하지 않는다. 명령은 예턴에서 넣는다.
// 입력은 이 칸 안에만 두어 일반 재조회로 board가 바뀌어도 지워지지 않는다.
const goodsText = (goods: Record<LogisticsGood, number>) =>
  LOGISTICS_GOODS.filter(([good]) => goods[good] > 0)
    .map(([good, label]) => `${label} ${formatCount(goods[good])}`)
    .join(', ') || '없음';

function Short({
  items,
  gold,
  subject,
  own = false,
}: {
  items: ReturnType<typeof shortGoods>;
  gold: number;
  subject: string;
  own?: boolean;
}) {
  if (!items.length) return null;
  return (
    <p className={styles.warning} role="note">
      지금 재고로는 {items.map(({ good, missing }) => `${GOOD_LABEL[good]} ${formatCount(missing)}`).join(', ')}이
      모자랍니다. 모자란 만큼은 도시 금 {formatCount(gold)}으로 사서 씁니다. 도시 금까지 모자라면{' '}
      {own ? '명령한 장수의 개인 금으로 보태고 그래도 모자라면 ' : ''}
      {subject} 실패합니다.
    </p>
  );
}

export function LogisticsCosts({ board }: { board: OwnLogisticsBoard }) {
  const [unit, setUnit] = useState('');
  const [people, setPeople] = useState('');
  const id = useId();
  const preview = recruitPreview(board, unit, people);
  const market = (cost: Record<LogisticsGood, number>) => marketGold(board, cost);
  const { wall, defence } = board.costs.build;
  return (
    <details className={styles.costs}>
      <summary>모병과 투자 재화 비용</summary>
      <div className={styles.costBody}>
        <p className={styles.note}>
          모병과 징병, 성벽 투자와 수비 투자에는 이 도시의 철, 목재, 말이 듭니다. 명령은 예턴에서 넣습니다.
        </p>
        {board.recruitUnits.length ? (
          <div className={styles.form}>
            <div className={styles.goods}>
              <label>
                병종
                <select value={unit} onChange={(e) => setUnit(e.target.value)}>
                  <option value="">병종을 고르세요</option>
                  {board.recruitUnits.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                모집 인원 (1~{formatCount(RECRUIT_PREVIEW_MAX)})
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={RECRUIT_PREVIEW_MAX}
                  step={1}
                  value={people}
                  aria-describedby={`${id}-rule`}
                  onChange={(e) => setPeople(e.target.value)}
                />
              </label>
            </div>
            {preview.kind === 'invalid' ? (
              <p className={styles.warning} role="note">
                모집 인원은 1부터 {formatCount(RECRUIT_PREVIEW_MAX)}까지의 정수로 넣으세요.
              </p>
            ) : preview.kind === 'unknown' ? (
              <p className={styles.warning} role="note">
                이 병종에 드는 재화를 알 수 없습니다.
              </p>
            ) : preview.kind === 'ready' ? (
              <>
                <dl className={styles.preview} aria-label="모병 예상 소비">
                  <dt>100명당</dt>
                  <dd>{goodsText(preview.per100)}</dd>
                  <dt>예상 소비</dt>
                  <dd>{goodsText(preview.cost)}</dd>
                </dl>
                <Short items={preview.short} gold={market(preview.cost)} subject="그 명령은" own />
              </>
            ) : null}
            <p id={`${id}-rule`} className={styles.note}>
              100명 단위로 올려 계산합니다. 실제 비용은 명령을 실행할 때의 모집 인원과 도시 재고에 따라 달라집니다.
            </p>
          </div>
        ) : (
          <p className={styles.note}>이 월드에는 모집할 수 있는 병종이 없습니다.</p>
        )}
        <dl className={styles.preview} aria-label="투자 1회에 성공하면 드는 비용">
          <dt>성벽 투자 1회</dt>
          <dd>{goodsText(wall)}</dd>
          <dt>수비 투자 1회</dt>
          <dd>{goodsText(defence)}</dd>
        </dl>
        <Short items={shortGoods(board.resources, wall)} gold={market(wall)} subject="성벽 투자는" />
        <Short items={shortGoods(board.resources, defence)} gold={market(defence)} subject="수비 투자는" />
        <p className={styles.note}>
          투자에 성공했을 때만 비용이 빠집니다. 실제 비용은 그때의 도시 재고에 따라 달라집니다.
        </p>
      </div>
    </details>
  );
}
