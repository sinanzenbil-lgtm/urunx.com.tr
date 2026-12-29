'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { applyStockSync, previewStockSync, removeStockCount, updateStockCount } from '@/lib/stock-counts';
import { formatCountDay, formatCountNumber, formatCountTime } from '@/lib/stock-count-format';
import { useStockStore } from '@/lib/store';
import type { StockCountReportEntry, StockSyncPreview, StockSyncRecord } from '@/types';
import { actionError } from './history-list';
import { SyncSummary } from './sync-summary';

export type CountAction = 'edit' | 'delete' | 'sync';

interface DialogProps {
  action: CountAction;
  entry: StockCountReportEntry;
  close: () => void;
  reload: () => void;
  updateRows: (change: (rows: StockCountReportEntry[]) => StockCountReportEntry[]) => void;
}

const titles = {
  edit: 'Sayılan adedi güncelle',
  delete: 'Sayım kaydı silinsin mi?',
  sync: 'Stok sayıma göre eşitlensin mi?',
};
const buttons = { edit: 'Güncelle', delete: 'Kaydı sil', sync: 'Evet, eşitle' };

export function CountDialog({ entry, action, close, reload, updateRows }: DialogProps) {
  const [draft, setDraft] = useState(String(entry.quantity));
  const [preview, setPreview] = useState<StockSyncPreview | null>(null);
  const [record, setRecord] = useState<StockSyncRecord | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const valid = /^\d{1,6}$/.test(draft);

  useEffect(() => {
    toast.dismiss();
    if (action !== 'sync') return;
    let cancelled = false;
    previewStockSync(entry.id).then((res) => {
      if (cancelled) return;
      const next = res.preview;
      if (!res.success || !next) setError(actionError(res.error));
      else if (next.itemId !== entry.itemId || next.quantity !== entry.quantity || next.day !== entry.day) {
        setError('Sayım kaydı değişti. Listeyi yenileyip doğru kaydı seçin.');
      } else setPreview(next);
    }).catch(() => {
      if (!cancelled) setError('Stok bilgisi alınamadı. İşlem yapılmadı.');
    });
    return () => { cancelled = true; };
  }, [action, entry]);

  function dismiss() {
    if (busy) return;
    if (error || preview?.blockedReason) reload();
    close();
  }

  async function submit() {
    if (busy || error || record) return;
    const { id, revision } = entry;
    setBusy(true);
    try {
      if (action === 'sync') {
        if (!preview || preview.blockedReason) return;
        const res = await applyStockSync(preview);
        const saved = res.record;
        if (!res.success || !saved) return setError(actionError(res.error));
        setRecord(saved);
        useStockStore.getState().updateItem(saved.itemId, { quantity: saved.after });
        updateRows((rows) => rows.map((row) => row.itemId === saved.itemId ? {
          ...row,
          currentStock: saved.after,
          matchedQuantity: row.id === id ? saved.quantity : row.matchedQuantity,
        } : row));
        return;
      }
      if (action === 'edit') {
        if (!valid) return;
        const res = await updateStockCount({ entryId: id, revision, quantity: Number(draft) });
        const edited = res.entry;
        if (!res.success || !edited) return setError(actionError(res.error));
        updateRows((rows) => rows.map((row) => row.id === id ? edited : row));
        toast.success('Sayılan adet güncellendi');
      } else {
        const res = await removeStockCount(id, revision);
        if (!res.success) return setError(actionError(res.error));
        updateRows((rows) => rows.filter((row) => row.id !== id));
        toast.success('Sayım kaydı silindi');
      }
      close();
    } catch {
      setError('İşlemin sonucu doğrulanamadı. Tekrar işlem yapmadan önce listeyi ve eşitleme geçmişini kontrol edin.');
    } finally {
      setBusy(false);
    }
  }

  const time = formatCountDay(entry.day, false) + ' · ' + formatCountTime(entry.createdAt);
  const finished = Boolean(error || record || preview?.blockedReason);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) dismiss(); }}>
      <DialogContent className="max-h-[92dvh] w-[calc(100%-1.5rem)] overflow-y-auto rounded-xl border-zinc-700 p-4 sm:p-6">
        <div className="min-w-0 space-y-2 break-words pr-7">
          <DialogTitle className="leading-snug">
            {record ? 'Sayım günü stoğu sayılan adede eşitlendi' : preview?.blockedReason ? 'Stok eşitleme bilgisi' : titles[action]}
          </DialogTitle>
          <DialogDescription>
            <span className="block font-semibold text-white">{entry.name}</span>
            {[entry.stockCode, entry.barcode].filter(Boolean).join(' · ')}
          </DialogDescription>
        </div>
        {entry.additions.length > 0 && (
          <p className="rounded-lg bg-violet-500/10 p-3 text-sm text-violet-200">
            Birleşik sayım · {formatCountNumber(entry.quantity)} adet.{' '}
            {action === 'delete'
              ? 'İlk sayım ve tüm eklemeler bağlı oldukları günlerden silinecek.'
              : action === 'edit'
                ? 'Birleşik toplam tüm bağlı günlerde güncellenecek.'
                : 'Birleşik toplam esas alınır. İlk sayımdan sonraki hareketler korunur.'}
          </p>
        )}
        {error ? (
          <p role="alert" className="rounded-lg bg-rose-500/10 p-3 text-sm text-rose-200">{error}</p>
        ) : action === 'sync' ? (
          preview ? (
            <>
              <SyncSummary data={record ?? preview} applied={Boolean(record)} />
              {record ? (
                <p role="status" className="text-sm font-medium text-emerald-300">
                  Güncel stok {formatCountNumber(record.after)} adet. Sayım sonrası hareketler korundu.
                </p>
              ) : !preview.blockedReason && (
                <p className="text-sm text-zinc-300">
                  Sayım günündeki stok {formatCountNumber(preview.quantity)} adede eşitlenecek.
                  Sayılan adet ve sonraki hareketler değişmeyecek.
                </p>
              )}
            </>
          ) : (
            <div role="status" className="flex items-center gap-2 text-sm text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin" /> Stok hareketleri kontrol ediliyor…
            </div>
          )
        ) : (
          <>
            <p className="text-sm text-zinc-300">
              {time} · {formatCountNumber(entry.quantity)} adet
            </p>
            {action === 'edit' && (
              <label className="space-y-2 text-sm text-zinc-300">
                {entry.additions.length ? 'Yeni birleşik toplam' : 'Yeni sayılan adet'}
                <Input
                  inputMode="numeric"
                  autoComplete="off"
                  value={draft}
                  onFocus={(event) => event.target.select()}
                  onChange={(event) => setDraft(event.target.value)}
                  disabled={busy}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && valid && !event.repeat) {
                      event.preventDefault();
                      void submit();
                    }
                  }}
                  aria-invalid={!valid}
                  className="mt-2 h-12 text-right text-2xl font-semibold tabular-nums"
                />
                {!valid && <span className="text-rose-300">0 ile 999.999 arasında bir tam sayı girin.</span>}
              </label>
            )}
            <p className="text-sm text-zinc-400">
              {!entry.additions.length && (action === 'edit' ? 'Yalnızca seçilen sayım değişir.' : 'Yalnızca seçilen sayım silinir.')}
              {' '}Stok aynı kalır. Önceki eşitleme işlemleri geri alınmaz ve geçmişte kalır.
            </p>
          </>
        )}
        {action === 'sync' && finished && (
          <Link href="/sayim/gecmis/esitlemeler" className="text-sm font-medium text-violet-300 underline underline-offset-4">
            Geçmiş stok eşitleme işlemleri
          </Link>
        )}
        <div className="sticky -bottom-4 flex gap-2 bg-zinc-950 py-2 sm:-bottom-6">
          <Button variant="outline" disabled={busy} onClick={dismiss} className="h-12 flex-1 border-zinc-700">
            {error ? 'Listeyi yenile' : finished ? 'Tamam' : 'Vazgeç'}
          </Button>
          {!finished && (action !== 'sync' || preview) && (
            <Button
              variant={action === 'delete' ? 'destructive' : 'default'}
              className="h-12 flex-1 gap-2"
              disabled={busy || (action === 'edit' && !valid)}
              onClick={() => void submit()}
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {buttons[action]}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
