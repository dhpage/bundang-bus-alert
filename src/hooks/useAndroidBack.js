import { useEffect, useEffectEvent, useState } from 'react';
import { App as NativeApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { handleAppBack } from '../native/backNavigation.js';

export function useAndroidBack(view) {
  const [notice, setNotice] = useState('');
  const currentView = useEffectEvent(() => view);
  useEffect(() => {
    if (Capacitor.getPlatform() !== 'android') return;
    let closed = false, timer, lastPress = null;
    const subscription = NativeApp.addListener('backButton', () => {
      if (closed) return;
      clearTimeout(timer);
      setNotice('');
      const now = performance.now();
      const action = handleAppBack(currentView(), document, lastPress, now);
      lastPress = action === 'prompt' ? now : null;
      if (action === 'exit') NativeApp.exitApp().catch(() => setNotice('앱을 종료하지 못했습니다.'));
      if (action === 'prompt') {
        setNotice('한 번 더 뒤로 가면 앱을 종료합니다.');
        timer = setTimeout(() => setNotice(''), 2000);
      }
    });
    return () => {
      closed = true;
      clearTimeout(timer);
      subscription.then(handle => handle.remove()).catch(() => {});
    };
  }, []);
  return notice;
}
