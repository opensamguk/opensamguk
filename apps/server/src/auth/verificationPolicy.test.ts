import { describe, expect, it } from 'vitest';
import { emailVerificationRequired } from './verificationPolicy';

describe('AC-M3-01 이메일 인증 설정 (D-130)', () => {
  it('운영에서도 인증을 요구하지 않는 것이 기본이고 1로 켠 서버만 요구한다', () => {
    for (const NODE_ENV of [undefined, 'production']) {
      expect(emailVerificationRequired({ NODE_ENV })).toBe(false);
      expect(emailVerificationRequired({ NODE_ENV, EMAIL_VERIFICATION_REQUIRED: '0' })).toBe(false);
      expect(emailVerificationRequired({ NODE_ENV, EMAIL_VERIFICATION_REQUIRED: '1' })).toBe(true);
    }
    expect(emailVerificationRequired({}, { emailVerificationRequired: true })).toBe(true);
  });
  it.each(['', 'false', ' 1'])('모호한 값(%j)은 거부한다', (EMAIL_VERIFICATION_REQUIRED) => {
    expect(() => emailVerificationRequired({ EMAIL_VERIFICATION_REQUIRED })).toThrow();
  });
});
