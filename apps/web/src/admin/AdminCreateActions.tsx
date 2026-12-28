import { useBlocker, useRouter } from '@tanstack/react-router';
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useTRPCClient } from '../trpc';
import { publicFailure, retryAfterSeconds } from '../auth/credentials';
import { ErrorState, LoadingState } from '../ui/States';
import {
  createDraft,
  CreateDraftError,
  createFailurePhase,
  createPointer,
  changedFields,
  failureMessage,
  freezeCreation,
  initialCreateProfile,
  loadingLists,
  lockedFields,
  mergeVersionPages,
  ownCreateReply,
  resourceChoice,
  resourceFieldList,
  resourceFields,
  reviewCreation,
  versionLabel,
  type CreateCommand,
  type CreateDraft,
  type CreateOptions,
  type CreatePointer,
  type CreateReply,
  type CreateReview,
  type ResourceField,
  type VersionItem,
  type VersionLists,
} from './adminCreateModel';
import styles from './AdminCreateActions.module.css';

type Phase = 'idle' | 'unknown' | 'pending' | 'limited' | 'notAccepted' | 'done' | 'failed';
const expandedProfileHelp =
  '철, 목재, 말과 수송망, 장비, 황실과 봉신, 혼인, 월 출산, 계승, 기수 유산을 쓰는 확장 월드입니다.';
