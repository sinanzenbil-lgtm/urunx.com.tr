'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Package, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import BarcodeScanner, { vibrateIfAllowed } from '@/components/barcode-scanner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatCountDay } from '@/lib/stock-count-format';
import { cn } from '@/lib/utils';
import type { CountItem, CountSearchResult } from '@/types';

export function ItemSummary({ item, compact = false }: { item: CountItem; compact?: boolean }) {
  const details = [item.brand, item.stockCode].filter(Boolean).join(' · ');
  return (
    <div className="flex items-start gap-3">
      <div className={cn('flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900', compact ? 'size-11' : 'size-16')}>
        {item.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.image} alt="" className="h-full w-full object-contain" />
        ) : (
          <Package className="h-6 w-6 text-zinc-600" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        {/* Ad kısaltılmaz: beden/numara çoğunlukla adın sonunda yazar */}
        <div className={cn('break-words font-semibold leading-snug text-white', compact ? 'text-sm' : 'text-base')}>{item.name}</div>
        {item.description && <p className="mt-0.5 line-clamp-2 break-words text-xs text-zinc-300">{item.description}</p>}
        {details ? <div className="mt-0.5 break-words text-xs text-zinc-400">{details}</div> : null}
        {item.barcode ? <div className="break-all font-mono text-xs text-zinc-500">{item.barcode}</div> : null}
      </div>
    </div>
  );
}

interface SearchRequest {
  code: string;
  mode: 'typing' | 'submit' | 'scan';
  previous?: CountItem[];
}

