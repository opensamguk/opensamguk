import { useId, useState, type FormEvent } from 'react';
import { useTRPCClient } from '../trpc';
import { serverMessage } from '../turns/apiError';
import styles from './AdminPages.module.css';

const time = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', timeStyle: 'short' });

/** 비밀번호를 잊은 사람에게 전할 링크를 만든다 (D-130). 메일은 운영자가 직접 보낸다. */
export function AdminPasswordReset({
  viewerId,
  target,
}: {
  viewerId: string;
  target: { userId: string; email: string } | null;
}) {
  const client = useTRPCClient();
  const id = useId();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 창을 옮기면 사용자 상세는 지워진다. 링크는 메일에 붙여 넣을 때까지 남긴다.
  const [issued, setIssued] = useState<{ email: string; link: string; expiresAt: string } | null>(null);
  async function issue(event: FormEvent) {
    event.preventDefault();
    if (!target || busy) return;
    setBusy(true);
    setError(null);
    setIssued(null);
    try {
      const made = await client.admin.user.issuePasswordResetLink.mutate({
        expectedUserId: viewerId,
        userId: target.userId,
        reason: reason.trim(),
      });
      setIssued({ email: target.email, ...made });
      setReason('');
    } catch (failure) {
      setError(serverMessage(failure) ?? '답을 받지 못했습니다. 다시 만들면 앞서 만든 링크는 못 쓰게 됩니다.');
    } finally {
      setBusy(false);
    }
  }
  if (!target && !issued && !error) return null;
  return (
    <section aria-label="비밀번호 재설정 링크">
      <h3>비밀번호 재설정 링크</h3>
      <p>가입한 이메일 주소에서 온 요청인지 먼저 봅니다. 링크는 그 주소로만 보내세요.</p>
      {target ? (
        <form className={styles.form} onSubmit={(event) => void issue(event)}>
          <label htmlFor={id}>
            링크를 만드는 까닭
            <input id={id} maxLength={200} value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
          <button type="submit" disabled={busy || reason.trim() === ''}>
            {busy ? '만드는 중' : '링크 만들기'}
          </button>
        </form>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
      {issued ? (
        <>
          <p role="status">
            {issued.email} 계정의 링크입니다. {time.format(new Date(issued.expiresAt))}까지 한 번 쓸 수 있습니다.
          </p>
          <div className={styles.form}>
            <label htmlFor={id + '-link'}>
              재설정 링크
              <input id={id + '-link'} readOnly value={issued.link} onFocus={(event) => event.currentTarget.select()} />
            </label>
            <button type="button" onClick={() => setIssued(null)}>
              화면에서 지우기
            </button>
          </div>
        </>
      ) : null}
    </section>
  );
}
