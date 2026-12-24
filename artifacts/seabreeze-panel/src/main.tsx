import { createRoot } from 'react-dom/client';
import { setLanguageGetter } from '@workspace/api-client-react';

import App from './App';
import { prepareEntry } from '@/lib/entry-pages';
import { ErrorBoundary } from '@/components/error-boundary';
import { offline } from '@/lib/offline/runtime';
import { registerServiceWorker } from '@/lib/offline/sw-register';
import { queryClient } from '@/lib/query-client';
import { getLang, prepareLanguage } from '@/i18n';

import './panel-fonts.css';
import './index.css';
import './mobile.css';

// Every request says which language the screen is in: the server words its errors and names in it.
setLanguageGetter(getLang);
// A signed form works without the panel session, offline cache or health probes.
const botForm = location.pathname.startsWith(import.meta.env.BASE_URL + 'bot-form/') || /^\/podratci\/?$/.test(location.pathname);

// The stand-in indicator port for automated screen checks: development build only.
if (import.meta.env.DEV) void import('@/lib/scale-dev');
// Preserve the existing production worker, but do not activate it in the initial local compiled-mode trial.
if (!botForm && import.meta.env.PROD && import.meta.env.VITE_SEABREEZE_LOCAL_BUILT !== '1') registerServiceWorker();

/** What this computer keeps is put back before the first screen, so a panel opened without connection starts signed in. A slow disk does not hold the page up for long. */
const START_WAIT_MS = 3_000;

function render() {
  createRoot(document.getElementById('root')!, {
    // Keeps caught errors off reportError(), which would raise the dev overlay.
    onCaughtError: (error, errorInfo) => {
      console.error(error, errorInfo.componentStack);
    },
  }).render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>,
  );
}

// Code preparation does not gate the first render or read any session data.
const language = prepareLanguage();
void language.then(prepareEntry).catch(() => undefined);
void Promise.all([language, botForm ? undefined : Promise.race([
  offline.start(queryClient).catch(() => undefined),
  new Promise((resolve) => setTimeout(resolve, START_WAIT_MS)),
])]).then(render).catch(() => {
  const root = document.getElementById('root')!;
  root.textContent = 'Panel yüklənmədi. İnternet bağlantısını yoxlayın. ';
  const button = document.createElement('button');
  button.textContent = 'Yenidən yüklə';
  button.onclick = () => location.reload();
  root.append(button);
});