const resourceLabels = {
  scenarioKey: '시나리오 자원',
  mapKey: '지도 자원',
  unitSetKey: '병종 자원',
  statRulesKey: '능력치 자원',
  portraitMapKey: '초상 자원',
} as const;
const kindNames = {
  scenarioKey: '시나리오',
  mapKey: '지도',
  unitSetKey: '병종',
  statRulesKey: '능력치',
  portraitMapKey: '초상',
} as const;
export function AdminCreateActions({
  viewerId,
  disabled,
  onAcquire,
  onRelease,
  onClear,
}: {
  viewerId: string;
  disabled: boolean;
  onAcquire: () => boolean;
  onRelease: () => void;
  onClear: () => void;
}) {
  const client = useTRPCClient(),
    router = useRouter();
  const [expanded, setExpanded] = useState(false),
    [fresh, setFresh] = useState(false),
    [options, setOptions] = useState<CreateOptions | null>(null),
    [lists, setLists] = useState<VersionLists | null>(null),
    [draft, setDraft] = useState<CreateDraft>(createDraft),
    [review, setReview] = useState<CreateReview | null>(null),
    [open, setOpen] = useState(false),
    [checked, setChecked] = useState(false),
    [command, setCommand] = useState<CreateCommand | null>(null),
    [pointer, setPointer] = useState<CreatePointer | null>(null),
    [reply, setReply] = useState<CreateReply | null>(null),
    [phase, setPhase] = useState<Phase>('idle'),
    [sending, setSending] = useState(false),
    [error, setError] = useState<string | null>(null),
    [storageWarning, setStorageWarning] = useState(false),
    [recoveryBlocked, setRecoveryBlocked] = useState(false),
    [invalidField, setInvalidField] = useState<CreateDraftError['field'] | null>(null),
    [retryAt, setRetryAt] = useState<number | null>(null),
    [now, setNow] = useState(Date.now);
  const mounted = useRef(true),
    generation = useRef(0),
    busy = useRef(false),
    active = useRef<AbortController | null>(null),
    pointerRef = useRef<CreatePointer | null>(null),
    commandRef = useRef<CreateCommand | null>(null),
    writeCount = useRef(0),
    autoSeed = useRef(''),
    pointerLoaded = useRef(false),
    restoreFocus = useRef(false),
    dialog = useRef<HTMLDialogElement>(null),
    form = useRef<HTMLFormElement>(null),
    opener = useRef<HTMLButtonElement>(null),
    reviewButton = useRef<HTMLButtonElement>(null);
  const profile = options?.profiles.find((entry) => entry.id === draft.profileId),
    available = profile?.available ? profile : null,
    preset = available?.presets.find((entry) => entry.key === draft.presetKey),
    unresolved = pointer !== null && !['done', 'failed', 'notAccepted'].includes(phase),
    remaining = retryAt === null ? 0 : Math.max(0, Math.ceil((retryAt - now) / 1000)),
    storageKey = `opensamguk:admin-create:v1:${viewerId}`;
  useLayoutEffect(() => {
    if (open && fresh && dialog.current && !dialog.current.open) dialog.current.showModal();
    if ((!open || !fresh) && dialog.current?.open) dialog.current.close();
    if (!open && restoreFocus.current) {
      restoreFocus.current = false;
      (expanded ? reviewButton.current : opener.current)?.focus();
    }
  }, [open, fresh, expanded]);
  useEffect(() => {
    mounted.current = true;
    const invalidate = () => {
      generation.current++;
      active.current?.abort();
      setFresh(false);
      setOptions(null);
      setLists(null);
      setReview(null);
      setChecked(false);
      setOpen(false);
      setReply(null);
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
    if (retryAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [retryAt]);
  useBlocker({
    disabled: !sending && !unresolved,
    enableBeforeUnload: sending || unresolved,
    shouldBlockFn: ({ next }) => {
      if (['/login', '/verify-email', '/legal/agree'].includes(next.pathname)) return false;
      setError('앞서 보낸 생성 요청의 결과부터 봐 주세요.');
      return true;
    },
  });

  function current(own: number, signal: AbortSignal) {
    return mounted.current && generation.current === own && !signal.aborted;
  }
  function denied() {
    setFresh(false);
    setExpanded(false);
    setOpen(false);
    setOptions(null);
    setLists(null);
    setReview(null);
    setReply(null);
    setDraft(createDraft());
    setCommand(null);
    commandRef.current = null;
    setPointer(null);
    pointerRef.current = null;
    pointerLoaded.current = false;
    autoSeed.current = '';
    writeCount.current = 0;
    setChecked(false);
    setInvalidField(null);
    onClear();
    onRelease();
    setError('계정과 관리자 권한을 다시 봐 주세요. 이미 들어간 생성 요청은 취소되지 않습니다.');
    void router.invalidate();
  }
  async function identify(signal: AbortSignal, own: number) {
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
  async function settings(signal: AbortSignal, own: number) {
    const [identity, , value] = await Promise.all([
      client.auth.me.query(undefined, { signal }),
      client.admin.whoami.query(undefined, { signal }),
      client.admin.world.creationOptions.query({ expectedUserId: viewerId, expandedProfiles: true }, { signal }),
    ]);
    if (!current(own, signal)) return null;
    if (identity.user?.id !== viewerId || value.userId !== viewerId) {
      denied();
      return null;
    }
    setOptions(value);
    setDraft((old) => (old.profileId ? old : { ...old, profileId: initialCreateProfile(value) }));
    setFresh(true);
    return value;
  }
  // 칸마다 next가 null이 될 때까지 cursor로 이어 읽는다. 쪽 크기는 가정하지 않는다.
  async function readKind(field: ResourceField, signal: AbortSignal) {
    const pages: VersionItem[][] = [],
      seen = new Set<string>();
    let cursor: string | undefined;
    for (;;) {
      const page = await client.admin.world.creationVersions.query(
        { expectedUserId: viewerId, kind: resourceFields[field], ...(cursor === undefined ? {} : { cursor }) },
        { signal },
      );
      pages.push(page.items);
      if (page.next === null) return mergeVersionPages(pages);
      if (seen.has(page.next)) throw new Error('게시 목록을 끝까지 불러오지 못했습니다.');
      seen.add(page.next);
      cursor = page.next;
    }
  }
  async function loadVersions(signal: AbortSignal, own: number, fields: readonly ResourceField[]) {
    const results = await Promise.allSettled(fields.map((field) => readKind(field, signal)));
    if (!current(own, signal)) return;
    if (
      results.some(
        (result) =>
          result.status === 'rejected' &&
          ['UNAUTHORIZED', 'FORBIDDEN'].includes(publicFailure(result.reason)?.code ?? ''),
      )
    ) {
      denied();
      return;
    }
    setLists((old) => {
      const next = { ...(old ?? loadingLists()) };
      fields.forEach((field, index) => {
        const result = results[index]!;
        next[field] = result.status === 'fulfilled' ? { status: 'ready', items: result.value } : { status: 'error' };
      });
      return next;
    });
  }
  function retryVersions(field: ResourceField) {
    if (busy.current || disabled) return;
    void operation(async (signal, own) => {
      setLists((old) => (old ? { ...old, [field]: { status: 'loading' } } : old));
      await loadVersions(signal, own, [field]);
    });
  }
  function keepPointer(value: CreatePointer | null) {
    pointerRef.current = value;
    setPointer(value);
    try {
      if (value) sessionStorage.setItem(storageKey, JSON.stringify(value));
      else sessionStorage.removeItem(storageKey);
    } catch {
      setStorageWarning(true);
    }
  }
  function loadPointer() {
    if (pointerLoaded.current) return;
    let raw: string | null;
    try {
      raw = sessionStorage.getItem(storageKey);
    } catch {
      setStorageWarning(true);
      setRecoveryBlocked(true);
      throw new Error('이 탭에 남은 이전 요청 정보를 읽지 못했습니다.');
    }
    if (raw !== null) {
      let value: CreatePointer | null = null;
      try {
        value = createPointer(JSON.parse(raw), viewerId);
      } catch {
        /* 원문을 노출하지 않는다. */
      }
      if (!value) {
        setRecoveryBlocked(true);
        throw new Error('보관한 요청 정보를 읽지 못했습니다.');
      }
      pointerRef.current = value;
      setPointer(value);
      setPhase('unknown');
    }
    pointerLoaded.current = true;
    setRecoveryBlocked(false);
  }
  async function operation(work: (signal: AbortSignal, own: number) => Promise<void>) {
    if (busy.current || disabled || (retryAt !== null && Date.now() < retryAt)) return;
    busy.current = true;
    setSending(true);
    setError(null);
    const controller = new AbortController(),
      own = generation.current;
    active.current = controller;
    let stop: (() => void) | undefined;
    const deadline = new Promise<never>((_, reject) => {
      stop = () => reject(new Error('생성 요청의 답을 제시간에 받지 못했습니다.'));
      controller.signal.addEventListener('abort', stop, { once: true });
    });
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      await Promise.race([work(controller.signal, own), deadline]);
    } catch (failure) {
      if (mounted.current && own === generation.current) {
        if (['UNAUTHORIZED', 'FORBIDDEN'].includes(publicFailure(failure)?.code ?? '')) denied();
        else
          setError(
            pointerRef.current
              ? '결과를 알 수 없습니다. 요청 상태 보기를 누르세요.'
              : '생성 설정을 불러오지 못했습니다. 다시 불러와 주세요.',
          );
      }
    } finally {
      clearTimeout(timer);
      if (stop) controller.signal.removeEventListener('abort', stop);
      if (active.current === controller) active.current = null;
      busy.current = false;
      if (mounted.current) setSending(false);
    }
  }
  function begin() {
    if (busy.current || disabled || !onAcquire()) return;
    setExpanded(true);
    void operation(async (signal, own) => {
      setLists(loadingLists());
      const value = await settings(signal, own);
      if (!value) return;
      loadPointer();
      // 복구할 이전 요청이 있으면 양식을 보이지 않으므로 판 목록을 읽지 않는다.
      if (!pointerRef.current) await loadVersions(signal, own, resourceFieldList);
    });
  }
  function change(patch: Partial<CreateDraft>) {
    if (busy.current || pointerRef.current || recoveryBlocked || !pointerLoaded.current) return;
    setDraft((old) => ({ ...old, ...patch }));
    setReview(null);
    setChecked(false);
    setError(null);
    setInvalidField(null);
  }
  function makeReview(value: CreateOptions) {
    if (!autoSeed.current)
      autoSeed.current = [...crypto.getRandomValues(new Uint8Array(16))]
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
    return reviewCreation(value, draft, viewerId, autoSeed.current, lists);
  }
  function prepare(event: FormEvent) {
    event.preventDefault();
    if (busy.current || pointerRef.current || recoveryBlocked || !pointerLoaded.current) return;
    void operation(async (signal, own) => {
      const value = await settings(signal, own);
      if (!value) return;
      try {
        setReview(makeReview(value));
        setChecked(false);
        setOpen(true);
      } catch (failure) {
        setError(failure instanceof CreateDraftError ? failure.message : '지금 계정과 생성 설정을 다시 봐 주세요.');
        if (failure instanceof CreateDraftError) {
          setInvalidField(failure.field);
          const target = form.current?.elements.namedItem(failure.field);
          if (target instanceof HTMLElement) target.focus();
        }
      }
    });
  }
  function cancelReview() {
    if (busy.current) return;
    restoreFocus.current = true;
    setOpen(false);
    setChecked(false);
  }
  async function receive(result: CreateReply, signal: AbortSignal, own: number) {
    if (!(await identify(signal, own))) return;
    const expected = pointerRef.current;
    if (!expected || !ownCreateReply(result, expected)) {
      setError('돌아온 답이 보낸 요청과 다릅니다. 관리자 기록을 봐 주세요.');
      return;
    }
    setReply(result);
    if (result.status === 'DONE' || result.status === 'FAILED') {
      setPhase(result.status === 'DONE' ? 'done' : 'failed');
      keepPointer(null);
    } else {
      setPhase('pending');
      keepPointer({ ...expected, requestId: result.requestId });
    }
  }
  async function write(value: CreateCommand, signal: AbortSignal, own: number) {
    if (!(await identify(signal, own))) return;
    const firstWrite = writeCount.current++ === 0;
    setPhase('unknown');
    try {
      await receive(await client.admin.world.create.mutate(value.input, { signal }), signal, own);
    } catch (failure) {
      if (!current(own, signal)) return;
      const code = publicFailure(failure)?.code,
        next = createFailurePhase(code, firstWrite);
      if (next === 'denied') {
        denied();
        return;
      }
      setPhase(next);
      const seconds = retryAfterSeconds(failure);
      if (next === 'limited' && seconds !== null) setRetryAt(Date.now() + seconds * 1000);
      if (next === 'notAccepted') keepPointer(null);
      setError(
        next === 'notAccepted'
          ? '입력한 내용으로는 보내지 못했습니다. 설정을 다시 보고 새 요청을 작성하세요.'
          : next === 'limited'
            ? '요청이 많습니다. 잠시 뒤 요청 상태 보기를 누르세요.'
            : '요청이 들어갔는지 알 수 없습니다. 요청 상태 보기를 누르세요.',
      );
    }
  }
  function submit() {
    if (!checked || !review || busy.current || pointerRef.current || recoveryBlocked || !pointerLoaded.current) return;
    const reviewed = review;
    void operation(async (signal, own) => {
      const value = await settings(signal, own);
      if (!value) return;
      if (value.revision !== reviewed.revision) {
        setChecked(false);
        try {
          setReview(makeReview(value));
        } catch {
          setReview(null);
          setOpen(false);
        }
        setError('생성 설정이 바뀌었습니다. 바뀐 내용을 다시 봐 주세요.');
        return;
      }
      const frozen = freezeCreation(reviewed, crypto.randomUUID());
      commandRef.current = frozen;
      setCommand(frozen);
      keepPointer({ version: 1, viewerId, idempotencyKey: frozen.input.idempotencyKey });
      setPhase('unknown');
      setOpen(false);
      setChecked(false);
      setReply(null);
      await write(frozen, signal, own);
    });
  }
  function read() {
    const expected = pointerRef.current;
    if (!expected) return;
    void operation(async (signal, own) => {
      if (!(await identify(signal, own))) return;
      const result = await client.admin.world.createStatus.query(
        { expectedUserId: viewerId, idempotencyKey: expected.idempotencyKey },
        { signal },
      );
      await receive(result, signal, own);
    });
  }
  function resend() {
    const value = commandRef.current;
    if (!value || !pointerRef.current) return;
    void operation((signal, own) => write(value, signal, own));
  }
  function reset() {
    if (busy.current || pointerRef.current) return;
    setCommand(null);
    commandRef.current = null;
    setReply(null);
    setReview(null);
    setOptions(null);
    setLists(null);
    setOpen(false);
    setChecked(false);
    setDraft(createDraft());
    setPhase('idle');
    setInvalidField(null);
    setFresh(false);
    setExpanded(false);
    setError(null);
    setRetryAt(null);
    autoSeed.current = '';
    writeCount.current = 0;
    restoreFocus.current = true;
    onClear();
    onRelease();
  }
  const shownInput = command?.input ?? review?.input;
  const locked = available ? lockedFields(available) : [],
    changed = available ? changedFields(available, draft) : [],
    listsPending = lists === null || resourceFieldList.some((field) => lists[field].status === 'loading');
  return (
    <section className={styles.create} aria-label="새 월드 생성">
      <h3>새 월드 생성</h3>
      <p>개장 전 월드를 새로 만듭니다. 시작은 만든 뒤 월드 목록에서 따로 합니다.</p>
      {!expanded ? (
        <button ref={opener} type="button" disabled={disabled || sending} onClick={begin}>
          새 월드 생성 준비
        </button>
      ) : (
        <>
          {!fresh ? (
            <button type="button" disabled={sending || disabled} onClick={begin}>
              계정과 생성 설정 다시 확인
            </button>
          ) : null}
          {fresh && pointer ? (
            <div className={styles.result}>
              <p role="status">
                {phase === 'pending' ? '요청을 받음, 생성을 기다리는 중' : '앞서 보낸 생성 요청의 결과를 봐 주세요.'}
              </p>
              <p>
                요청 번호 <code>{pointer.idempotencyKey}</code>
              </p>
              {command ? (
                <p>
                  이름 {command.input.name}, 턴 {command.input.turnTermMinutes}분
                </p>
              ) : (
                <p>
                  이 탭에는 처음 입력한 내용이 없어 상태만 볼 수 있습니다. 요청이 들어간 기록이 없더라도 새 요청으로
                  바꾸지 않습니다.
                </p>
              )}
              <button type="button" disabled={sending || remaining > 0} onClick={read}>
                요청 상태 보기
              </button>{' '}
              {command ? (
                <button type="button" disabled={sending || remaining > 0} onClick={resend}>
                  같은 요청 다시 보내기
                </button>
              ) : null}
              {command ? <p>같은 이름, 설정, 시드, 요청 번호로 다시 보내 앞서 들어간 요청인지 알아봅니다.</p> : null}
            </div>
          ) : null}
          {fresh && reply?.status === 'DONE' ? (
            <div role="status">
              <p>생성 완료, 개장 전</p>
              <p>
                월드 UUID <code>{reply.worldId}</code>
              </p>
            </div>
          ) : null}
          {fresh && reply?.status === 'FAILED' && reply.error ? (
            <p role="status">생성하지 않음: {failureMessage(reply.error)}</p>
          ) : null}
          {recoveryBlocked ? (
            <ErrorState title="보관한 요청 정보를 읽지 못했습니다. 요청이 들어갔는지 관리자 기록에서 먼저 봐 주세요." />
          ) : null}
          {fresh && !pointer && !recoveryBlocked && !['done', 'failed', 'notAccepted'].includes(phase) ? (
            <>
              {options ? (
                <form ref={form} className={styles.form} onSubmit={prepare}>
                  {available ? (
                    <label>
                      월드 이름
                      <input
                        value={draft.name}
                        name="name"
                        aria-invalid={invalidField === 'name' || undefined}
                        aria-describedby={invalidField === 'name' ? 'create-form-error' : undefined}
                        disabled={sending}
                        required
                        onChange={(e) => change({ name: e.target.value })}
                      />
                    </label>
                  ) : null}
                  <label>
                    시나리오
                    <select
                      aria-label="시나리오"
                      name="profileId"
                      value={profile?.id ?? ''}
                      aria-invalid={invalidField === 'profileId' || undefined}
                      aria-describedby={
                        invalidField === 'profileId'
                          ? 'create-form-error'
                          : available?.featureProfileKey
                            ? 'create-profile-help'
                            : undefined
                      }
                      disabled={sending}
                      required
                      onChange={(event) => {
                        const selected = options.profiles.find((entry) => entry.id === event.target.value);
                        change({
                          profileId: event.target.value,
                          presetKey: '',
                          turnTerm: '',
                          endYear: selected?.available ? String(selected.suggestedEndYear) : '',
                          resources: {},
                        });
                      }}
                    >
                      <option value="">시나리오를 선택하세요</option>
                      {options.profiles.some((entry) => entry.available && entry.scenarioCategory)
                        ? (
                            [
                              ['history', '역사'],
                              ['if', 'IF'],
                              ['empty', '공백지'],
                            ] as const
                          ).map(([category, label]) => (
                            <optgroup key={category} label={label}>
                              {options.profiles
                                .filter((entry) => entry.available && entry.scenarioCategory === category)
                                .map((entry) => (
                                  <option key={entry.id} value={entry.id}>
                                    {entry.label}
                                  </option>
                                ))}
                            </optgroup>
                          ))
                        : options.profiles.map((entry) => (
                            <option key={entry.id} value={entry.id} disabled={!entry.available}>
                              {entry.label}
                            </option>
                          ))}
                    </select>
                  </label>
                  {available?.featureProfileKey ? (
                    <p id="create-profile-help">
                      {expandedProfileHelp} 종료 연도는 {available.suggestedEndYear}년을 권장합니다.
                    </p>
                  ) : null}
                  {options.profiles.some((entry) => !entry.available) ? (
                    <div role="note" aria-label="쓸 수 없는 시나리오">
                      <p>
                        아래 시나리오는 지금 고를 수 없습니다. 다른 시나리오를 고르거나 생성 설정 다시 확인을 누르세요.
                      </p>
                      {options.profiles.map((entry) =>
                        !entry.available ? (
                          <div key={entry.id}>
                            <p>{entry.label}</p>
                            <ErrorState title={entry.reason} />
                          </div>
                        ) : null,
                      )}
                      <button type="button" disabled={sending} onClick={begin}>
                        생성 설정 다시 확인
                      </button>
                    </div>
                  ) : null}
                  {available ? (
                    <>
                      {changed.length ? (
                        <p>자원 판을 바꾼 조합입니다. 시작 연도와 규모는 생성할 때 서버가 확인합니다.</p>
                      ) : (
                        <p>
                          {available.startYear}년, {available.counts.nations}국, NPC {available.counts.generals}명, 도시{' '}
                          {available.counts.cities}, 관문 {available.counts.gates}
                          <br />
                          5능력치, 휘하와 부곡, 도시 자원 규칙을 포함합니다.
                        </p>
                      )}
                      <details className={styles.resources}>
                        <summary>사용 자원 확인</summary>
                        <dl>
                          {resourceFieldList.map((key) => (
                            <Fragment key={key}>
                              <dt>{resourceLabels[key]}</dt>
                              <dd>{resourceChoice(available, draft, key)}</dd>
                            </Fragment>
                          ))}
                        </dl>
                      </details>
                      <fieldset className={styles.versions}>
                        <legend>생성 자원 판</legend>
                        {listsPending ? <p role="status">게시된 생성 자원을 확인하고 있습니다.</p> : null}
                        {locked.length ? (
                          <p>
                            확장 묶음은{' '}
                            {locked.length === resourceFieldList.length ? '다섯 자원을' : '시나리오와 지도를'} 묶어서
                            보냅니다. 다른 판은 일반 시나리오에서 고르세요.
                          </p>
                        ) : null}
                        {resourceFieldList.map((field) => {
                          const list = lists?.[field] ?? { status: 'loading' as const },
                            items = list.status === 'ready' ? list.items : [],
                            fallback = available.selection[field],
                            value = resourceChoice(available, draft, field),
                            missing = !items.some((item) => item.key === value) && value !== fallback;
                          return (
                            <div key={field}>
                              <label>
                                {resourceLabels[field]} 판
                                <select
                                  name={field}
                                  aria-label={`${resourceLabels[field]} 판`}
                                  value={value}
                                  aria-invalid={invalidField === field || undefined}
                                  aria-describedby={invalidField === field ? 'create-form-error' : undefined}
                                  disabled={sending || locked.includes(field) || list.status !== 'ready'}
                                  onChange={(event) => {
                                    const rest = { ...draft.resources };
                                    if (event.target.value === fallback) delete rest[field];
                                    else rest[field] = event.target.value;
                                    change({ resources: rest });
                                  }}
                                >
                                  {items.some((item) => item.key === fallback) ? null : (
                                    <option value={fallback}>{fallback}, 기본</option>
                                  )}
                                  {items.map((item) => (
                                    <option key={item.key} value={item.key}>
                                      {versionLabel(item)}
                                      {item.key === fallback ? ', 기본' : ''}
                                    </option>
                                  ))}
                                  {missing ? <option value={value}>{value}, 게시 목록에 없음</option> : null}
                                </select>
                              </label>
                              {list.status === 'error' ? (
                                <>
                                  <ErrorState title={`${kindNames[field]} 판 목록을 읽지 못했습니다.`} />
                                  <button type="button" disabled={sending} onClick={() => retryVersions(field)}>
                                    {kindNames[field]} 판 목록 다시 불러오기
                                  </button>
                                </>
                              ) : null}
                              {list.status === 'ready' && items.length === 0 ? (
                                <p>게시한 {kindNames[field]} 판이 없습니다.</p>
                              ) : null}
                              {missing ? <p role="alert">선택한 판이 게시 목록에 없습니다: {value}</p> : null}
                            </div>
                          );
                        })}
                      </fieldset>
                      <label>
                        프리셋
                        <select
                          aria-label="프리셋"
                          value={draft.presetKey}
                          name="presetKey"
                          aria-invalid={invalidField === 'presetKey' || undefined}
                          aria-describedby={invalidField === 'presetKey' ? 'create-form-error' : undefined}
                          disabled={sending}
                          required
                          onChange={(e) => {
                            const selected = available.presets.find((item) => item.key === e.target.value);
                            change({
                              presetKey: e.target.value,
                              turnTerm: selected ? String(selected.turnTermMinutes) : '',
                              endYear: draft.endYear || String(available.suggestedEndYear),
                            });
                          }}
                        >
                          <option value="">프리셋을 선택하세요</option>
                          {available.presets.map((item) => (
                            <option key={item.key} value={item.key}>
                              {item.label}, 기본 {item.turnTermMinutes}분
                            </option>
                          ))}
                        </select>
                      </label>
                      {preset ? (
                        <ul>
                          {preset.descriptions.map((text) => (
                            <li key={text}>{text}</li>
                          ))}
                        </ul>
                      ) : null}
                      <label>
                        턴 간격 (분)
                        <input
                          type="number"
                          min={1}
                          max={2147483647}
                          step={1}
                          value={draft.turnTerm}
                          name="turnTerm"
                          aria-invalid={invalidField === 'turnTerm' || undefined}
                          aria-describedby={invalidField === 'turnTerm' ? 'create-form-error' : undefined}
                          disabled={sending}
                          required
                          onChange={(e) => change({ turnTerm: e.target.value })}
                        />
                      </label>
                      <p>프리셋을 바꾸면 턴 간격도 그 프리셋의 기본값으로 바뀝니다.</p>
                      <label>
                        자동 종료
                        <select
                          aria-label="자동 종료"
                          value={draft.endMode}
                          disabled={sending}
                          onChange={(e) => change({ endMode: e.target.value === 'none' ? 'none' : 'year' })}
                        >
                          <option value="year">종료 연도 지정</option>
                          <option value="none">종료 연도 지정 안 함</option>
                        </select>
                      </label>
                      {draft.endMode === 'year' ? (
                        <label>
                          종료 연도
                          <input
                            type="number"
                            min={changed.length ? 1 : available.startYear}
                            max={10000}
                            step={1}
                            value={draft.endYear}
                            name="endYear"
                            aria-invalid={invalidField === 'endYear' || undefined}
                            aria-describedby={invalidField === 'endYear' ? 'create-form-error' : undefined}
                            disabled={sending}
                            required
                            onChange={(e) => change({ endYear: e.target.value })}
                          />
                        </label>
                      ) : null}
                      <label>
                        시드 선택
                        <select
                          aria-label="시드 선택"
                          value={draft.seedMode}
                          disabled={sending}
                          onChange={(e) => change({ seedMode: e.target.value === 'custom' ? 'custom' : 'auto' })}
                        >
                          <option value="auto">자동 생성</option>
                          <option value="custom">직접 지정</option>
                        </select>
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          name="fogOfWar"
                          checked={draft.fogOfWar}
                          disabled={sending}
                          onChange={(e) => change({ fogOfWar: e.target.checked })}
                        />
                        안개 (다른 나라 정보 가리기)
                      </label>
                      {draft.seedMode === 'custom' ? (
                        <label>
                          시드
                          <input
                            aria-label="시드"
                            value={draft.seed}
                            name="seed"
                            aria-invalid={invalidField === 'seed' || undefined}
                            aria-describedby={
                              invalidField === 'seed' ? 'create-seed-help create-form-error' : 'create-seed-help'
                            }
                            disabled={sending}
                            required
                            onChange={(e) => change({ seed: e.target.value })}
                          />
                          <small id="create-seed-help">
                            게임을 재현할 때 쓰는 시드입니다. 비밀번호나 인증 키는 넣지 마세요.
                          </small>
                        </label>
                      ) : null}
                      <button ref={reviewButton} type="submit" disabled={sending || listsPending}>
                        현재 설정 검토
                      </button>
                    </>
                  ) : null}
                </form>
              ) : null}
            </>
          ) : null}
          {!pointer ? (
            <button type="button" disabled={sending} onClick={reset}>
              {['done', 'failed', 'notAccepted'].includes(phase) ? '확인 마치기' : '생성 준비 닫기'}
            </button>
          ) : null}
        </>
      )}
      <dialog
        ref={dialog}
        aria-labelledby="create-confirm-title"
        className={styles.dialog}
        onCancel={(event) => {
          event.preventDefault();
          cancelReview();
        }}
      >
        <h3 id="create-confirm-title">개장 전 월드 생성 확인</h3>
        {review && shownInput ? (
          <>
            <dl>
              <dt>이름</dt>
              <dd>{shownInput.name}</dd>
              <dt>시나리오</dt>
              <dd>
                {review.profileLabel}
                {review.changed.length ? ' (자원 판 일부 변경)' : ''}
              </dd>
              {resourceFieldList.map((key) => (
                <Fragment key={key}>
                  <dt>{resourceLabels[key]}</dt>
                  <dd>{shownInput[key]}</dd>
                </Fragment>
              ))}
              <dt>프리셋</dt>
              <dd>{review.presetLabel}</dd>
              <dt>턴 간격</dt>
              <dd>{shownInput.turnTermMinutes}분</dd>
              <dt>자동 종료</dt>
              <dd>{shownInput.endYear === null ? '종료 연도 지정 안 함' : `${shownInput.endYear}년`}</dd>
              <dt>시드 ({review.seedMode === 'auto' ? '자동 생성' : '직접 지정'})</dt>
              <dd>
                <code>{shownInput.seed}</code>
              </dd>
            </dl>
            <p>
              {review.startYear !== null && review.counts
                ? `${review.startYear}년, ${review.counts.nations}국, NPC ${review.counts.generals}명, 도시 ${review.counts.cities}, 관문 ${review.counts.gates}`
                : '자원 판을 바꾼 조합이라 시작 연도와 규모는 생성할 때 서버가 확인합니다.'}
              {shownInput.fogOfWar ? ', 안개 켬' : ', 안개 끔'}. 지금 불러온 프리셋과 게시 자원을 씁니다. 최종 설정은
              만들 때 정해집니다.
            </p>
            {shownInput.featureProfileKey ? <p>{expandedProfileHelp}</p> : null}
            <ul>
              {review.presetDescriptions.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={checked}
                disabled={sending}
                onChange={(e) => setChecked(e.target.checked)}
              />
              이름, 현재 설정, 시드와 개장 전 생성을 확인했습니다.
            </label>
            <button type="button" disabled={!checked || sending} onClick={submit}>
              개장 전 월드 생성 요청
            </button>{' '}
            <button type="button" disabled={sending} onClick={cancelReview}>
              돌아가서 수정
            </button>
          </>
        ) : null}
        {open && error ? <ErrorState title={error} /> : null}
      </dialog>
      {sending ? <LoadingState>계정과 생성 설정, 요청을 확인하고 있습니다.</LoadingState> : null}
      {remaining > 0 ? <p role="status">{remaining}초 뒤에 요청 상태 보기를 누르세요.</p> : null}
      {storageWarning ? (
        <p role="alert">요청을 되찾을 정보를 이 탭에 남기지 못했습니다. 탭을 닫기 전에 요청 번호와 결과를 봐 두세요.</p>
      ) : null}
      {!open && error ? (
        <div id="create-form-error">
          <ErrorState title={error} />
        </div>
      ) : null}
    </section>
  );
}
