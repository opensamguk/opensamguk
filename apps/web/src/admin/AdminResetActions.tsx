import { useBlocker, useRouter } from '@tanstack/react-router';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { publicFailure, retryAfterSeconds } from '../auth/credentials';
import { useTRPCClient } from '../trpc';
import {
  canReset,
  resetConfirmation,
  resetRejections,
  resetWorldStamp,
  ownResetReply,
  type ResetCommand,
  type ResetReply,
  type ResetWorld,
} from './adminResetModel';
import styles from './AdminPages.module.css';

const states = { PREOPEN: '개장 전', RUNNING: '진행 중', PAUSED: '일시정지', ENDED: '종료' } as const;
const time = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'medium' });
type Phase = 'idle' | 'unknown' | 'pending' | 'limited' | 'notAccepted' | 'terminal';

export function AdminResetActions({
  viewerId,
  worlds,
  disabled,
  onAcquire,
  onRelease,
  onClear,
}: {
  viewerId: string;
  worlds: ResetWorld[] | null;
  disabled: boolean;
  onAcquire: () => boolean;
  onRelease: () => void;
  onClear: () => void;
}) {
  const client = useTRPCClient(),
    router = useRouter();
  const [worldId, setWorldId] = useState(''),
    [refreshed, setRefreshed] = useState<ResetWorld | null>(null),
    [name, setName] = useState(''),
    [reason, setReason] = useState(''),
    [seed, setSeed] = useState(''),
    [checked, setChecked] = useState(false),
    [open, setOpen] = useState(false),
    [fresh, setFresh] = useState(true),
    [sending, setSending] = useState(false),
    [command, setCommand] = useState<ResetCommand | null>(null),
    [reply, setReply] = useState<ResetReply | null>(null),
    [phase, setPhase] = useState<Phase>('idle'),
    [error, setError] = useState<string | null>(null),
    [retryAt, setRetryAt] = useState<number | null>(null),
    [now, setNow] = useState(Date.now);
  const generation = useRef(0),
    mounted = useRef(true),
    busy = useRef(false),
    active = useRef<AbortController | null>(null),
    dialog = useRef<HTMLDialogElement>(null),
    opener = useRef<HTMLButtonElement>(null),
    selector = useRef<HTMLSelectElement>(null),
    restoreFocus = useRef(false);
  const listed = worlds?.find((item) => item.id === worldId),
    world = refreshed ?? listed,
    stamp = world ? resetWorldStamp(world) : null,
    unresolved = command !== null && ['unknown', 'pending'].includes(phase),
    blocked = sending || unresolved,
    remaining = retryAt === null ? 0 : Math.max(0, Math.ceil((retryAt - now) / 1000));
  useLayoutEffect(() => {
    setName('');
    setChecked(false);
  }, [stamp, viewerId]);
  useLayoutEffect(() => {
    if (dialog.current && open && fresh && !dialog.current.open) dialog.current.showModal();
    if (dialog.current?.open && (!open || !fresh)) dialog.current.close();
    if (!open && fresh && restoreFocus.current) {
      restoreFocus.current = false;
      if (opener.current && !opener.current.disabled) opener.current.focus();
      else selector.current?.focus();
    }
  }, [open, fresh]);
  useEffect(() => {
    mounted.current = true;
    const invalidate = () => {
      generation.current++;
      active.current?.abort();
      setFresh(false);
      setReply(null);
      setRefreshed(null);
      setWorldId('');
      setName('');
      setReason('');
      setSeed('');
      setChecked(false);
      setError(null);
      setOpen(false);
    };
    for (const event of ['focus', 'blur', 'online', 'offline']) window.addEventListener(event, invalidate);
    document.addEventListener('visibilitychange', invalidate);
    return () => {
      mounted.current = false;
      generation.current++;
      active.current?.abort();
      for (const event of ['focus', 'blur', 'online', 'offline']) window.removeEventListener(event, invalidate);
      document.removeEventListener('visibilitychange', invalidate);
    };
  }, [viewerId]);
  useEffect(() => {
    if (!open && !sending && !unresolved) onRelease();
  }, [open, sending, unresolved, onRelease]);
  useEffect(() => {
    if (retryAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [retryAt]);
  useBlocker({
    disabled: !blocked,
    enableBeforeUnload: blocked,
    shouldBlockFn: ({ next }) => {
      if (['/login', '/verify-email', '/legal/agree'].includes(next.pathname)) return false;
      setError('앞서 보낸 초기화 요청의 결과부터 봐 주세요.');
      return true;
    },
  });

  function clearDraft() {
    setName('');
    setReason('');
    setSeed('');
    setChecked(false);
    setWorldId('');
    setRefreshed(null);
  }
  function denied() {
    setFresh(false);
    setReply(null);
    clearDraft();
    setOpen(false);
    onClear();
    setError('지금 계정과 관리자 권한을 다시 봐 주세요. 이미 들어간 초기화 요청은 취소되지 않습니다.');
    void router.invalidate();
  }
  function close() {
    if (busy.current || unresolved) return;
    restoreFocus.current = true;
    setOpen(false);
    setCommand(null);
    setReply(null);
    setPhase('idle');
    setRetryAt(null);
    setError(null);
    clearDraft();
    onClear();
    onRelease();
  }
  // 각 read/write/body를 같은 신호와 전체30초 기한에 묶는다. abort는 이미 접수된 입력의 취소가 아니다.
  async function operation(work: (signal: AbortSignal, own: number) => Promise<void>) {
    if (busy.current || disabled) return;
    busy.current = true;
    setSending(true);
    setError(null);
    const controller = new AbortController(),
      own = generation.current;
    active.current = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      const stop = () => reject(new Error('초기화 요청 확인이 중단됐습니다.'));
      controller.signal.addEventListener('abort', stop, { once: true });
      timer = setTimeout(() => controller.abort(), 30_000);
    });
    try {
      await Promise.race([work(controller.signal, own), deadline]);
    } catch {
      if (mounted.current && generation.current === own)
        setError('제시간에 답을 받지 못했습니다. 요청이 들어갔는지 모르면 같은 요청의 결과만 보세요.');
    } finally {
      clearTimeout(timer);
      if (active.current === controller) active.current = null;
      busy.current = false;
      if (mounted.current) setSending(false);
    }
  }
  function current(own: number, signal: AbortSignal) {
    return mounted.current && generation.current === own && !signal.aborted;
  }
  async function identify(signal: AbortSignal, own: number) {
    const before = await client.auth.me.query(undefined, { signal });
    if (!current(own, signal)) return false;
    if (before.user?.id !== viewerId) {
      denied();
      return false;
    }
    // 이 둘은 같은 HTTP batch에서 현재 쿠키의 계정과 권한을 확인한다.
    const [identity] = await Promise.all([
      client.auth.me.query(undefined, { signal }),
      client.admin.whoami.query(undefined, { signal }),
    ]);
    if (!current(own, signal)) return false;
    if (identity.user?.id !== viewerId) {
      denied();
      return false;
    }
    return true;
  }
  async function freshBoard(signal: AbortSignal, own: number) {
    if (!(await identify(signal, own))) return null;
    const [identity, , values] = await Promise.all([
      client.auth.me.query(undefined, { signal }),
      client.admin.whoami.query(undefined, { signal }),
      client.admin.world.list.query(undefined, { signal }),
    ]);
    if (!current(own, signal)) return null;
    if (identity.user?.id !== viewerId) {
      denied();
      return null;
    }
    return values;
  }
  async function openDialog() {
    if (!world || !canReset(world) || !onAcquire()) return;
    const selected = world.id;
    await operation(async (signal, own) => {
      try {
        const values = await freshBoard(signal, own);
        if (!values) return;
        const latest = values.find((item) => item.id === selected);
        const last = await client.auth.me.query(undefined, { signal });
        if (!current(own, signal)) return;
        if (last.user?.id !== viewerId) {
          denied();
          return;
        }
        if (!latest || !canReset(latest)) {
          setRefreshed(latest ?? null);
          setName('');
          setChecked(false);
          setError('지금 상태에서는 초기화할 수 없습니다. 월드를 다시 조회하세요.');
          return;
        }
        setRefreshed(latest);
        setOpen(true);
      } catch (value) {
        if (current(own, signal)) failure(value, false, false);
      }
    });
  }
  function failure(value: unknown, attempted: boolean, write: boolean) {
    const code = publicFailure(value)?.code;
    if (code === 'UNAUTHORIZED' || code === 'FORBIDDEN') {
      denied();
      return;
    }
    if (write && attempted && code === 'TOO_MANY_REQUESTS') {
      const seconds = retryAfterSeconds(value);
      setPhase('limited');
      setRetryAt(seconds === null ? null : Date.now() + seconds * 1000);
      setError(
        seconds === null
          ? '요청이 많습니다. 결과를 먼저 보세요. 언제 다시 보낼 수 있는지는 알 수 없습니다.'
          : '요청이 너무 많아 보내지 못했습니다. 남은 시간이 지나면 같은 요청을 직접 다시 보내세요.',
      );
      return;
    }
    if (write && attempted && code && ['BAD_REQUEST', 'CONFLICT', 'NOT_FOUND'].includes(code)) {
      setPhase('notAccepted');
      setError('이 내용으로는 보내지 못했습니다. 닫은 뒤 월드를 다시 조회하세요.');
      return;
    }
    setError(
      !attempted
        ? '계정과 월드 상태를 알 수 없어 보내지 않았습니다. 다시 확인해 주세요.'
        : '결과를 알 수 없습니다. 같은 요청의 결과를 직접 열어 보세요. 결과가 나오지 않아도 요청이 안 들어갔다는 뜻은 아닙니다.',
    );
  }
  async function recover() {
    await operation(async (signal, own) => {
      try {
        if (!(await identify(signal, own))) return;
        const last = await client.auth.me.query(undefined, { signal });
        if (!current(own, signal)) return;
        if (last.user?.id !== viewerId) {
          denied();
          return;
        }
        setFresh(true);
        if (command && onAcquire()) setOpen(true);
      } catch (value) {
        if (current(own, signal)) failure(value, false, false);
      }
    });
  }
  async function send(value: ResetCommand, write: boolean) {
    if (!fresh || (write && phase === 'limited' && (retryAt === null || Date.now() < retryAt))) return;
    await operation(async (signal, own) => {
      let attempted = false;
      try {
        if (write && !command) {
          const values = await freshBoard(signal, own);
          if (!values) return;
          const latest = values.find((item) => item.id === value.input.worldId);
          if (!latest || resetWorldStamp(latest) !== resetWorldStamp(value.world)) {
            setName('');
            setChecked(false);
            setRefreshed(latest ?? null);
            if (!latest) {
              setWorldId('');
              setOpen(false);
              onClear();
            }
            setError('월드 상태가 달라졌습니다. 새 내용을 보고 이름을 다시 입력하세요.');
            return;
          }
        } else if (!(await identify(signal, own))) return;
        const last = await client.auth.me.query(undefined, { signal });
        if (!current(own, signal)) return;
        if (last.user?.id !== viewerId) {
          denied();
          return;
        }
        // 마지막 me 이후 await 없이 기대UUID를 포함한 실제 요청을 만든다.
        attempted = true;
        if (write) {
          setCommand(value);
          setPhase('unknown');
          setReply(null);
          setRetryAt(null);
        }
        const request = write
          ? client.admin.world.requestReset.mutate(value.input, { signal })
          : client.admin.world.resetRequest.query(
              {
                expectedUserId: value.input.expectedUserId,
                worldId: value.input.worldId,
                idempotencyKey: value.input.idempotencyKey,
              },
              { signal },
            );
        const result = await request;
        if (!(await identify(signal, own))) return;
        const after = await client.auth.me.query(undefined, { signal });
        if (!current(own, signal)) return;
        if (after.user?.id !== viewerId) {
          denied();
          return;
        }
        if (!ownResetReply(result, value)) {
          setError('돌아온 답의 계정, 월드, 요청 번호가 다릅니다. 지금 요청의 결과를 다시 보세요.');
          return;
        }
        setReply(result);
        setPhase(result.status === 'PENDING' ? 'pending' : 'terminal');
      } catch (value) {
        if (current(own, signal)) failure(value, attempted, write);
      }
    });
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current || command || !fresh || !world || !resetConfirmation(world, name, reason, checked, seed)) return;
    const value: ResetCommand = Object.freeze({
      world: Object.freeze({ ...world }),
      input: Object.freeze({
        expectedUserId: viewerId,
        worldId: world.id,
        idempotencyKey: crypto.randomUUID(),
        confirmName: world.name,
        expectedRevision: world.clockRevision,
        reason: reason.trim(),
        ...(seed === '' ? {} : { seed }),
      }),
    });
    void send(value, true);
  }
  return (
    <section className={styles.sanctionActions} aria-label="월드 초기화 조치">
      <h3>월드 초기화</h3>
      {!fresh ? (
        <>
          <p>
            이어가려면 지금 계정과 관리자 권한을 확인하세요. 이미 들어간 초기화 요청은 로그아웃해도 취소되지 않습니다.
          </p>
          <button type="button" disabled={sending || disabled} onClick={() => void recover()}>
            초기화 계정과 권한 다시 확인
          </button>
        </>
      ) : (
        <>
          <label htmlFor="reset-world">초기화할 월드</label>
          <select
            ref={selector}
            id="reset-world"
            value={worldId}
            disabled={sending || open || command !== null || disabled}
            onChange={(event) => {
              setWorldId(event.target.value);
              setRefreshed(null);
              setName('');
              setChecked(false);
            }}
          >
            <option value="">먼저 월드를 조회하고 선택하세요</option>
            {worlds?.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}, {states[item.status]}, {item.id}
              </option>
            ))}
          </select>
          {world && !canReset(world) ? (
            <p>처음부터 형식 3으로 만든 일시정지 월드만 초기화할 수 있습니다. 시계 조치가 필요하면 따로 하세요.</p>
          ) : null}
          <button
            ref={opener}
            type="button"
            disabled={disabled || sending || !canReset(world) || command !== null}
            onClick={() => void openDialog()}
          >
            월드 초기화 확인
          </button>
        </>
      )}
      <dialog
        ref={dialog}
        className={styles.endDialog}
        aria-labelledby="reset-heading"
        onCancel={(event) => {
          event.preventDefault();
          if (!blocked) close();
        }}
      >
        <h3 id="reset-heading">월드 초기화 확인</h3>
        {fresh ? (
          command ? (
            <>
              <p>대상 {command.world.name}</p>
              <p>
                월드 UUID <code>{command.input.worldId}</code>
              </p>
              <p>사유 {command.input.reason}</p>
              <p>
                선택 시드 <code>{command.input.seed ?? '요청이 처음 들어올 때 서버가 한 번 정함'}</code>
              </p>
              <p>
                요청 번호 <code>{command.input.idempotencyKey}</code>
              </p>
              <p>한번 들어간 요청은 취소할 수 없습니다. 원본 월드와 기존 기록은 남기고 새 월드를 만듭니다.</p>
              {phase === 'unknown' ? (
                <p role="status">요청이 들어갔는지 알 수 없음, 같은 요청의 결과를 직접 열어 보세요.</p>
              ) : null}
              {reply?.status === 'PENDING' ? <p role="status">요청을 받음, 엔진 적용을 기다리는 중</p> : null}
              {reply?.status === 'APPLIED' && reply.result && 'after' in reply.result ? (
                <div role="status">
                  <p>초기화 적용 완료, 원본 종료, 새 월드 개장 전</p>
                  <p>
                    적용 시각 (한국){' '}
                    <time dateTime={reply.result.at} title={reply.result.at}>
                      {time.format(new Date(reply.result.at))}
                    </time>
                  </p>
                  <p>
                    tick {reply.tick}, sequence {reply.sequence}, 시계 revision {reply.result.after.revision}
                  </p>
                  <p>새 월드는 개장 전(PREOPEN) 상태입니다. 시작은 따로 해야 합니다.</p>
                  <p>사람 장수와 소속, 30칸 예약은 복사하지 않았습니다.</p>
                  <p>
                    확정 시드 <code>{reply.result.effectiveSeed}</code>
                  </p>
                  <a className={styles.resetTargetLink} href={`/w/${reply.result.newWorldId}`}>
                    새 월드 열기
                  </a>
                </div>
              ) : null}
              {reply?.status === 'REJECTED' && reply.result && 'code' in reply.result ? (
                <p role="status">적용하지 않음: {resetRejections[reply.result.code]}</p>
              ) : null}
              {(phase !== 'terminal' && phase !== 'notAccepted') || !reply ? (
                <button type="button" disabled={sending || remaining > 0} onClick={() => void send(command, false)}>
                  초기화 요청 결과 보기
                </button>
              ) : null}
              {phase === 'limited' && retryAt !== null ? (
                <button type="button" disabled={sending || remaining > 0} onClick={() => void send(command, true)}>
                  같은 초기화 요청 다시 보내기
                </button>
              ) : null}
              {!blocked ? (
                <button type="button" disabled={sending} onClick={close}>
                  닫고 새로 조회
                </button>
              ) : null}
            </>
          ) : world ? (
            <form className={styles.noticeForm} onSubmit={submit}>
              <p className={styles.noticeBody}>{world.name}</p>
              <p>
                월드 UUID <code>{world.id}</code>
              </p>
              <p>
                {states[world.status]}, 시계 revision {world.clockRevision}, 사람 장수 {world.humanGenerals}명
              </p>
              <p>
                초기화는 되돌릴 수 없습니다. 원본을 종료하고 원래 생성 자료로 개장 전 월드를 새로 만듭니다. 원본 기록은
                남지만 사람 장수와 소속, 30칸 예약은 새 월드로 복사하지 않습니다.
              </p>
              {world.humanGenerals > 0 ? (
                <p>
                  <strong>사람 장수가 있는 운영 월드의 초기화에는 소유자 승인이 필요합니다.</strong>
                </p>
              ) : null}
              <p>
                아래 확인란은 소유자의 승인을 대신하지 않고 승인 기록도 만들지 않습니다. 사유에 개인정보를 적지 마세요.
              </p>
              <label htmlFor="reset-name">지금 월드 이름을 그대로 입력</label>
              <input
                id="reset-name"
                autoComplete="off"
                value={name}
                disabled={sending}
                onChange={(event) => {
                  setName(event.target.value);
                  setChecked(false);
                }}
              />
              <label htmlFor="reset-reason">초기화 사유 (1~200자)</label>
              <textarea
                id="reset-reason"
                value={reason}
                maxLength={200}
                disabled={sending}
                onChange={(event) => {
                  setReason(event.target.value);
                  setChecked(false);
                }}
              />
              <label htmlFor="reset-seed">새 시드 (선택, 비우면 서버가 한 번 정함)</label>
              <input
                id="reset-seed"
                autoComplete="off"
                value={seed}
                disabled={sending}
                onChange={(event) => {
                  setSeed(event.target.value);
                  setChecked(false);
                }}
              />
              <p>
                시드는 공백과 대소문자까지 입력한 그대로 씁니다. 결과를 모르거나 기다리는 동안에는 시드를 바꾸거나 새
                번호로 보내지 마세요.
              </p>
              <label htmlFor="reset-confirm">
                <input
                  id="reset-confirm"
                  type="checkbox"
                  checked={checked}
                  disabled={sending}
                  onChange={(event) => setChecked(event.target.checked)}
                />
                대상, 상태, 사유와 초기화의 영향을 확인했습니다.
              </label>
              <button type="submit" disabled={sending || !resetConfirmation(world, name, reason, checked, seed)}>
                월드 초기화 요청 확정
              </button>
              <button type="button" disabled={sending} onClick={close}>
                취소
              </button>
            </form>
          ) : null
        ) : null}
        {sending ? <p role="status">현재 계정과 권한, 초기화 요청을 확인하고 있습니다…</p> : null}
        {remaining > 0 ? <p role="status">{remaining}초 뒤에 같은 요청을 다시 보내세요.</p> : null}
        {error && fresh ? <p role="alert">{error}</p> : null}
      </dialog>
      {sending && !open ? <p role="status">현재 계정과 권한, 월드를 확인하고 있습니다…</p> : null}
      {!open && error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
