import { useState } from 'react';
import {
  ArrowRightLeft,
  Bot,
  CheckCircle2,
  Send,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { evaluateTransferOption } from '../../engine/index.js';

const PLANNED_TOOLS = [
  {
    name: 'get_station_arrivals',
    engineRef: 'calculateAdjustedEta',
    desc: '정류소 실시간 도착 + 신호·돌발 보정 ETA 조회',
  },
  {
    name: 'get_active_buses_on_route',
    engineRef: 'evaluateCrowdingScore',
    desc: '노선 운행 차량 위치 + 혼잡도·좌석 쾌적 점수 조회',
  },
  {
    name: 'get_nearby_signals_and_incidents',
    engineRef: 'NormalizedSignal / Incident',
    desc: '교차로 신호 잔여시간(V2X/KLID) 및 돌발 지연 조회',
  },
  {
    name: 'analyze_transfer_plan',
    engineRef: 'evaluateTransferOption',
    desc: '두 노선 간 도보 포함 환승 여유시간·성공 점수 정밀 계산',
  },
];

const SAMPLE_PROMPTS = [
  {
    id: 'seohyeon-transfer',
    question: '서현역에서 380번 타고 수내역에서 1500-2번으로 환승 여유 있나요?',
    tools: ['get_station_arrivals', 'analyze_transfer_plan'],
    previewLegA: { rawEtaSec: 180, routeName: '380' },
    previewLegB: { rawEtaSec: 540, routeName: '1500-2' },
    walkSec: 120,
  },
  {
    id: 'comfort-check',
    question: '지금 오는 380번과 다음 차 중 덜 붐비고 저상인 버스 추천해 줘.',
    tools: ['get_station_arrivals', 'get_active_buses_on_route'],
    previewLegA: { rawEtaSec: 180, routeName: '380' },
    previewLegB: { rawEtaSec: 480, routeName: '380(다음차)' },
    walkSec: 60,
  },
  {
    id: 'signal-delay',
    question: '판교역 방향 교차로 신호 대기 포함하면 실제 도착 시간이 얼마나 늘어나?',
    tools: ['get_station_arrivals', 'get_nearby_signals_and_incidents'],
    previewLegA: { rawEtaSec: 240, routeName: '380' },
    previewLegB: { rawEtaSec: 420, routeName: '환승 노선' },
    walkSec: 120,
  },
];

export function AgentPlaceholderPanel({
  selectedStation = null,
  route = null,
  arrivals = [],
  className = '',
}) {
  const [selectedSampleId, setSelectedSampleId] = useState(SAMPLE_PROMPTS[0].id);
  const activeSample =
    SAMPLE_PROMPTS.find((item) => item.id === selectedSampleId) || SAMPLE_PROMPTS[0];

  const primaryArrival = Array.isArray(arrivals) && arrivals[0]?.firstBus ? arrivals[0] : null;
  const legAInput = primaryArrival
    ? {
        rawEtaSec: primaryArrival.firstBus.rawEtaSec,
        routeName: primaryArrival.routeName || route?.routeName || '380',
      }
    : activeSample.previewLegA;

  const legBInput =
    primaryArrival?.secondBus && activeSample.id === 'comfort-check'
      ? {
          rawEtaSec: primaryArrival.secondBus.rawEtaSec,
          routeName: `${primaryArrival.routeName || '380'} 다음차`,
        }
      : activeSample.previewLegB;

  const sampleTransferEval = evaluateTransferOption({
    legA: legAInput,
    legB: legBInput,
    walkSec: activeSample.walkSec,
  });

  const feasibilityBadgeCls =
    sampleTransferEval.feasibility === 'SAFE'
      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
      : sampleTransferEval.feasibility === 'TIGHT'
        ? 'bg-amber-100 text-amber-800 border-amber-200'
        : 'bg-rose-100 text-rose-800 border-rose-200';

  const feasibilityLabel =
    sampleTransferEval.feasibility === 'SAFE'
      ? '환승 여유 (SAFE)'
      : sampleTransferEval.feasibility === 'TIGHT'
        ? '환승 빠듯 (TIGHT)'
        : '환승 주의 (RISKY)';

  return (
    <section
      aria-labelledby="ai-agent-placeholder-title"
      className={`bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden ${className}`}
    >
      {/* 상단 헤더 */}
      <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-emerald-950 text-white px-4 py-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
            <Bot className="w-4.5 h-4.5 text-emerald-300" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 id="ai-agent-placeholder-title" className="text-sm font-bold tracking-tight">
                내장 AI 교통 비서
              </h2>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-400/20 text-amber-200 border border-amber-300/30">
                <Sparkles className="w-3 h-3" aria-hidden="true" />
                AI 교통 비서 연결 예정
              </span>
            </div>
            <p className="text-[11px] text-slate-300 mt-0.5">
              4단계에서 <code className="font-mono text-emerald-300">netlify/functions/agent.js</code> Function Calling 연동 예정
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-400/30">
          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
          순수 계산 엔진 준비 완료
        </span>
      </div>

      <div className="p-4 space-y-4">
        {/* 연동 예정 4대 도구 */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-slate-700 inline-flex items-center gap-1.5">
              <Wrench className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              <span>연동 예정 Function Calling 4대 도구</span>
            </h3>
            <span className="text-[11px] text-slate-400">Hallucination 방지 직결 구조</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {PLANNED_TOOLS.map((tool) => {
              const isHighlighted = activeSample.tools.includes(tool.name);
              return (
                <div
                  key={tool.name}
                  className={`rounded-xl border px-3 py-2.5 transition ${
                    isHighlighted
                      ? 'bg-emerald-50/70 border-emerald-200'
                      : 'bg-slate-50/80 border-slate-200/80'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <code className="text-[11px] font-mono font-bold text-slate-900 truncate">
                      {tool.name}
                    </code>
                    <CheckCircle2
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isHighlighted ? 'text-emerald-600' : 'text-slate-400'
                      }`}
                      aria-hidden="true"
                    />
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1 leading-snug">{tool.desc}</p>
                  <span className="inline-block mt-1.5 text-[10px] font-mono font-medium px-1.5 py-0.5 rounded bg-white text-slate-500 border border-slate-200/80">
                    {tool.engineRef}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* 예시 질문 미리보기 UI */}
        <div className="space-y-2.5 pt-1 border-t border-slate-100">
          <p className="text-xs font-bold text-slate-700">예시 질문 미리보기</p>
          <div className="flex flex-wrap gap-1.5">
            {SAMPLE_PROMPTS.map((sample) => {
              const isSelected = sample.id === activeSample.id;
              return (
                <button
                  key={sample.id}
                  type="button"
                  onClick={() => setSelectedSampleId(sample.id)}
                  aria-pressed={isSelected}
                  className={`text-left text-[11px] font-medium px-2.5 py-1.5 rounded-xl border transition cursor-pointer ${
                    isSelected
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  &ldquo;{sample.question}&rdquo;
                </button>
              );
            })}
          </div>

          {/* 엔진 사전 계산 미리보기 박스 */}
          <div className="rounded-xl bg-slate-50 border border-slate-200/90 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                <ArrowRightLeft className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                <span>
                  {selectedStation?.stationName
                    ? `${selectedStation.stationName} 기준 엔진 미리보기`
                    : '환승 엔진(evaluateTransferOption) 사전 시뮬레이션'}
                </span>
              </span>
              <span
                className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${feasibilityBadgeCls}`}
              >
                {feasibilityLabel}
              </span>
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">{sampleTransferEval.summaryKo}</p>
          </div>
        </div>

        {/* 4단계 비활성 입력창 미리보기 */}
        <div className="flex items-center gap-2 pt-1">
          <input
            type="text"
            disabled
            readOnly
            value=""
            placeholder="4단계 AI 교통 비서 연동 후 직접 질문할 수 있습니다..."
            aria-label="AI 교통 비서 질문 입력 (4단계 연동 예정)"
            className="flex-1 h-10 px-3.5 rounded-xl border border-slate-200 bg-slate-100/80 text-xs text-slate-400 cursor-not-allowed"
          />
          <button
            type="button"
            disabled
            aria-label="전송 (4단계 연동 예정)"
            className="h-10 px-3.5 rounded-xl bg-slate-200 text-slate-500 text-xs font-semibold inline-flex items-center gap-1 cursor-not-allowed shrink-0"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            <span>대기 중</span>
          </button>
        </div>
      </div>
    </section>
  );
}

export default AgentPlaceholderPanel;
