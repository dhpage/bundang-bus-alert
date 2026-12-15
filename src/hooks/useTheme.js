import { useCallback, useEffect, useState } from 'react';

const KEY = 'bundang-theme';
const MODES = ['light', 'dark', 'system'];
const readMode = () => {
  try { const value = localStorage.getItem(KEY); return MODES.includes(value) ? value : 'system'; }
  catch { return 'system'; }
};
const systemTheme = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

export function useTheme() {
  const [mode, setModeState] = useState(readMode);
  const [system, setSystem] = useState(systemTheme);
  const setMode = useCallback((value) => {
    if (!MODES.includes(value)) return;
    setModeState(value);
    try { localStorage.setItem(KEY, value); } catch { /* storage may be unavailable */ }
  }, []);
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    const update = () => setSystem(media?.matches ? 'dark' : 'light');
    media?.addEventListener?.('change', update);
    return () => media?.removeEventListener?.('change', update);
  }, []);
  useEffect(() => {
    const sync = (event) => { if (event.key === KEY || event.key === null) setModeState(readMode()); };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  const theme = mode === 'system' ? system : mode;
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  return { mode, theme, setMode };
}
