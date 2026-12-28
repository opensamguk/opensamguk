import type { TurnEditorStatus } from './TurnEditor';

// 예턴 단추에 붙이는 상태 (T4-97 U2). 편집기가 알린 값만 옮기며 저장은 편집기에서만 한다.
export function turnStatusText(status: TurnEditorStatus): string {
  const behind = 'behind' in status && status.behind ? ', 다른 곳에서 바뀜' : '';
  switch (status.kind) {
    case 'loading':
      return '예턴을 불러오는 중';
    case 'error':
      return '예턴을 불러오지 못했습니다';
    case 'authLost':
      return '다시 로그인해야 저장할 수 있습니다';
    case 'readOnly':
      return '읽기 전용 예턴';
    case 'ended':
      return '끝난 판이라 예턴을 바꿀 수 없습니다';
    case 'conflict':
      return `다른 곳에서 바뀐 예턴과 겹침: 보관한 편집 ${status.edits}건`;
    case 'saving':
      return '저장하는 중';
    case 'unsaved':
      return `저장하지 않은 편집 ${status.edits}건${behind}`;
    case 'saved':
      return `저장된 목록${behind}`;
  }
}

/** 단추에 얹는 짧은 표. 손볼 일이 있을 때만 보인다. */
export function turnStatusBadge(status: TurnEditorStatus): string | null {
  if (status.kind === 'unsaved') return String(status.edits);
  if (status.kind === 'saving') return '…';
  if (status.kind === 'conflict' || status.kind === 'error' || status.kind === 'authLost') return '!';
  return null;
}
