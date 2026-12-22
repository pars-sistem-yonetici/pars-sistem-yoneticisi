import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

// İzleyici ayrı pencerede açılır; tembel yüklenir ki ana pencere bu kodu hiç indirmesin.
const Monitor = lazy(() => import('./Monitor'));
const isMonitor = new URLSearchParams(window.location.search).get('view') === 'monitor';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isMonitor ? (
      <Suspense fallback={null}>
        <Monitor />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
);
