import { formatCountDay, formatCountNumber, formatCountTime } from '@/lib/stock-count-format';
import type { StockSyncPreview } from '@/types';

export function signed(quantity: number) {
  return (quantity > 0 ? '+' : '') + formatCountNumber(quantity);
}

export function SyncSummary({ data, applied = false }: { data: StockSyncPreview; applied?: boolean }) {
  const { day, countedAt, quantity, stockAtCount, incoming, outgoing, movementCount, before, after, blockedReason } = data;
  return (
    <div className="space-y-3 text-sm text-zinc-300 tabular-nums">
      <div className="space-y-1">
        <div className="text-xs text-zinc-400">Sayım · {formatCountDay(day, false)} · {formatCountTime(countedAt)}</div>
        <div className="flex flex-wrap justify-between gap-x-2">
          <span>Sayım günü ilk stok</span>
          <strong className="text-white">{formatCountNumber(stockAtCount)}</strong>
        </div>
        <div className="flex flex-wrap justify-between gap-x-2">
          <span>Sayılan adet</span>
          <strong className="text-white">{formatCountNumber(quantity)}</strong>
        </div>
      </div>
      <div className="space-y-2 rounded-lg bg-zinc-900 px-3 py-2">
        <p>Sayım sonrasında <strong className="text-white">{formatCountNumber(movementCount)} işlem</strong> oldu.</p>
        <div className="flex flex-wrap justify-between gap-x-3 gap-y-1">
          <span>Giriş <strong className="text-emerald-400">{signed(incoming)}</strong></span>
          <span>Çıkış <strong className="text-rose-400">{signed(-outgoing)}</strong></span>
          <span>Net <strong className="text-white">{signed(incoming - outgoing)}</strong></span>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>{applied ? 'Eşitleme anındaki stok' : 'Güncel stok'}</span>
        <span className="text-lg font-semibold text-white">
          {formatCountNumber(before)}
          {!blockedReason && <> → {formatCountNumber(after)} <span className="text-sm text-zinc-400">({signed(after - before)})</span></>}
        </span>
      </div>
      {blockedReason && <p role="alert" className="rounded-lg bg-amber-500/10 p-3 text-amber-200">{blockedReason}</p>}
    </div>
  );
}