export function CountSearch({ paused, onSelect }: { paused: boolean; onSelect: (item: CountItem) => void }) {
  const [text, setText] = useState('');
  const [request, setRequest] = useState<SearchRequest | null>(null);
  const [result, setResult] = useState<(CountSearchResult & { request: SearchRequest }) | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const page = request && result?.request === request ? result : null;
  const items = page?.items ?? request?.previous ?? [];

  const select = useCallback((item: CountItem, clear: boolean) => {
    input.current?.blur();
    if (clear) setText('');
    setRequest(null);
    toast.dismiss();
    onSelect(item);
  }, [onSelect]);

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const { signal } = controller;
    const { code, mode, previous } = request;
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ q: code });
      if (mode === 'scan') params.set('scan', '1');
      if (previous) params.set('offset', String(previous.length));
      try {
        const response = await fetch('/api/sayim/ara?' + params, { signal, cache: 'no-store' });
        const data: CountSearchResult = await response.json();
        if (signal.aborted) return;
        if (!response.ok || !data.success) {
          setResult({ request, success: false, items: previous ?? [], hasMore: false, exactCount: 0, error: data.error || 'Ürünler aranamadı.' });
          return;
        }
        // Yazarken form kendiliğinden açılmaz. Okutma veya Bul ile tek eşleşme doğrudan açılır.
        if (!previous && mode !== 'typing') {
          if (data.exactCount === 1 || data.items.length === 1) {
            select(data.items[0], data.exactCount === 1);
            return;
          }
          if (!data.items.length) {
            vibrateIfAllowed([70, 60, 70]);
            if (mode === 'scan') {
              toast.error('Ürün bulunamadı', { description: code });
              setRequest(null);
              return;
            }
          }
        }
        setResult({ ...data, request, items: previous ? [...previous, ...data.items] : data.items });
      } catch {
        if (signal.aborted) return;
        setResult({ request, success: false, items: previous ?? [], hasMore: false, exactCount: 0, error: 'Bağlantı hatası.' });
      }
    }, mode === 'typing' && !previous ? 180 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [request, select]);

  useEffect(() => {
    if (!request) return;
    const dismiss = (event: PointerEvent) => {
      if (!panel.current?.contains(event.target as Node)) setRequest(null);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [request]);

  function type(value: string) {
    setText(value);
    setRequest(value.trim() ? { code: value.trim(), mode: 'typing' } : null);
  }

  return (
    <>
      <BarcodeScanner
        className={cn('h-[45dvh] min-h-[220px]', request && 'hidden sm:block')}
        paused={paused || Boolean(request)}
        onDetected={(code) => {
          if (paused || request) return;
          setText(code);
          setRequest({ code, mode: 'scan' });
        }}
      />
      <div ref={panel} className="space-y-2" onKeyDown={(event) => {
        if (event.key === 'Escape') {
          setRequest(null);
          input.current?.blur();
        }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        const buttons = Array.from(panel.current?.querySelectorAll<HTMLButtonElement>('li button') ?? []);
        if (!buttons.length) return;
        event.preventDefault();
        const index = buttons.indexOf(event.target as HTMLButtonElement);
        if (event.key === 'ArrowDown') buttons[Math.min(index + 1, buttons.length - 1)].focus();
        else if (index > 0) buttons[index - 1].focus();
        else input.current?.focus();
      }}>
        <form className="flex gap-2" onSubmit={(event) => {
          event.preventDefault();
          if (!text.trim()) return;
          input.current?.blur();
          setRequest({ code: text.trim(), mode: 'submit' });
        }}>
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-4 size-4 text-zinc-500" />
            <Input
              ref={input}
              value={text}
              onChange={(event) => type(event.target.value)}
              onFocus={() => { if (!request && text.trim()) type(text); }}
              placeholder="Barkod, kod veya ürün adı"
              aria-label="Barkod, stok kodu, ürün adı, marka veya açıklama"
              autoComplete="off"
              autoCapitalize="off"
              maxLength={120}
              enterKeyHint="search"
              className="h-12 pl-9 pr-9 text-base placeholder:text-sm"
            />
            {text && (
              <button type="button" aria-label="Aramayı temizle" className="absolute right-0 top-0 flex h-12 w-10 items-center justify-center text-zinc-400 hover:text-white"
                onClick={() => { input.current?.focus(); type(''); }}>
                <X className="size-4" />
              </button>
            )}
          </div>
          <Button type="submit" disabled={!text.trim()} className="h-12 px-4">Bul</Button>
        </form>
        {!request ? (
          <p className="text-xs text-zinc-400">Ürün adı, açıklama, marka, stok kodu veya barkodla arayın.</p>
        ) : (
          <div className="max-h-[min(46dvh,24rem)] overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900 shadow-lg">
            {page && (page.exactCount > 1 && !request.previous) && (
              <p className="border-b border-zinc-800 px-3 py-2 text-sm text-violet-300">Bu kod birden fazla üründe kayıtlı. Ürünü seçin.</p>
            )}
            {items.length > 0 && (
              <ul aria-label="Arama sonuçları" className="divide-y divide-white/5">
                {items.map((item) => (
                  <li key={item.id}>
                    <button type="button" onClick={() => select(item, request.mode === 'scan')}
                      className="block w-full p-3 text-left hover:bg-zinc-800 focus-visible:bg-zinc-800 focus-visible:outline-violet-400">
                      <ItemSummary item={item} compact />
                      {item.recentCount && (
                        <span className="ml-14 block text-xs font-medium text-rose-300">Son sayım · {formatCountDay(item.recentCount.lastAddition?.day ?? item.recentCount.day, false)}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {!page ? (
              <p role="status" className="flex items-center gap-2 p-3 text-sm text-zinc-400"><Loader2 className="size-4 animate-spin" /> Aranıyor…</p>
            ) : page.error ? (
              <div role="alert" className="p-3 text-sm text-rose-300">{page.error} <button className="underline" onClick={() => setRequest({ ...request })}>Yeniden dene</button></div>
            ) : !items.length ? (
              <p role="status" className="p-3 text-sm text-zinc-400">Ürün bulunamadı.</p>
            ) : page.hasMore && (
              <Button type="button" variant="ghost" className="h-12 w-full text-violet-300" onClick={() => setRequest({ ...request, previous: items })}>Daha fazla göster</Button>
            )}
          </div>
        )}
      </div>
    </>
  );
}
