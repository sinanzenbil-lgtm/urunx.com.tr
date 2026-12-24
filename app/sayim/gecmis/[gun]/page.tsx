'use client';

/**
 * Bir günün sayımları. Her üründe sayılan adet, sayım anındaki sistem stoğu ve şu anki
 * sistem stoğu yan yana gösterilir; fark = sayılan − sayım günü stok.
 */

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
import type { StockCountReportEntry } from '@/types';

const UNKNOWN = '—';

function numberOrUnknown(value: number | null): string {
  return value === null ? UNKNOWN : formatCountNumber(value);
}

function difference(entry: StockCountReportEntry): number | null {
  return entry.stockAtCount === null ? null : entry.quantity - entry.stockAtCount;
}

function formatDifference(value: number | null): string {
  if (value === null) return UNKNOWN;
  return value > 0 ? `+${formatCountNumber(value)}` : formatCountNumber(value);
}

function differenceColor(value: number | null): string {
  if (value === null) return 'text-zinc-500';
  if (value === 0) return 'text-emerald-400';
  return value < 0 ? 'text-rose-400' : 'text-amber-300';
}

/** Tüm satırlarda bilgi varsa toplam; biri bile eksikse yanıltmamak için null. */
function sumOrNull(values: (number | null)[]): number | null {
  let total = 0;
  for (const value of values) {
    if (value === null) return null;
    total += value;
  }
  return total;
}

function Figure({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className="min-w-0 rounded-md bg-zinc-900/80 px-1.5 py-1.5 text-center">
      <div className={cn('truncate text-lg font-semibold leading-tight tabular-nums text-zinc-200', className)}>{value}</div>
      <div className="mt-0.5 text-[11px] leading-tight text-zinc-500">{label}</div>
    </div>
  );
}

export default function GunSayimlariPage() {
  const params = useParams<{ gun: string }>();
  const day = decodeURIComponent(String(params?.gun || ''));

  const [loading, setLoading] = useState(true);
  const [entries, setEntries] = useState<StockCountReportEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await countActions.getStockCountReport(day);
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

  const totals = useMemo(
    () => ({
      quantity: entries.reduce((sum, entry) => sum + entry.quantity, 0),
      stockAtCount: sumOrNull(entries.map((entry) => entry.stockAtCount)),
      currentStock: sumOrNull(entries.map((entry) => entry.currentStock)),
    }),
    [entries]
  );

  const hasUnknownStock = entries.some((entry) => entry.stockAtCount === null);
  const hasDeletedItem = entries.some((entry) => entry.currentStock === null);

  const remove = async (entry: StockCountReportEntry) => {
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
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-medium uppercase tracking-wide text-zinc-500">Sayım</div>
          <h1 className="text-xl font-bold leading-tight tracking-tight text-white sm:text-2xl">{formatCountDay(day)}</h1>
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
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { label: 'Sayılan ürün', value: formatCountNumber(entries.length) },
              { label: 'Toplam sayılan', value: formatCountNumber(totals.quantity) },
              { label: 'Toplam sayım günü stok', value: numberOrUnknown(totals.stockAtCount) },
              { label: 'Toplam güncel stok', value: numberOrUnknown(totals.currentStock) },
            ].map((stat) => (
              <div key={stat.label} className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2">
                <div className="text-lg font-semibold tabular-nums text-white">{stat.value}</div>
                <div className="text-xs text-zinc-500">{stat.label}</div>
              </div>
            ))}
          </div>

          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Ürün adı, barkod veya stok kodu ara"
            aria-label="Sayımlarda ara"
            className="h-11"
          />

          {filtered.length === 0 ? (
            <div className="py-6 text-center text-sm text-zinc-500">Aramayla eşleşen kayıt yok.</div>
          ) : (
            <ul className="divide-y divide-zinc-800/80 rounded-xl border border-zinc-800 bg-zinc-950/60">
              {filtered.map((entry) => {
                const diff = difference(entry);
                return (
                  <li key={entry.id} className="space-y-2 px-3 py-3">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="line-clamp-2 text-sm font-medium leading-snug text-white">{entry.name}</div>
                        <div className="truncate text-xs text-zinc-500">
                          {[entry.brand, entry.stockCode, entry.barcode].filter(Boolean).join(' · ') || UNKNOWN}
                        </div>
                        <div className="text-xs text-zinc-500">
                          {formatCountTime(entry.createdAt)}
                          {entry.countedBy ? ` · ${entry.countedBy}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void remove(entry)}
                        disabled={deletingId !== null}
                        aria-label={`${entry.name} sayım kaydını sil`}
                        className="-mr-1 -mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-zinc-500 transition-colors hover:bg-white/5 hover:text-rose-300 disabled:opacity-40"
                      >
                        {deletingId === entry.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                      </button>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      <Figure label="Sayılan" value={formatCountNumber(entry.quantity)} className="font-bold text-white" />
                      <Figure label="Sayım günü stok" value={numberOrUnknown(entry.stockAtCount)} />
                      <Figure label="Güncel stok" value={numberOrUnknown(entry.currentStock)} />
                      <Figure label="Fark" value={formatDifference(diff)} className={differenceColor(diff)} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="space-y-1 text-xs text-zinc-500">
            <p>Fark = sayılan − sayım günü stok. Eksi değer sayımda eksik, artı değer fazla çıktığını gösterir.</p>
            {hasUnknownStock ? <p>“—” olan sayım günü stokları, bu bilgi tutulmaya başlanmadan önce yapılmış sayımlardır.</p> : null}
            {hasDeletedItem ? <p>Güncel stoğu “—” olan ürünler sistemden silinmiştir.</p> : null}
          </div>
        </>
      )}
    </div>
  );
}
