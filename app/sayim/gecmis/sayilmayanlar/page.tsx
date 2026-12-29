'use client';

import { ChevronRight, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { formatCountNumber } from '@/lib/stock-count-format';
import { ItemSummary } from '../../count-search';
import { useCountEntry } from '../../use-count-entry';
import { HistoryRows, useHistoryList } from '../history-list';

export default function UncountedPage() {
  const uncounted = useHistoryList('sayilmayanlar');
  const { refreshAfterRemoval } = uncounted;
  const { openItem, dialog } = useCountEntry(refreshAfterRemoval, refreshAfterRemoval);
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-zinc-400">Hiç sayım kaydı olmayan ürünler</p>
        <Button type="button" variant="outline" size="icon" aria-label="Listeyi yenile" onClick={uncounted.reload}>
          <RefreshCw className="size-4" />
        </Button>
      </div>
      {uncounted.search}
      {uncounted.status || (
        <>
          {uncounted.entries.length > 0 && (
            <p role="status" className="text-xs text-zinc-400">
              <strong className="text-white">{formatCountNumber(uncounted.total ?? 0)} ürün</strong>
              {' · '}Saymak için ürünü seçin.
            </p>
          )}
          <HistoryRows empty={uncounted.query.trim() ? 'Aramayla eşleşen ürün yok.' : 'Sayılmamış ürün kalmadı.'}>
            {uncounted.entries.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 p-3 text-left hover:bg-zinc-900 focus-visible:bg-zinc-900"
                  onClick={() => { toast.dismiss(); openItem(item); }}
                >
                  <div className="min-w-0 flex-1"><ItemSummary item={item} compact /></div>
                  <ChevronRight className="size-4 shrink-0 text-zinc-500" />
                </button>
              </li>
            ))}
          </HistoryRows>
          {uncounted.pagination}
        </>
      )}
      {dialog}
    </>
  );
}
