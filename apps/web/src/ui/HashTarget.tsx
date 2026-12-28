import { useEffect, useRef, type ReactNode } from 'react';

/** 주소 끝표(#id)로 찾아오는 자리. 조회가 끝난 뒤에 그려지는 내용이라 라우터가 못 찾으므로, 그려질 때 스스로 그 자리로 간다. */
export function HashTarget({ id, children }: { id: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (window.location.hash === `#${id}`) ref.current?.scrollIntoView?.();
  }, [id]);
  return (
    <div id={id} ref={ref}>
      {children}
    </div>
  );
}
