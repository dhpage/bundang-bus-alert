import { useState } from 'react';
import { Bus, MapPin } from 'lucide-react';
import { parseTransitCard, transitCards } from '../../engine/transitCard.js';
import { Dialog } from './ChatDialogs.jsx';

function Card({ card }) {
  const station = card.kind === 'station';
  const Icon = station ? MapPin : Bus;
  return <span className="flex items-center gap-3 py-1 text-left">
    <Icon aria-hidden size={24} className="shrink-0" />
    <span className="min-w-0 break-words">
      <span className="block text-xs">{station ? '정류장' : '버스 노선'}</span>
      <b className="block">{card.name}{station ? '' : '번'}</b>
      {card.detail && <span className="block text-xs">{card.detail}</span>}
    </span>
  </span>;
}

export function MessageBody({ text }) {
  const card = parseTransitCard(text);
  return <p>{card ? <Card card={card} /> : text}</p>;
}

export function TransitShare({ route, station, ready, onSend }) {
  const [open, setOpen] = useState(false);
  const choices = transitCards(route, station);
  return <>
    <button type="button" aria-label="버스·정류장 카드 공유" onClick={() => setOpen(true)}><Bus size={18} /></button>
    {open && <Dialog title="암호화 카드 공유" close={() => setOpen(false)}>
      {choices.length === 0 && <p>홈에서 정류장이나 버스 노선을 먼저 선택해 주세요.</p>}
      {choices.map(card => <button type="button" disabled={!ready} key={card.kind}
        onClick={async () => { if (await onSend(JSON.stringify(card))) setOpen(false); }}>
        <Card card={card} />
      </button>)}
      <small>선택한 카드만 이 대화방에 암호화해 보냅니다.</small>
    </Dialog>}
  </>;
}
