import { AIRPORT_NOTICE, isAirportQuery } from './transitPolicy.js';
/**
 * Frontend client for /api/ai-assistant with automatic Smart Local AI fallback
 * when offline, in vite preview, or when serverless functions return 503/network error.
 */

import { buildLocalAiAssistantPayload } from './aiAssistantLocal.js';
import { buildFunctionUrl } from './apiBase.js';
import { getKstIsoString } from './mockBundangData.js';

const DEFAULT_TIMEOUT_MS = 9500;

export async function askAiTrafficAssistant({
  query,
  context = {},
  signal,
  baseUrl,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const trimmedQuery = String(query || '').trim();
  if (isAirportQuery(trimmedQuery)) return { ok: true, mode: 'LOCAL_SMART', answerKo: AIRPORT_NOTICE, actions: [] };
  if (!trimmedQuery) {
    const emptyPayload = buildLocalAiAssistantPayload({ query: '', context });
    return {
      ok: true,
      provider: 'LOCAL_SMART_ENGINE',
      fetchedAt: getKstIsoString(),
      ...emptyPayload,
    };
  }

  const url = buildFunctionUrl('ai-assistant', null, { baseUrl });
  const timeoutController = new AbortController();
  const timerId = setTimeout(() => timeoutController.abort(new Error('REQUEST_TIMEOUT')), timeoutMs);

  const forwardAbort = () => timeoutController.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timerId);
      throw signal.reason instanceof Error ? signal.reason : new Error('Aborted');
    }
    signal.addEventListener('abort', forwardAbort, { once: true });
  }

  const buildClientFallback = () => ({
    ok: true,
    provider: 'LOCAL_SMART_ENGINE',
    fetchedAt: getKstIsoString(),
    ...buildLocalAiAssistantPayload({
      query: trimmedQuery,
      context,
      isNetworkFallback: true,
    }),
  });

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      cache: 'no-store',
      body: JSON.stringify({ query: trimmedQuery, context }),
      signal: timeoutController.signal,
    });

    const rawText = await response.text();
    let parsed = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      return buildClientFallback();
    }

    if (!response.ok || !parsed || parsed.ok !== true || !parsed.data) {
      return buildClientFallback();
    }

    const data = parsed.data;
    return {
      ok: true,
      provider: parsed.provider || (data.mode === 'GEMINI' ? 'GEMINI' : 'LOCAL_SMART_ENGINE'),
      fetchedAt: parsed.fetchedAt || getKstIsoString(),
      mode: data.mode || 'LOCAL_SMART',
      isFallbackMode: Boolean(data.isFallbackMode),
      modeNoticeKo: data.modeNoticeKo ?? null,
      intentType: data.intentType || 'ROUTE_QUERY',
      failureCode: data.failureCode ?? null,
      departAt: data.departAt ?? null,
      serviceStatus: data.serviceStatus ?? null,
      firstDeparture: data.firstDeparture ?? null,
      taxiAlternative: data.taxiAlternative ?? null,
      basisLabelKo: data.basisLabelKo ?? null,
      answerKo: data.answerKo || '',
      highlights: Array.isArray(data.highlights) ? data.highlights : [],
      summaryBadges: Array.isArray(data.summaryBadges) ? data.summaryBadges : [],
      comparison: data.comparison ?? null,
      recommendedRoute: data.recommendedRoute ?? null,
      fastestArrivals: Array.isArray(data.fastestArrivals) ? data.fastestArrivals : [],
      suggestedPrompts: Array.isArray(data.suggestedPrompts) ? data.suggestedPrompts : [],
      actions: Array.isArray(data.actions) ? data.actions : [],
    };
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    return buildClientFallback();
  } finally {
    clearTimeout(timerId);
    if (signal) {
      signal.removeEventListener('abort', forwardAbort);
    }
  }
}
