import { createHash } from 'node:crypto';

/** 다른 사람에게 보이는 주인 이름이다. 메일 주소는 알리지 않고, 별명이 없으면 계정마다 정해진 표시를 쓴다. */
export function ownerLabel(user: { id: string; nickname: string | null }): string {
  return user.nickname ?? `별명 없는 계정 ${createHash('sha256').update(user.id).digest('hex').slice(0, 6)}`;
}
