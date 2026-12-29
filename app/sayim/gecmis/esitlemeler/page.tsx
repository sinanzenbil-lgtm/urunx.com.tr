'use client';

import { getStockSyncHistory } from '@/lib/stock-counts';
import { HistoryHeader } from '../history-header';
import { useHistoryList } from '../history-list';
import { SyncSummary } from '../sync-summary';

export default function StokEsitlemeGecmisiPage() {
  const { entries, search, query, status, pagination } = useHistoryList(getStockSyncHistory);
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <HistoryHeader title="Geçmiş stok eşitleme işlemleri" />
      {search}
      {status || (entries.length ? (
        <ul className="space-y-3">
          {entries.map((record) => (
            <li key={record.id} className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/60 p-4">
              <div className="space-y-1 break-words">
                <div className="text-xs text-emerald-400">
                  {new Date(record.syncedAt).toLocaleString('tr-TR', {
                    timeZone: 'Europe/Istanbul', dateStyle: 'medium', timeStyle: 'short',
                  })} · {record.syncedBy}
                </div>
                <h2 className="font-semibold leading-snug text-white">{record.name}</h2>
                <p className="text-xs text-zinc-400">{[record.stockCode, record.barcode].filter(Boolean).join(' · ')}</p>
              </div>
              <SyncSummary data={record} applied />
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-8 text-center text-sm text-zinc-400">
          {query.trim() ? 'Aramayla eşleşen işlem yok.' : 'Henüz stok eşitleme işlemi yok.'}
        </p>
      ))}
      {pagination}
    </div>
  );
}
