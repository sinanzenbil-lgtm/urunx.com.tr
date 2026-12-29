'use client';

import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { getStockSyncHistory } from '@/lib/stock-counts';
import type { StockSyncRecord } from '@/types';
import { HistoryRows, useHistoryList } from '../history-list';
import { SyncSummary } from '../sync-summary';
import { UndoDialog } from './undo-dialog';

export default function StokEsitlemeGecmisiPage() {
  const { entries, search, query, status, pagination, reload, refreshAfterRemoval } = useHistoryList(getStockSyncHistory);
  const [selected, setSelected] = useState<StockSyncRecord | null>(null);
  return (
    <>
      {search}
      {status || (
        <HistoryRows empty={query.trim() ? 'Aramayla eşleşen işlem yok.' : 'Henüz stok eşitleme işlemi yok.'}>
          {entries.map((record) => (
            <li key={record.id} className="grid gap-3 p-3 sm:p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto] lg:gap-6">
              <div className="min-w-0 space-y-1 break-words">
                <h2 className="text-sm font-semibold leading-snug text-white">{record.name}</h2>
                <p className="text-xs text-zinc-400">{[record.stockCode, record.barcode].filter(Boolean).join(' · ')}</p>
                <div className="text-xs text-emerald-400">
                  {new Date(record.syncedAt).toLocaleString('tr-TR', {
                    timeZone: 'Europe/Istanbul', dateStyle: 'medium', timeStyle: 'short',
                  })} · {record.syncedBy}
                </div>
              </div>
              <SyncSummary data={record} applied />
              <button
                type="button"
                className="flex min-h-11 items-center justify-center gap-2 self-center rounded-md border border-rose-400/30 px-4 text-sm font-medium text-rose-300 hover:bg-rose-500/10"
                aria-label={record.name + ' eşitlemesini sil'}
                onClick={() => setSelected(record)}
              >
                <Trash2 className="size-4" /> Sil
              </button>
            </li>
          ))}
        </HistoryRows>
      )}
      {pagination}
      {selected && (
        <UndoDialog record={selected} onClose={() => setSelected(null)} reload={reload} onRemoved={refreshAfterRemoval} />
      )}
    </>
  );
}
