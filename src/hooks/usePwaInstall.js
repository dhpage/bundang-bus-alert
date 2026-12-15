import { useEffect, useState, useCallback } from 'react';

function registerWorker(script, scope) {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  if (!import.meta.env.PROD) {
    // A previous production worker on the same origin must not intercept Vite.
    navigator.serviceWorker.getRegistrations().then((registrations) => {
      registrations.forEach((registration) => {
        const url = registration.active?.scriptURL || registration.waiting?.scriptURL || registration.installing?.scriptURL;
        if (url && ['/sw.js', '/admin-sw.js'].includes(new URL(url).pathname)) registration.unregister();
      });
    }).catch(() => {});
    return;
  }
  const register = () => navigator.serviceWorker.register(script, { scope })
    .catch((err) => console.warn('ServiceWorker registration failed:', err));
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

export function registerMainServiceWorker() {
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/admin')) registerWorker('/sw.js', '/');
}

export function registerAdminServiceWorker() {
  registerWorker('/admin-sw.js', '/admin');
}

export function usePwaInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [isInstalled, setIsInstalled] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    if (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true) {
      setIsInstalled(true);
    }

    const handleBeforeInstallPrompt = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const promptInstall = useCallback(async () => {
    if (!deferredPrompt) return false;
    deferredPrompt.prompt();
    const choiceResult = await deferredPrompt.userChoice;
    if (choiceResult.outcome === 'accepted') {
      setDeferredPrompt(null);
      return true;
    }
    return false;
  }, [deferredPrompt]);

  return {
    canInstall: !!deferredPrompt && !isInstalled,
    isInstalled,
    promptInstall,
  };
}
