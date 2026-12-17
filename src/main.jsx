import { PanelBoundary } from './components/PanelBoundary.jsx';
import { lazy, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { registerMainServiceWorker } from './hooks/usePwaInstall.js';
import { isNativePlatform } from './native/mobilityBridge.js';

const App = lazy(() => import('./App.jsx'));
const PrivacyPolicyView = lazy(() => import('./components/legal/PrivacyPolicyView.jsx').then(m => ({ default: m.PrivacyPolicyView })));

if (!isNativePlatform()) registerMainServiceWorker();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <PanelBoundary>
    {/^\/privacy\/?$/.test(window.location.pathname) ? <PrivacyPolicyView /> : <App />}
    </PanelBoundary>
  </StrictMode>
);
