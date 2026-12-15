import {
  LOCAL_SMART_MODE_NOTICE_KO,
  buildAiGroundingBundle,
  buildLocalSmartAnswerKo,
} from '../../src/services/aiAssistantLocal.js';
import {
  RESPONSE_HEADERS,
  errorEnvelope,
  jsonResponse,
  toKstIsoString,
} from './_lib/gbisClient.js';
import { cleanStr } from './_lib/normalizers.js';

const GEMINI_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
const GEMINI_TIMEOUT_MS = 4500;

function buildGeminiPromptPayload(query, bundle) {
  const groundedFacts = {
    query,
    recommendedRoute: bundle.recommendedRoute
      ? {
          type: bundle.recommendedRoute.type,
          summaryKo: bundle.recommendedRoute.summaryKo,
          totalDurationMin: bundle.recommendedRoute.totalDurationMin,
          totalStops: bundle.recommendedRoute.totalStops,
          busFareKrw: bundle.recommendedRoute.busFareKrw,
          transferStation: bundle.recommendedRoute.transferStation
            ? {
                stationName: bundle.recommendedRoute.transferStation.stationName,
                walkMeters: bundle.recommendedRoute.transferStation.walkMeters,
                feasibility: bundle.recommendedRoute.transferStation.feasibility,
              }
            : null,
          busLegs: bundle.recommendedRoute.legs
            .filter((l) => l.mode === 'BUS')
            .map((l) => ({
              routeName: l.routeName,
              boardStation: l.boardStation?.stationName,
              alightStation: l.alightStation?.stationName,
              stopCount: l.stopCount,
              waitSec: l.waitSec,
              rideSec: l.rideSec,
            })),
        }
      : null,
    taxiComparison: bundle.comparison,
    selectedStation: bundle.targetStation
      ? {
          stationId: bundle.targetStation.stationId,
          stationName: bundle.targetStation.stationName,
        }
      : null,
    stationGuidance: bundle.stationGuidance
      ? {
          titleKo: bundle.stationGuidance.titleKo,
          messageKo: bundle.stationGuidance.messageKo,
        }
      : null,
    topArrivals: bundle.topArrivals,
    mentionedRoutes: bundle.mentionedRoutes.slice(0, 3),
    highlights: bundle.highlights,
  };

  const systemInstructionText =
    '당신은 성남·분당 버스 알리미의 AI 교통 비서입니다. 반드시 제공된 JSON 근거 데이터에 있는 노선 번호, 정류장 이름, 도착 시간, 버스·택시 요금만 사용해 2~4문장의 간결하고 친절한 한국어 브리핑을 작성하세요. 근거에 없는 노선이나 수치를 지어내지 마세요.';

  return {
    systemInstruction: {
      parts: [{ text: systemInstructionText }],
    },
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: `사용자 질문: ${query}\n\n근거 데이터(JSON):\n${JSON.stringify(groundedFacts)}`,
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.3,
      maxOutputTokens: 320,
    },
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
  const bundle = buildAiGroundingBundle({ query, context });

  const apiKey = cleanStr(
    deps.geminiApiKey !== undefined ? deps.geminiApiKey : process.env.GEMINI_API_KEY
  );
  const fetchImpl = deps.fetchImpl || globalThis.fetch;

  const geminiText = await callGeminiAssistant({ apiKey, fetchImpl, query, bundle });
  const isGemini = Boolean(geminiText);
  const mode = isGemini ? 'GEMINI' : 'LOCAL_SMART';
  const provider = isGemini ? 'GEMINI' : 'LOCAL_SMART_ENGINE';
  const isFallbackMode = !isGemini;
  const modeNoticeKo = isGemini ? null : LOCAL_SMART_MODE_NOTICE_KO;
  const answerKo = isGemini ? geminiText : buildLocalSmartAnswerKo(bundle);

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
