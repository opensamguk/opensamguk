import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
// 본문은 IBM Plex Sans KR, 한자는 Noto Serif KR, 제목은 솔뫼 김대건체(fonts.css)다 (D-114). 굵기 600은 700으로 보인다.
import '@fontsource/ibm-plex-sans-kr/400.css';
import '@fontsource/ibm-plex-sans-kr/500.css';
import '@fontsource/ibm-plex-sans-kr/700.css';
import '@fontsource-variable/noto-serif-kr/index.css';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/global.css';
import './styles/kit.css';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { router } from './router';
import { publicImageUrl } from '@opensamguk/shared/public-images';
import { installKit } from './ui/kit';
import { queryClient, TRPCProvider, trpcClient } from './trpc';

const root = document.getElementById('root');
if (!root) throw new Error('#root가 없습니다');

// 쇼케이스 UI 키트 그림 주소를 CSS 변수로 올린다(styles/kit.css가 쓴다).
installKit();

// 탭 그림도 게임 배포에 넣지 않고(D-060) 승인한 이미지 주소를 쓴다.
document.head.append(
  Object.assign(document.createElement('link'), {
    rel: 'icon',
    href: publicImageUrl('apps/web/src/art/log/icons/found.webp'),
  }),
);

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
        <RouterProvider router={router} />
      </TRPCProvider>
    </QueryClientProvider>
  </StrictMode>,
);
