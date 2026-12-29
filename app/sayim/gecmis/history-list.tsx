'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { CountDifference, DifferenceFilters, DifferenceSummary, CountItem, StockCountDay, StockCountReportEntry, StockSyncRecord } from '@/types';

interface HistoryViews {
  gunler: StockCountDay;
  gun: StockCountReportEntry;
  urunler: StockCountReportEntry;
  sayilmayanlar: CountItem;
  esitlemeler: StockSyncRecord;
  farklar: CountDifference;
}

export function actionError(error?: string) {
  return error === 'unauthorized' ? 'Oturum süreniz dolmuş. Lütfen yeniden giriş yapın.' : error || 'İşlem tamamlanamadı.';
}

interface Rows<T> {
  success: boolean;
  error?: string;
  entries: T[];
  hasMore?: boolean;
  total?: number;
  summary?: DifferenceSummary;
}

export function HistoryRows({ children, empty }: { children: React.ReactNode[]; empty: string }) {
  return children.length ? (
    <ul className="divide-y divide-zinc-800/80 rounded-xl border border-zinc-800 bg-zinc-950/60">{children}</ul>
  ) : (
    <p className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-8 text-center text-sm text-zinc-400">{empty}</p>
  );
}

export function useHistoryList<V extends keyof HistoryViews>(view: V, day?: string) {
  type T = HistoryViews[V];
  const localSearch = view === 'gunler' || view === 'gun';
  const placeholder = view === 'gunler' ? 'Tarih veya gün ara'
    : view === 'farklar' ? 'Ürün, kod veya eşitleyen ara'
    : view === 'sayilmayanlar' ? 'Ad, açıklama, marka veya kod ara' : 'Ürün adı, barkod veya stok kodu ara';
  const [query, setQuery] = useState('');
  const [request, setRequest] = useState({ term: '', offsets: [0], filters: {} as DifferenceFilters });
  const [result, setResult] = useState<(Rows<T> & { request: typeof request }) | null>(null);
  const { term, offsets, filters } = request;
  const offset = offsets[offsets.length - 1];
  const page = result?.request === request ? result : null;
  const entries = page?.entries ?? [];

  useEffect(() => {
    if (filters.from && filters.to && filters.from > filters.to) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ view });
      for (const [key, value] of Object.entries(filters)) {
        if (value) params.set(key, value);
      }
      if (day) params.set('day', day);
      if (term) params.set('q', term);
      if (offset) params.set('offset', String(offset));
      try {
        const response = await fetch('/api/sayim/gecmis?' + params, { signal, cache: 'no-store' });
        if (!signal.aborted && view === 'farklar' && (response.status === 401 || response.status === 403)) {
          window.location.replace('/sayim/gecmis');
          return;
        }
        const rows: Rows<T> = await response.json();
        if (!signal.aborted) setResult({ ...rows, request });
      } catch {
        if (!signal.aborted) setResult({ success: false, entries: [], error: 'Bağlantı hatası, liste yüklenemedi.', request });
      }
    }, term ? 250 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [filters, view, day, request, term, offset]);

  const reload = () => setRequest({ ...request });
  const refreshAfterRemoval = useCallback(() => {
    if (offset > 0 && entries.length === 1) setRequest({ ...request, offsets: offsets.slice(0, -1) });
    else setRequest((current) => ({ ...current }));
  }, [offset, entries.length, request, offsets]);
  const search = (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-500" />
      <Input
        type="search"
        value={query}
        onChange={(event) => {
          const next = event.target.value;
          setQuery(next);
          if (!localSearch && next.trim() !== term) setRequest({ ...request, term: next.trim(), offsets: [0] });
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-11 rounded-lg pl-9 text-base placeholder:text-sm"
      />
    </div>
  );
  const status = !page ? (
    <div role="status" className="flex items-center justify-center gap-2 py-16 text-zinc-400">
      <Loader2 className="h-5 w-5 animate-spin" /> Yükleniyor…
    </div>
  ) : !page.success ? (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
      {actionError(page.error)}
      <Button variant="outline" onClick={reload}>Yeniden dene</Button>
    </div>
  ) : null;
  const pagination = page && (page.hasMore || offset > 0) ? (
    <div className="flex items-center justify-between gap-2 text-sm text-zinc-400">
      <Button variant="outline" disabled={offset === 0} onClick={() => setRequest({ ...request, offsets: offsets.slice(0, -1) })}>Önceki</Button>
      <span>Sayfa {offsets.length}</span>
      <Button variant="outline" disabled={!page.hasMore} onClick={() => setRequest({ ...request, offsets: [...offsets, offset + entries.length] })}>Sonraki</Button>
    </div>
  ) : null;

  function updateRows(change: (rows: T[]) => T[]) {
    setResult((current) => current?.request === request ? { ...current, entries: change(current.entries) } : current);
  }
  function setFilters(next: DifferenceFilters) {
    setRequest((current) => ({ ...current, offsets: [0], filters: next }));
  }
  return { entries, filters, setFilters, summary: page?.summary, total: page?.total, query, search, status, pagination, reload, refreshAfterRemoval, updateRows };
}
