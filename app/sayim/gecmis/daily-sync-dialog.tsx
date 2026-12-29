'use client';

import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { applyDailySync, previewDailySync } from '@/lib/stock-counts';
import { formatCountDay, formatCountNumber as number, formatCountTime } from '@/lib/stock-count-format';
import { useStockStore } from '@/lib/store';
import type { DailySyncPreview, StockSyncPreview } from '@/types';
import { signed } from './sync-summary';

function Summary({ rows }: { rows: StockSyncPreview[] }) {
  const plus = rows.filter((row) => row.after > row.before);
  const minus = rows.filter((row) => row.after < row.before);
  const sum = (items: StockSyncPreview[]) => items.reduce((total, row) => total + row.after - row.before, 0);
  return (
    <div className="grid grid-cols-2 gap-2 text-sm tabular-nums">
      <div className="rounded-lg bg-rose-500/10 px-3 py-2 text-rose-300">
        <div className="text-xs">Eksik · {number(minus.length)} kayıt</div>
        <strong>{signed(sum(minus))} adet</strong>
      </div>
      <div className="rounded-lg bg-emerald-500/10 px-3 py-2 text-emerald-300">
        <div className="text-xs">Fazla · {number(plus.length)} kayıt</div>
        <strong>{signed(sum(plus))} adet</strong>
      </div>
    </div>
  );
}

