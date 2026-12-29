/** 가입 메일은 보내지 않는 것이 기본이다 (D-130). 1로 켠 서버만 인증을 요구한다. */
export function emailVerificationRequired(
  env: NodeJS.ProcessEnv,
  options: { emailVerificationRequired?: boolean } = {},
): boolean {
  const configured = env.EMAIL_VERIFICATION_REQUIRED;
  if (configured !== undefined && configured !== '0' && configured !== '1')
    throw new Error('EMAIL_VERIFICATION_REQUIRED는 0 또는 1이어야 합니다.');
  return options.emailVerificationRequired ?? configured === '1';
}
