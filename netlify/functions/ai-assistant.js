import {
  LOCAL_SMART_MODE_NOTICE_KO,
  buildAiGroundingBundle,
  buildLocalSmartAnswerKo,
  parseAssistantRouteIntent,
} from '../../src/services/aiAssistantLocal.js';
import {
  RESPONSE_HEADERS,
  errorEnvelope,
  jsonResponse,
  toKstIsoString,
} from './_lib/gbisClient.js';
import { cleanStr } from './_lib/normalizers.js';
import { executeRoutePlan } from './route-plan.js';
import { executeGbisArrival } from './gbis-arrival.js';
import { executeGbisStation } from './gbis-station.js';

const GEMINI_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
const GEMINI_TIMEOUT_MS = 4500;

function buildGeminiPromptPayload(query, bundle) {
  return {
    systemInstruction: { parts: [{ text: 'Select the best candidate index. Reply with only one integer from the supplied list. No prose.' }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify({ query, candidates: bundle.routeCandidates.map((r, index) => ({ index, type: r.type, duration: r.totalDurationMin, transfers: r.transferCount })) }) }] }],
    generationConfig: { temperature: 0, maxOutputTokens: 8 },
  };
}

async function callGeminiAssistant({ apiKey, fetchImpl, query, bundle }) {
  if (!apiKey || typeof fetchImpl !== 'function') {
    return null;
  }

  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

  try {
    const response = await fetchImpl(GEMINI_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(buildGeminiPromptPayload(query, bundle)),
      signal: controller.signal,
    });

    if (!response || !response.ok) {
      return null;
    }

    const parsed = await response.json().catch(() => null);
    const parts = parsed?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return null;

    const text = parts
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('')
      .trim();

    return text || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timerId);
  }
}

/**
 * Core handler logic for /api/ai-assistant (supports DI for unit testing).
 */
export async function executeAiAssistant(event, deps = {}) {
  const fetchedAt = toKstIsoString();
  const method = String(event?.httpMethod || 'POST').toUpperCase();

  if (method === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: {
        ...RESPONSE_HEADERS,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
      body: '',
    };
  }

  if (method !== 'POST') {
    return jsonResponse(
      405,
      errorEnvelope('METHOD_NOT_ALLOWED', 'POST 요청만 지원합니다.', false, fetchedAt)
    );
  }

  let body = {};
  try {
    body =
      typeof event?.body === 'string'
        ? JSON.parse(event.body || '{}')
        : event?.body && typeof event.body === 'object'
          ? event.body
          : {};
  } catch {
    return jsonResponse(
      400,
      errorEnvelope('INVALID_JSON', '요청 본문이 올바른 JSON 형식이 아닙니다.', false, fetchedAt)
    );
  }

  const query = cleanStr(body?.query);
  if (!query) {
    return jsonResponse(
      400,
      errorEnvelope('INVALID_PARAMETER', '질문(query) 내용을 입력해 주세요.', false, fetchedAt)
    );
  }

  const context = body?.context && typeof body.context === 'object' ? body.context : {};
  const intent = parseAssistantRouteIntent(query, context);
  let plan = null;
  if (intent.origin && intent.destination) {
    const response = await executeRoutePlan({ httpMethod: 'POST', body: JSON.stringify(intent) }, deps);
    try { const parsed = JSON.parse(response.body); if (response.statusCode === 200 && parsed.ok) plan = parsed.data; } catch { /* unavailable */ }
  }
  // Do not pass client-provided plans, arrivals, or Gemini free text through.
  let bundle = buildAiGroundingBundle({ query, plan });
  const choice = bundle.routeCandidates.length ? await callGeminiAssistant({ apiKey: cleanStr(deps.geminiApiKey !== undefined ? deps.geminiApiKey : process.env.GEMINI_API_KEY), fetchImpl: deps.fetchImpl || globalThis.fetch, query, bundle }) : null;
  const index = /^\d+$/.test(choice || '') ? Number(choice) : -1;
  const isGemini = index >= 0 && index < bundle.routeCandidates.length;
  if (isGemini && index !== 0) {
    const candidates = [...bundle.routeCandidates];
    candidates.unshift(...candidates.splice(index, 1));
    bundle = buildAiGroundingBundle({ query, plan: { ...plan, candidates } });
  }
  const mode = isGemini ? 'GEMINI' : 'LOCAL_SMART';
  const provider = isGemini ? 'GEMINI' : 'LOCAL_SMART_ENGINE';
  const isFallbackMode = !isGemini;
  const modeNoticeKo = isGemini ? null : LOCAL_SMART_MODE_NOTICE_KO;
  let answerKo = buildLocalSmartAnswerKo(bundle);
  if (!plan && /도착|가장 빠른|몇 분|언제/.test(query)) {
    let stationId = cleanStr(context.selectedStation?.stationId);
    const keyword = query.match(/^([가-힣A-Za-z0-9.\-]+?)(?:에서|에|의|\s)/)?.[1];
    if (keyword) {
      const result = await executeGbisStation({ httpMethod: 'GET', queryStringParameters: { keyword } }, deps);
      try { const parsed = JSON.parse(result.body); stationId = parsed.data?.stations?.[0]?.stationId || ''; } catch { stationId = ''; }
    }
    if (stationId) {
      const result = await executeGbisArrival({ httpMethod: 'GET', queryStringParameters: { stationId } }, deps);
      try {
        const parsed = JSON.parse(result.body);
        const arrival = parsed.ok && Array.isArray(parsed.data) ? parsed.data.find(item => item.firstBus && Number.isFinite(item.firstBus.rawEtaSec)) : null;
        if (arrival) answerKo = `${arrival.stationName} 정류장의 ${arrival.routeName}번 버스는 약 ${Math.max(1, Math.ceil(arrival.firstBus.rawEtaSec / 60))}분 후 도착 예정입니다.`;
      } catch { /* leave unverifiable answer */ }
    }
  }

  return jsonResponse(200, {
    ok: true,
    provider,
    fetchedAt,
    data: {
      mode,
      isFallbackMode,
      modeNoticeKo,
      answerKo,
      highlights: bundle.highlights,
      comparison: bundle.comparison,
      recommendedRoute: bundle.recommendedRoute,
      actions: bundle.actions,
    },
    error: null,
  });
}

export async function handler(event) {
  return executeAiAssistant(event);
}
