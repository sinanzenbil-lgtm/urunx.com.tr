'use client';

/** Bir günün sayımları: kayıt kayıt ya da ürün bazında toplam olarak. */

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import * as countActions from '@/lib/stock-counts';
import { formatCountDay, formatCountNumber, formatCountTime } from '@/lib/stock-count-format';
import type { StockCountEntry } from '@/types';

type ViewMode = 'kayitlar' | 'urunler';

type ProductTotal = {
  key: string;
  name: string;
  barcode: string;
  stockCode: string;
  brand: string;
  quantity: number;
  entryCount: number;
};

function productKey(entry: StockCountEntry): string {
  return entry.itemId || entry.barcode || entry.stockCode || entry.name;
}

function entryDetails(entry: { brand: string; stockCode: string; barcode: string }): string {
  return [entry.brand, entry.stockCode, entry.barcode].filter(Boolean).join(' · ');
}

export default function GunSayimlariPage() {
  const params = useParams<{ gun: string }>();
  const day = decodeURIComponent(String(params?.gun || ''));

  const [loading, setLoading] = useState(true);
  const [entries, setEntries] = useState<StockCountEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<ViewMode>('kayitlar');
  const [query, setQuery] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await countActions.getStockCountsByDay(day);
        if (cancelled) return;
        if (res.success) {
          setEntries(res.entries);
          setError(null);
        } else {
          setError(
            res.error === 'unauthorized' ? 'Oturum süreniz dolmuş. Lütfen yeniden giriş yapın.' : res.error || 'Sayımlar yüklenemedi.'
          );
        }
      } catch {
        if (!cancelled) setError('Bağlantı hatası, sayımlar yüklenemedi.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [day]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('tr-TR');
    if (!needle) return entries;
    return entries.filter((entry) =>
      [entry.name, entry.barcode, entry.stockCode, entry.brand].some((value) => value.toLocaleLowerCase('tr-TR').includes(needle))
    );
  }, [entries, query]);

  const products = useMemo(() => {
    const totals = new Map<string, ProductTotal>();
    for (const entry of filtered) {
      const key = productKey(entry);
      const current = totals.get(key);
      if (current) {
        current.quantity += entry.quantity;
        current.entryCount += 1;
      } else {
        totals.set(key, {
          key,
          name: entry.name,
          barcode: entry.barcode,
          stockCode: entry.stockCode,
          brand: entry.brand,
          quantity: entry.quantity,
          entryCount: 1,
        });
      }
    }
    return [...totals.values()].sort((a, b) => a.name.localeCompare(b.name, 'tr-TR'));
  }, [filtered]);

  const totals = useMemo(
    () => ({
      products: new Set(entries.map(productKey)).size,
      entries: entries.length,
      quantity: entries.reduce((sum, entry) => sum + entry.quantity, 0),
    }),
    [entries]
  );

  const remove = async (entry: StockCountEntry) => {
    if (deletingId) return;
    const ok = window.confirm(`${entry.name}\n${formatCountNumber(entry.quantity)} adetlik sayım kaydı silinsin mi?`);
    if (!ok) return;
    setDeletingId(entry.id);
    try {
      const res = await countActions.removeStockCount(entry.id);
      if (!res.success) {
        toast.error(res.error === 'unauthorized' ? 'Oturum süreniz dolmuş. Lütfen yeniden giriş yapın.' : 'Kayıt silinemedi');
        return;
      }
      setEntries((current) => current.filter((item) => item.id !== entry.id));
      toast.success('Sayım kaydı silindi');
    } catch {
      toast.error('Bağlantı hatası, kayıt silinemedi');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-medium uppercase tracking-wide text-zinc-500">Sayım</div>
          <h1 className="truncate text-xl font-bold tracking-tight text-white sm:text-2xl">{formatCountDay(day)}</h1>
        </div>
        <Link href="/sayim/gecmis" className="shrink-0">
          <Button variant="outline" className="gap-2 border-zinc-700">
            <ArrowLeft className="h-4 w-4" />
            Günler
          </Button>
        </Link>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-zinc-400">
          <Loader2 className="h-5 w-5 animate-spin" />
          Yükleniyor…
        </div>
      ) : error ? (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">{error}</div>
      ) : entries.length === 0 ? (
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-8 text-center text-sm text-zinc-400">
          Bu güne ait sayım kaydı yok.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2">
            {[
              { label: 'Ürün', value: totals.products },
              { label: 'Kayıt', value: totals.entries },
              { label: 'Toplam adet', value: totals.quantity },
            ].map((stat) => (
              <div key={stat.label} className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2">
                <div className="text-lg font-semibold tabular-nums text-white">{formatCountNumber(stat.value)}</div>
                <div className="text-xs text-zinc-500">{stat.label}</div>
              </div>
            ))}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="grid shrink-0 grid-cols-2 rounded-lg border border-zinc-800 bg-zinc-950/60 p-1" role="tablist" aria-label="Görünüm">
              {(
                [
                  { key: 'kayitlar', label: 'Kayıtlar' },
                  { key: 'urunler', label: 'Ürün bazında' },
                ] as { key: ViewMode; label: string }[]
              ).map((option) => (
                <button
                  key={option.key}
                  type="button"
                  role="tab"
                  aria-selected={view === option.key}
                  onClick={() => setView(option.key)}
                  className={cn(
                    'rounded-md px-3 py-2 text-sm font-medium transition-colors',
                    view === option.key ? 'bg-white/10 text-white' : 'text-zinc-400 hover:text-white'
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Ürün adı, barkod veya stok kodu ara"
              aria-label="Sayımlarda ara"
              className="h-11"
            />
          </div>

          {filtered.length === 0 ? (
            <div className="py-6 text-center text-sm text-zinc-500">Aramayla eşleşen kayıt yok.</div>
          ) : view === 'kayitlar' ? (
            <ul className="divide-y divide-zinc-800/80 rounded-xl border border-zinc-800 bg-zinc-950/60">
              {filtered.map((entry) => (
                <li key={entry.id} className="flex items-center gap-3 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-white">{entry.name}</div>
                    <div className="truncate text-xs text-zinc-500">{entryDetails(entry) || '—'}</div>
                    <div className="text-xs text-zinc-500">
                      {formatCountTime(entry.createdAt)}
                      {entry.countedBy ? ` · ${entry.countedBy}` : ''}
                    </div>
                  </div>
                  <div className="shrink-0 text-right text-lg font-semibold tabular-nums text-white">{formatCountNumber(entry.quantity)}</div>
                  <button
                    type="button"
                    onClick={() => void remove(entry)}
                    disabled={deletingId !== null}
                    aria-label={`${entry.name} sayım kaydını sil`}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-zinc-500 transition-colors hover:bg-white/5 hover:text-rose-300 disabled:opacity-40"
                  >
                    {deletingId === entry.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="divide-y divide-zinc-800/80 rounded-xl border border-zinc-800 bg-zinc-950/60">
              {products.map((product) => (
                <li key={product.key} className="flex items-center gap-3 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-white">{product.name}</div>
                    <div className="truncate text-xs text-zinc-500">{entryDetails(product) || '—'}</div>
                    {product.entryCount > 1 ? <div className="text-xs text-zinc-500">{product.entryCount} kayıt toplamı</div> : null}
                  </div>
                  <div className="shrink-0 text-right text-lg font-semibold tabular-nums text-white">{formatCountNumber(product.quantity)}</div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