export function DailySyncDialog({ day, close }: { day: string; close: () => void }) {
  const [plan, setPlan] = useState<DailySyncPreview | null>(null);
  const [selected, setSelected] = useState(new Set<string>());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const submitting = useRef(false);

  useEffect(() => {
    let cancelled = false;
    toast.dismiss();
    previewDailySync(day).then((res) => {
      if (cancelled) return;
      if (res.plan) setPlan(res.plan);
      else setError(res.error || 'Önizleme alınamadı.');
    }).catch(() => {
      if (!cancelled) setError('Önizleme alınamadı. Bağlantınızı kontrol edin.');
    });
    return () => { cancelled = true; };
  }, [day, attempt]);

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function confirm(mode: 'all' | 'selected') {
    if (submitting.current || !plan || error) return;
    const rows = mode === 'all' ? plan.ready : plan.ready.filter((row) => selected.has(row.entryId));
    if (!rows.length) return;
    submitting.current = true;
    setBusy(true);
    try {
      const result = await applyDailySync(day, rows, mode);
      if (!result.success) {
        setError(result.error || 'İşlem doğrulanamadı. Eşitleme geçmişini kontrol edin.');
        return;
      }
      const stocks = new Map(rows.map((row) => [row.itemId, row.after]));
      useStockStore.setState((state) => ({
        items: state.items.map((item) => stocks.has(item.id) ? { ...item, quantity: stocks.get(item.id)! } : item),
      }));
      toast.success(number(rows.length) + ' sayım eşitlendi.', { description: 'Sayım sonrası giriş ve çıkışlar korundu.' });
      close();
    } catch {
      setError('Sonuç doğrulanamadı. Tekrar denemeden önce eşitleme geçmişini kontrol edin.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !submitting.current) close(); }}>
      <DialogContent
        className="flex max-h-[94dvh] w-[calc(100%-1rem)] max-w-2xl flex-col gap-0 overflow-hidden rounded-xl border-zinc-700 p-0"
        onOpenAutoFocus={(event) => { event.preventDefault(); (event.target as HTMLElement).focus(); }}
        onPointerDownOutside={(event) => event.preventDefault()}
      >
        <header className="shrink-0 space-y-1 border-b border-zinc-800 p-3 pr-10 sm:p-4 sm:pr-10">
          <DialogTitle className="leading-snug">Toplu stok eşitleme</DialogTitle>
          <DialogDescription className="text-zinc-300">
            {formatCountDay(day, false)}{plan && !error ? ' · ' + number(plan.ready.length) + ' kayıt eşitlenebilir' : ''}
          </DialogDescription>
        </header>
        <div className="min-h-0 overflow-y-auto overscroll-contain" aria-busy={busy}>
          {error ? (
            <p role="alert" className="p-4 text-sm text-rose-300">{error}</p>
          ) : !plan ? (
            <p role="status" className="flex items-center gap-2 p-6 text-sm"><Loader2 className="size-4 animate-spin" /> Stoklar kontrol ediliyor…</p>
          ) : (
            <>
              <div className="space-y-3 p-3 text-sm text-zinc-300 sm:p-4">
                {plan.ready.length ? (
                  <>
                    <Summary rows={plan.ready} />
                    <p>Günün tamamı incelendi. Tümünü eşitle, aşağıdaki {number(plan.ready.length)} kaydın stoğunu değiştirir. Sayım sonrası giriş ve çıkışlar korunur.</p>
                  </>
                ) : <p>Eşitlenecek kayıt yok.</p>}
                <p className="text-xs text-zinc-400">
                  {number(plan.synced)} eşitlenmiş · {number(plan.aligned)} stokla uyumlu · {number(plan.skipped.length)} işlem dışı
                </p>
                {plan.skipped.length > 0 && (
                  <details className="rounded-lg bg-amber-500/10 p-3 text-xs text-amber-200">
                    <summary className="cursor-pointer font-medium">İşlem dışı kalan kayıtlar ({number(plan.skipped.length)})</summary>
                    {plan.skipped.map((row) => (
                      <div key={row.entryId} className="mt-2 break-words">
                        <strong>{row.name} {row.code}</strong> · {row.reason}
                      </div>
                    ))}
                  </details>
                )}
                {plan.ready.length > 0 && <p className="text-xs">Yalnızca belirli ürünleri eşitlemek için işaretleyin.</p>}
              </div>
              <ul className="divide-y divide-zinc-800 border-t border-zinc-800">
                {plan.ready.map((row) => {
                  const diff = row.after - row.before;
                  return (
                    <li key={row.entryId}>
                      <label className="flex cursor-pointer items-start gap-3 p-3 hover:bg-zinc-900 has-checked:bg-violet-500/10 sm:p-4">
                        <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-violet-500" disabled={busy}
                          checked={selected.has(row.entryId)} onChange={() => toggle(row.entryId)} />
                        <span className="min-w-0 flex-1 space-y-1 break-words text-xs text-zinc-400">
                          <span className="flex flex-wrap justify-between gap-x-2 text-sm font-semibold">
                            <span className="min-w-0 text-white">{row.name}</span>
                            <span className={diff < 0 ? 'text-rose-400' : 'text-emerald-400'}>{signed(diff)} adet</span>
                          </span>
                          <span className="block">{[row.stockCode, row.barcode, formatCountDay(row.day, false), formatCountTime(row.countedAt)].filter(Boolean).join(' · ')}</span>
                          <span className="block">Sayım günü stok {number(row.stockAtCount)} · Sayılan {number(row.quantity)}</span>
                          <span className="block font-medium text-zinc-200">Güncel stok {number(row.before)} → {number(row.after)} adet</span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
        <footer className="shrink-0 space-y-2 border-t border-zinc-700 bg-zinc-950 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {busy ? (
            <p role="status" className="flex h-12 items-center justify-center gap-2 text-sm"><Loader2 className="size-4 animate-spin" /> Stoklar eşitleniyor…</p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="ghost" className="h-11 px-2 text-zinc-300" onClick={close}>Vazgeç</Button>
              {error ? (
                <Button className="h-11 flex-1" onClick={() => { setError(''); setPlan(null); setSelected(new Set()); setAttempt(attempt + 1); }}>Önizlemeyi yenile</Button>
              ) : plan && plan.ready.length > 0 && (
                <>
                  <Button variant="outline" className="h-11 flex-1 px-2 text-xs sm:text-sm" disabled={!selected.size} onClick={() => void confirm('selected')}>
                    Eşitle ({number(selected.size)})
                  </Button>
                  <Button className="h-11 flex-1 px-2 text-xs sm:text-sm" onClick={() => void confirm('all')}>
                    Tümünü eşitle ({number(plan.ready.length)})
                  </Button>
                </>
              )}
            </div>
          )}
        </footer>
      </DialogContent>
    </Dialog>
  );
}
