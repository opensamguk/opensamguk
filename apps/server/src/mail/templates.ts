import type { AccountTokenPurpose } from '../auth/accountToken';
import type { MailMessage } from './transport';

/** 계정 링크의 주소. 토큰은 서버 기록에 남지 않게 URL 조각에 넣는다. */
export function accountLink(purpose: AccountTokenPurpose, publicOrigin: string, token: string): string {
  let origin: URL;
  try {
    origin = new URL(publicOrigin);
  } catch {
    throw new Error('계정 링크 출처를 확인하세요.');
  }
  if (
    !['https:', 'http:'].includes(origin.protocol) ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash ||
    !/^[A-Za-z0-9_-]{43}$/.test(token) ||
    !['VERIFY_EMAIL', 'RESET_PASSWORD'].includes(purpose)
  ) {
    throw new Error('계정 링크 생성값을 확인하세요.');
  }
  const link = new URL(purpose === 'VERIFY_EMAIL' ? '/verify-email' : '/reset-password', origin);
  link.hash = 'token=' + token;
  return link.href;
}

export function accountMail(
  to: string,
  purpose: AccountTokenPurpose,
  publicOrigin: string,
  token: string,
): MailMessage {
  const verify = purpose === 'VERIFY_EMAIL';
  const link = accountLink(purpose, publicOrigin, token);
  const subject = verify ? '오픈삼국 이메일 인증' : '오픈삼국 비밀번호 재설정';
  const text = verify
    ? `아래 링크를 눌러 이메일을 인증해 주세요. 링크는 24시간 동안 한 번만 쓸 수 있습니다.\n\n${link}\n\n직접 요청하지 않았다면 이 메일은 무시하셔도 됩니다.`
    : `아래 링크를 눌러 비밀번호를 새로 정해 주세요. 링크는 30분 동안 한 번만 쓸 수 있습니다.\n\n${link}\n\n직접 요청하지 않았다면 이 메일은 무시하셔도 됩니다.`;
  return { to, subject, text };
}
