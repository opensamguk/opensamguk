// 브라우저 알림의 허락, 서비스 워커, 구독을 다룬다(INT-32). 구독 주소는 서버에만 보내고 화면에 보이지 않는다.
export class PushSetupError extends Error {}

export const pushSupported = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;

const bytes = (value: string) =>
  Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (letter) => letter.charCodeAt(0));
const sameKey = (key: ArrayBuffer | null, wanted: Uint8Array) => {
  const held = key === null ? null : new Uint8Array(key);
  return held !== null && held.length === wanted.length && held.every((value, index) => value === wanted[index]);
};

async function current(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration('/push-sw.js');
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/** 이 브라우저의 구독을 서버 목록과 맞춰 볼 값. 주소 자체는 아니다. 서버 열쇠가 바뀐 구독은 없는 것으로 본다. */
export async function browserHash(publicKey: string): Promise<string | null> {
  if (!pushSupported()) return null;
  const subscription = await current();
  if (!subscription || !sameKey(subscription.options.applicationServerKey, bytes(publicKey))) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(subscription.endpoint));
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, '0')).join('');
}

export async function subscribeBrowser(publicKey: string) {
  if ((await Notification.requestPermission()) !== 'granted')
    throw new PushSetupError('브라우저에서 알림을 허락하지 않았습니다. 주소창의 사이트 설정에서 알림을 허용하세요.');
  const registration = await navigator.serviceWorker.register('/push-sw.js', { scope: '/' });
  await navigator.serviceWorker.ready;
  const applicationServerKey = bytes(publicKey);
  let subscription = await registration.pushManager.getSubscription();
  // 서버 열쇠가 바뀌었으면 예전 구독으로는 받을 수 없다.
  if (subscription && !sameKey(subscription.options.applicationServerKey, applicationServerKey)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
  const { endpoint, expirationTime, keys } = subscription.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth)
    throw new PushSetupError('이 브라우저에서는 알림을 등록할 수 없습니다.');
  return { endpoint, p256dh: keys.p256dh, auth: keys.auth, expiresAt: expirationTime ?? null };
}

export async function unsubscribeBrowser(): Promise<void> {
  if (pushSupported()) await (await current())?.unsubscribe();
}
