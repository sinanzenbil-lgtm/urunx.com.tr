'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export function actionError(error?: string) {
  return error === 'unauthorized' ? 'Oturum süreniz dolmuş. Lütfen yeniden giriş yapın.' : error || 'İşlem tamamlanamadı.';
}

interface Rows<T> {
  success: boolean;
  error?: string;
  entries: T[];
  hasMore?: boolean;
}

export function useHistoryList<T>(load: (query: string, offset: number) => Promise<Rows<T>>, localSearch = false) {
  const [query, setQuery] = useState('');
  const [request, setRequest] = useState({ term: '', offsets: [0] });
  const [result, setResult] = useState<(Rows<T> & { request: typeof request }) | null>(null);
  const { term, offsets } = request;
  const offset = offsets[offsets.length - 1];
  const page = result?.request === request ? result : null;
  const entries = page?.entries ?? [];

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const rows = await load(term, offset);
        if (!cancelled) setResult({ ...rows, request });
      } catch {
        if (!cancelled) setResult({ success: false, entries: [], error: 'Bağlantı hatası, liste yüklenemedi.', request });
      }
    }, term ? 250 : 0);
    return () => {
      clearTimeout(timer);
      cancelled = true;
    };
  }, [load, request, term, offset]);

  const reload = () => setRequest({ ...request });
  const search = (
    <Input
      type="search"
      value={query}
      onChange={(event) => {
        const next = event.target.value;
        setQuery(next);
        if (!localSearch && next.trim() !== term) setRequest({ term: next.trim(), offsets: [0] });
      }}
      placeholder="Ürün adı, barkod veya stok kodu ara"
      aria-label="Ürün adı, barkod veya stok kodu ara"
      className="h-11 text-base"
    />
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
      <Button variant="outline" disabled={offset === 0} onClick={() => setRequest({ term, offsets: offsets.slice(0, -1) })}>Önceki</Button>
      <span>Sayfa {offsets.length}</span>
      <Button variant="outline" disabled={!page.hasMore} onClick={() => setRequest({ term, offsets: [...offsets, offset + entries.length] })}>Sonraki</Button>
    </div>
  ) : null;

  function updateRows(change: (rows: T[]) => T[]) {
    setResult((current) => current?.request === request ? { ...current, entries: change(current.entries) } : current);
  }
  return { entries, query, search, status, pagination, reload, updateRows };
}
