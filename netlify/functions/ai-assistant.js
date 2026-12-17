import { AIRPORT_NOTICE, isAirportQuery } from '../../src/services/transitPolicy.js';
import { withCors } from './_lib/cors.js';
import { parseRouteDeparture } from '../../src/engine/routeTime.js';
import {
  LOCAL_SMART_MODE_NOTICE_KO,
  buildAiGroundingBundle,
  buildLocalSmartAnswerKo,
  parseAssistantRouteIntent,
} from '../../src/services/aiAssistantLocal.js';
import {
  errorEnvelope,
  jsonResponse,
  toKstIsoString,
} from './_lib/gbisClient.js';
import { cleanStr } from './_lib/normalizers.js';
import {
  findFastestArrivals,
  planMultiCandidateTransitRoutes,
} from './_lib/aiTransitTools.js';

const GEMINI_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
const GEMINI_TIMEOUT_MS = 4500;

function buildGeminiPromptPayload(query, bundle) {
  return {
    systemInstruction: {
      parts: [
        {
          text: 'Select the best candidate index. Reply with only one integer from the supplied list. No prose.',
        },
      ],
    },
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: JSON.stringify({
              query,
              candidates: bundle.routeCandidates.map((r, index) => ({
                index,
                type: r.type,
                duration: r.totalDurationMin,
                transfers: r.transferCount,
              })),
            }),
          },
        ],
      },
    ],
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
async function executeAiAssistantCore(event, deps = {}) {
  const fetchedAt = toKstIsoString();
  const method = String(event?.httpMethod || 'POST').toUpperCase();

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

  if (isAirportQuery(query)) {
    return jsonResponse(200, { ok: true, fetchedAt, data: {
      mode: 'LOCAL_SMART', answerKo: AIRPORT_NOTICE, actions: [], suggestedPrompts: [],
    } });
  }
  const context = body?.context && typeof body.context === 'object' ? body.context : {};
  const nowMs = deps.now == null ? Date.now() : new Date(deps.now).getTime();
  const intent = parseAssistantRouteIntent(query, context, nowMs);

  let plan = null;
  let fastestArrivals = null;
  let basisLabelKo = intent.basisLabelKo || null;
  let failureCode = null;

  if (intent.intentType === 'FASTEST_ARRIVAL') {
    try {
      const arrivalResult = await findFastestArrivals(
        {
          stationQuery: intent.arrivalStationQuery,
          context,
          maxStations: 3,
          maxResults: 5,
        },
        deps
      );
      fastestArrivals = arrivalResult.fastestArrivals;
      basisLabelKo = arrivalResult.basisLabelKo || basisLabelKo;
      failureCode = arrivalResult.failureCode;
    } catch {
      failureCode = 'UPSTREAM_ERROR';
    }
  } else if (intent.departAt && !Number.isFinite(parseRouteDeparture(intent.departAt))) {
    failureCode = 'INVALID_DEPARTURE_TIME';
  } else if (intent.origin && intent.destination) {
    try {
      const routeResult = await planMultiCandidateTransitRoutes({
        originInput: intent.origin,
        destInput: intent.destination,
        sortBy: intent.sortBy,
        departAt: intent.departAt,
        deps: { ...deps, now: nowMs },
      });
      plan = routeResult.plan;
      failureCode = routeResult.failureCode;
    } catch {
      failureCode = 'UPSTREAM_ERROR';
    }
  } else if (intent.intentType === 'TAXI_VS_BUS') {
    // Initial state without origin/destination returns guidance + suggestedPrompts (not an error).
    failureCode = null;
  } else {
    failureCode = 'STATION_NOT_FOUND';
  }

  // Do not pass client-provided plans, arrivals, or Gemini free text through.
  let bundle = buildAiGroundingBundle({
    query,
    plan,
    intent,
    fastestArrivals,
    basisLabelKo,
    failureCode,
  });

  const choice = bundle.routeCandidates.length
    ? await callGeminiAssistant({
        apiKey: cleanStr(
          deps.geminiApiKey !== undefined ? deps.geminiApiKey : process.env.GEMINI_API_KEY
        ),
        fetchImpl: deps.fetchImpl || globalThis.fetch,
        query,
        bundle,
      })
    : null;

  const index = /^\d+$/.test(choice || '') ? Number(choice) : -1;
  const isGemini = index >= 0 && index < bundle.routeCandidates.length;
  if (isGemini && index !== 0) {
    const candidates = [...bundle.routeCandidates];
    candidates.unshift(...candidates.splice(index, 1));
    bundle = buildAiGroundingBundle({
      query,
      plan: { ...plan, candidates },
      intent,
      fastestArrivals,
      basisLabelKo,
      failureCode,
    });
  }

  const mode = isGemini ? 'GEMINI' : 'LOCAL_SMART';
  const provider = isGemini ? 'GEMINI' : 'LOCAL_SMART_ENGINE';
  const isFallbackMode = !isGemini;
  const modeNoticeKo = isGemini ? null : LOCAL_SMART_MODE_NOTICE_KO;
  const answerKo = buildLocalSmartAnswerKo(bundle);

  return jsonResponse(200, {
    ok: true,
    provider,
    fetchedAt,
    data: {
      mode,
      isFallbackMode,
      modeNoticeKo,
      intentType: bundle.intentType,
      failureCode: bundle.failureCode,
      departAt: bundle.departAt,
      serviceStatus: bundle.serviceStatus,
      firstDeparture: bundle.firstDeparture,
      taxiAlternative: bundle.taxiAlternative,
      basisLabelKo: bundle.basisLabelKo,
      answerKo,
      highlights: bundle.highlights,
      summaryBadges: bundle.summaryBadges,
      comparison: bundle.comparison,
      recommendedRoute: bundle.recommendedRoute,
      fastestArrivals: bundle.fastestArrivals,
      suggestedPrompts: bundle.suggestedPrompts,
      actions: bundle.actions,
    },
    error: null,
  });
}

export const executeAiAssistant = withCors(executeAiAssistantCore, 'POST');

export async function handler(event) {
  return executeAiAssistant(event);
}
