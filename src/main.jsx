import { PrivacyPolicyView } from './components/legal/PrivacyPolicyView.jsx';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.jsx';
import { registerMainServiceWorker } from './hooks/usePwaInstall.js';
import { isNativePlatform } from './native/mobilityBridge.js';

if (!isNativePlatform()) registerMainServiceWorker();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {/^\/privacy\/?$/.test(window.location.pathname) ? <PrivacyPolicyView /> : <App />}
  </StrictMode>
);
