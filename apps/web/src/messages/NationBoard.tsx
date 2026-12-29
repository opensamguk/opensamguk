import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTRPC } from '../trpc';
import { Portrait } from '../portrait/Portrait';
import { BoardImage, BoardImageField } from './BoardImage';
import styles from './NationBoard.module.css';

export function NationBoard({ worldId, nationId, canWrite }: { worldId: string; nationId: number; canWrite: boolean }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [confidential, setConfidential] = useState(false);
  const [cursor, setCursor] = useState<string>();
  const [replyTo, setReplyTo] = useState<string>();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [image, setImage] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  // 그림은 고른 글이나 댓글에만 붙는다. 쓰는 곳이 바뀌면 고른 그림과 준비하던 그림을 함께 버린다.
  const target = `${worldId}:${nationId}:${confidential}:${replyTo ?? ''}`;
  const dropImage = () => {
    setImage(null);
    setReading(false);
  };
  const chooseReply = (postId: string | undefined) => {
    if (postId !== replyTo) dropImage();
    setReplyTo(postId);
  };
  const list = useQuery({
    ...trpc.nationBoard.list.queryOptions({ worldId, nationId, confidential, cursor }),
    gcTime: 0,
  });
  const write = useMutation(
    trpc.nationBoard.write.mutationOptions({
      onSuccess: async () => {
        setTitle('');
        setBody('');
        dropImage();
        chooseReply(undefined);
        await queryClient.invalidateQueries({ queryKey: trpc.nationBoard.list.pathKey() });
      },
    }),
  );
  const selectBoard = (next: boolean) => {
    setConfidential(next);
    setCursor(undefined);
    chooseReply(undefined);
    setTitle('');
    setBody('');
    dropImage();
    write.reset();
  };
  return (
    <section>
      <h2>국가 게시판</h2>
      <nav aria-label="국가 게시판">
        <button
          type="button"
          aria-pressed={!confidential}
          disabled={write.isPending}
          onClick={() => selectBoard(false)}
        >
          회의실
        </button>
        {confidential || list.data?.canReadConfidential ? (
          <button
            type="button"
            aria-pressed={confidential}
            disabled={write.isPending}
            onClick={() => selectBoard(true)}
          >
            기밀실
          </button>
        ) : null}
      </nav>
      {list.isPending ? <p role="status">게시물을 불러오는 중입니다.</p> : null}
      {list.error ? <p role="alert">{list.error.message}</p> : null}
      {list.data?.items.length === 0 ? <p>게시물이 없습니다.</p> : null}
      {list.data?.items.map((post) => (
        <article key={post.id}>
          <h3>{post.title}</h3>
          <BoardAuthor row={post} />
          <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{post.body}</p>
          <BoardImage id={post.imageId} title={post.title} />
          {post.replyCount ? (
            <details>
              <summary>댓글 {post.replyCount}개</summary>
              {post.replyCount > post.replies.length && post.replies[0] ? (
                <OlderReplies
                  worldId={worldId}
                  nationId={nationId}
                  confidential={confidential}
                  postId={post.id}
                  cursor={post.replies[0].id}
                />
              ) : null}
              {post.replies.map((reply) => (
                <BoardReply key={reply.id} row={reply} />
              ))}
            </details>
          ) : null}
          {canWrite ? (
            <button type="button" disabled={write.isPending} onClick={() => chooseReply(post.id)}>
              댓글 쓰기
            </button>
          ) : null}
        </article>
      ))}
      {cursor ? (
        <button
          type="button"
          disabled={write.isPending}
          onClick={() => {
            setCursor(undefined);
            chooseReply(undefined);
          }}
        >
          최신 글
        </button>
      ) : null}
      {list.data?.next ? (
        <button
          type="button"
          disabled={write.isPending}
          onClick={() => {
            setCursor(list.data?.next ?? undefined);
            chooseReply(undefined);
          }}
        >
          이전 글
        </button>
      ) : null}
      {list.data && canWrite ? (
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            if (reading) return;
            write.mutate({
              worldId,
              nationId,
              confidential,
              content: {
                ...(replyTo ? { type: 'reply', postId: replyTo, body } : { type: 'post', title, body }),
                ...(image === null ? {} : { image }),
              },
            });
          }}
        >
          <fieldset disabled={write.isPending}>
            <legend>{replyTo ? '댓글 쓰기' : '새 글 쓰기'}</legend>
            {replyTo ? (
              <>
                <p>{list.data.items.find((post) => post.id === replyTo)?.title}</p>
                <button type="button" onClick={() => chooseReply(undefined)}>
                  댓글 취소
                </button>
              </>
            ) : (
              <label>
                제목 <input required maxLength={80} value={title} onChange={(event) => setTitle(event.target.value)} />
              </label>
            )}
            <label>
              본문 <textarea required maxLength={1000} value={body} onChange={(event) => setBody(event.target.value)} />
            </label>
            <BoardImageField key={target} image={image} onChange={setImage} onBusy={setReading} />
            <button type="submit" disabled={reading}>
              {replyTo ? '댓글 등록' : '게시물 등록'}
            </button>
            {write.error ? <p role="alert">{write.error.message}</p> : null}
          </fieldset>
        </form>
      ) : null}
    </section>
  );
}

function OlderReplies(input: {
  worldId: string;
  nationId: number;
  confidential: boolean;
  postId: string;
  cursor: string;
}) {
  const trpc = useTRPC();
  const [open, setOpen] = useState(false);
  const page = useQuery({ ...trpc.nationBoard.replies.queryOptions(input), enabled: open, gcTime: 0 });
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)}>
        이전 댓글 보기
      </button>
    );
  return (
    <>
      {page.isPending ? <p role="status">댓글을 불러오는 중입니다.</p> : null}
      {page.error ? <p role="alert">{page.error.message}</p> : null}
      {page.data?.next ? <OlderReplies {...input} cursor={page.data.next} /> : null}
      {page.data?.items.map((row) => (
        <BoardReply key={row.id} row={row} />
      ))}
    </>
  );
}

function BoardReply({
  row,
}: {
  row: Parameters<typeof BoardAuthor>[0]['row'] & { body: string; imageId: string | null };
}) {
  return (
    <div>
      <BoardAuthor row={row} />
      <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{row.body}</p>
      <BoardImage id={row.imageId} title="댓글" />
    </div>
  );
}

function BoardAuthor({ row }: { row: { authorName: string; portraitId: number | null; sentAt: string } }) {
  return (
    <div>
      <Portrait id={row.portraitId} name={row.authorName} variant="thumb" /> {row.authorName}{' '}
      <time dateTime={row.sentAt}>{new Date(row.sentAt).toLocaleString('ko-KR')}</time>
    </div>
  );
}
