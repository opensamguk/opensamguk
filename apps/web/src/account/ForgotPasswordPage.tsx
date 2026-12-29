import { useMutation, useQuery } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { validateEmail } from '../auth/credentials';
import form from '../auth/AuthForm.module.css';
import { useTRPC } from '../trpc';
import { AccountError, AccountFrame } from './AccountParts';
import styles from './Account.module.css';

export function ForgotPasswordPage() {
  const trpc = useTRPC();
  const help = useQuery(trpc.account.passwordHelp.queryOptions());
  if (help.data?.byMail) return <ResetByMail />;
  return (
    <AccountFrame title="비밀번호 재설정" plaque="비밀번호 찾기">
      {help.data ? (
        <>
          <p>
            가입한 이메일 주소로 운영자에게 메일을 보내 주세요. 운영자가 계정 주인인지 보고 비밀번호를 새로 정하는
            링크를 보내 드립니다.
          </p>
          <p className={styles.links}>
            <a href={`mailto:${help.data.contact}`}>{help.data.contact}</a>
          </p>
          <p>링크는 30분 동안 한 번 쓸 수 있습니다. 다른 주소로 보낸 메일로는 링크를 드리지 않습니다.</p>
        </>
      ) : help.isError ? (
        <>
          <AccountError error={help.error} />
          <button type="button" className={`${form.submit} ${styles.touch}`} onClick={() => void help.refetch()}>
            다시 불러오기
          </button>
        </>
      ) : (
        <p role="status">안내를 불러오고 있습니다…</p>
      )}
    </AccountFrame>
  );
}

function ResetByMail() {
  const trpc = useTRPC(),
    id = useId();
  const [emailError, setEmailError] = useState<string>();
  const mutation = useMutation({ ...trpc.account.requestPasswordReset.mutationOptions(), gcTime: 0 });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mutation.isPending) return;
    const email = String(new FormData(event.currentTarget).get('email') ?? '').trim();
    const error = validateEmail(email);
    setEmailError(error);
    if (!error) mutation.mutate({ email });
  }
  return (
    <AccountFrame title="비밀번호 재설정" plaque="비밀번호 찾기">
      <p>가입한 이메일을 입력하세요. 재설정 링크는 30분 동안 한 번 쓸 수 있습니다.</p>
      {mutation.isSuccess ? (
        <p role="status">등록된 주소라면 재설정 메일을 보냈습니다. 메일함을 열어 보세요.</p>
      ) : (
        <form className={form.form} onSubmit={submit} noValidate aria-busy={mutation.isPending}>
          <div className={form.field}>
            <label htmlFor={id}>이메일</label>
            <input
              id={id}
              name="email"
              type="email"
              autoComplete="email"
              inputMode="email"
              className={`${form.input} ${styles.touch}`}
              aria-invalid={emailError ? true : undefined}
              aria-describedby={emailError ? id + '-error' : undefined}
            />
            {emailError ? (
              <p id={id + '-error'} className={form.fieldError}>
                {emailError}
              </p>
            ) : null}
          </div>
          {mutation.isError ? <AccountError error={mutation.error} /> : null}
          <button className={`${form.submit} ${styles.touch}`} disabled={mutation.isPending}>
            {mutation.isPending ? '요청 중…' : '재설정 메일 받기'}
          </button>
        </form>
      )}
    </AccountFrame>
  );
}
