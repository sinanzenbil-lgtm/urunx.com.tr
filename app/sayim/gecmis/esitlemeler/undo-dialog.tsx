'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { previewUndoStockSync, undoStockSync } from '@/lib/stock-counts';
import { formatCountNumber } from '@/lib/stock-count-format';
import { useStockStore } from '@/lib/store';
import type { StockSyncRecord, UndoSyncPreview } from '@/types';
import { actionError } from '../history-list';

interface Props {
  record: StockSyncRecord;
  onClose: () => void;
  reload: () => void;
  onRemoved: () => void;
}

export function UndoDialog({ record, onClose, reload, onRemoved }: Props) {
  const [preview, setPreview] = useState<UndoSyncPreview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    toast.dismiss();
    let cancelled = false;
    previewUndoStockSync(record.id).then(({ preview, error }) => {
      if (cancelled) return;
      if (!preview) setError(actionError(error));
      else if (preview.itemId !== record.itemId || preview.before !== record.before || preview.after !== record.after) {
        setError('Eşitleme kaydı değişti. Listeyi yenileyin.');
      } else setPreview(preview);
    }).catch(() => {
      if (!cancelled) setError('Stok bilgisi alınamadı. İşlem yapılmadı.');
    });
    return () => { cancelled = true; };
  }, [record]);

  function dismiss() {
    if (busy) return;
    if (error) reload();
    onClose();
  }

  async function confirm() {
    if (!preview || preview.blockedReason || error || busy) return;
    setBusy(true);
    try {
      const result = await undoStockSync(preview);
      if (!result.success || result.stock === undefined) {
        setError(actionError(result.error));
        return;
      }
      useStockStore.getState().updateItem(record.itemId, { quantity: result.stock });
      toast.success('Eşitleme geri alındı ve silindi.', {
        description: record.name + ' · Güncel stok ' + formatCountNumber(result.stock) + ' adet',
      });
      onRemoved();
      onClose();
    } catch {
      setError('İşlem doğrulanamadı. Tekrar denemeden önce listeyi yenileyin.');
    } finally {
      setBusy(false);
    }
  }

  const blocked = error || preview?.blockedReason;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) dismiss(); }}>
      <DialogContent className="max-h-[92dvh] w-[calc(100%-1.5rem)] overflow-y-auto rounded-xl border-zinc-700 p-4 sm:p-6">
        <div className="space-y-2 pr-6">
          <DialogTitle className="leading-snug">{blocked ? 'Eşitleme geri alınamıyor' : 'Eşitleme geri alınıp silinsin mi?'}</DialogTitle>
          <DialogDescription className="break-words">
            <span className="block font-semibold text-white">{record.name}</span>
            {new Date(record.syncedAt).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'medium', timeStyle: 'short' })}
            {' · '}{record.syncedBy}
          </DialogDescription>
        </div>
        {blocked ? (
          <p role="alert" className="rounded-lg bg-rose-500/10 p-3 text-sm text-rose-200">{blocked}</p>
        ) : !preview ? (
          <p role="status" className="flex items-center gap-2 text-sm text-zinc-400">
            <Loader2 className="size-4 animate-spin" /> Stok kontrol ediliyor…
          </p>
        ) : (
          <>
            <p className="text-sm leading-relaxed text-zinc-200">
              Bu stok eşitleme işlemi geri alınacak ve geçmişten silinecek.{' '}
              {preview.incoming || preview.outgoing
                ? 'Stok, eşitleme öncesindeki adede dönecek ve sonraki giriş çıkışlar korunacak.'
                : 'Stok, eşitleme öncesindeki adede dönecek.'}
              {' '}Sayım kaydı silinmeyecek.
            </p>
            <dl className="space-y-2 rounded-lg bg-zinc-900 p-3 text-sm text-zinc-300 tabular-nums">
              <div className="flex justify-between gap-2">
                <dt>Eşitleme öncesi stok</dt><dd>{formatCountNumber(preview.before)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Eşitleme sonrası stok</dt><dd>{formatCountNumber(preview.after)}</dd>
              </div>
              {(preview.incoming > 0 || preview.outgoing > 0) && (
                <div className="flex flex-wrap justify-between gap-2">
                  <dt>Sonraki giriş ve çıkışlar</dt><dd>+{formatCountNumber(preview.incoming)} / −{formatCountNumber(preview.outgoing)}</dd>
                </div>
              )}
              <div className="flex flex-wrap justify-between gap-2 border-t border-zinc-700 pt-2 font-semibold text-white">
                <dt>Güncel stok → Silince</dt><dd>{formatCountNumber(preview.current)} → {formatCountNumber(preview.restored)} adet</dd>
              </div>
            </dl>
          </>
        )}
        <div className="flex gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={dismiss} className="min-h-12 flex-1 border-zinc-700">
            {error ? 'Listeyi yenile' : blocked ? 'Tamam' : 'Vazgeç'}
          </Button>
          {preview && !blocked && (
            <Button type="button" variant="destructive" disabled={busy} className="min-h-12 flex-1 gap-1" onClick={confirm}>
              {busy && <Loader2 className="size-4 animate-spin" />} Geri al ve sil
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
