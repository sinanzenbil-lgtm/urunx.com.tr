'use client';

/**
 * Bir günün sayımları. Her ürün tek satırdır: sayılan adet, sayım anındaki sistem stoğu, şu
 * anki sistem stoğu, fark (sayılan − sayım günü stok) ve tuşlar yan yana durur. Aynı ürünün o
 * gün birden fazla kaydı varsa adetleri toplanır, kayıtlar satırın altında ayrıca listelenir.
 * Buradaki tuşlar yalnızca sayım kaydını değiştirir; sistemdeki stok hiç değişmez.
 */

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, Check, Loader2, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import * as countActions from '@/lib/stock-counts';
import { formatCountDay, formatCountNumber, formatCountTime } from '@/lib/stock-count-format';
import type { StockCountReportEntry } from '@/types';

const UNKNOWN = '—';
const MAX_DIGITS = 6;

/** Aynı ürünün o günkü kayıtları tek satırda. entries en yeniden eskiye sıralıdır. */
interface CountGroup {
  key: string;
  entries: StockCountReportEntry[];
  name: string;
  details: string;
  quantity: number;
  stockAtCount: number | null;
  currentStock: number | null;
}

type SheetState = { mode: 'edit' | 'match'; group: CountGroup } | null;

function groupByProduct(entries: StockCountReportEntry[]): CountGroup[] {
  const groups = new Map<string, CountGroup>();
  for (const entry of entries) {
    const key = entry.itemId ? `urun:${entry.itemId}` : `kayit:${entry.id}`;
    const group = groups.get(key);
    if (group) {
      group.entries.push(entry);
      group.quantity += entry.quantity;
      group.stockAtCount ??= entry.stockAtCount;
    } else {
      groups.set(key, {
        key,
        entries: [entry],
        name: entry.name,
        details: [entry.brand, entry.stockCode, entry.barcode].filter(Boolean).join(' · ') || UNKNOWN,
        quantity: entry.quantity,
        stockAtCount: entry.stockAtCount,
        currentStock: entry.currentStock,
      });
    }
  }
  return [...groups.values()];
}

function errorText(error: string | undefined, fallback: string): string {
  if (error === 'unauthorized') return 'Oturum süreniz dolmuş. Lütfen yeniden giriş yapın.';
  return error ? `${fallback}: ${error}` : fallback;
}

function numberOrUnknown(value: number | null): string {
  return value === null ? UNKNOWN : formatCountNumber(value);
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

function entryLine(entry: StockCountReportEntry): string {
  return [formatCountTime(entry.createdAt), entry.countedBy].filter(Boolean).join(' · ');
}

function Figure({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className="flex min-w-0 flex-col items-center justify-center rounded-md bg-zinc-900/80 py-1 text-center">
      <div
        className={cn(
          'w-full truncate font-semibold leading-tight tabular-nums text-zinc-200 md:text-lg',
          // Telefonda uzun sayılar kesilmesin
          value.length > 5 ? 'text-[11px]' : value.length > 4 ? 'text-sm' : 'text-base',
          className
        )}
      >
        {value}
      </div>
      <div className="mt-0.5 text-[10px] leading-tight text-zinc-500 md:text-[11px]">{label}</div>
    </div>
  );
}

function RowButton({ className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        'flex min-h-12 touch-manipulation items-center justify-center rounded-md border px-1.5 text-center text-[11px] font-medium leading-tight transition-colors disabled:opacity-35 md:px-3 md:text-xs',
        className
      )}
      {...props}
    />
  );
}

export default function GunSayimlariPage() {
  const params = useParams<{ gun: string }>();
  const day = decodeURIComponent(String(params?.gun || ''));

  const [loading, setLoading] = useState(true);
  const [entries, setEntries] = useState<StockCountReportEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sheet, setSheet] = useState<SheetState>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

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
          setError(errorText(res.error, 'Sayımlar yüklenemedi'));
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

  const groups = useMemo(() => groupByProduct(entries), [entries]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('tr-TR');
    if (!needle) return groups;
    return groups.filter((group) => `${group.name} ${group.details}`.toLocaleLowerCase('tr-TR').includes(needle));
  }, [groups, query]);

  const totals = useMemo(
    () => ({
      quantity: groups.reduce((sum, group) => sum + group.quantity, 0),
      stockAtCount: sumOrNull(groups.map((group) => group.stockAtCount)),
      currentStock: sumOrNull(groups.map((group) => group.currentStock)),
    }),
    [groups]
  );

  const hasUnknownStock = groups.some((group) => group.stockAtCount === null);
  const hasDeletedItem = groups.some((group) => group.currentStock === null);

  const openEdit = (group: CountGroup) => {
    toast.dismiss(); // önceki bildirim telefonda pencerenin düğmelerini kapatmasın
    setDraft(String(group.quantity));
    setSheet({ mode: 'edit', group });
  };

  const openMatch = (group: CountGroup) => {
    if (group.currentStock !== null && group.currentStock < 0) {
      toast.error('Sistem stoğu eksi olduğu için sayım eşitlenemez', { description: group.name });
      return;
    }
    toast.dismiss();
    setSheet({ mode: 'match', group });
  };

  const applySheet = async () => {
    if (!sheet || busy) return;
    const { mode, group } = sheet;
    if (mode === 'edit' && draft === '') return;
    setBusy(true);
    try {
      const entryId = group.entries[0].id;
      const res =
        mode === 'edit'
          ? await countActions.updateStockCount({ entryId, quantity: Number.parseInt(draft, 10) })
          : await countActions.matchStockCountToStock(entryId);
      const updated = res.entry;
      if (!res.success || !updated) {
        toast.error(errorText(res.error, 'Sayım güncellenemedi'));
        return;
      }
      // Ürünün kayıtları sunucuda tek kayda indi: ilkinin yerine yenisini koy, diğerlerini çıkar
      const oldIds = new Set(group.entries.map((entry) => entry.id));
      setEntries((current) => {
        const position = current.findIndex((entry) => oldIds.has(entry.id));
        const rest = current.filter((entry) => !oldIds.has(entry.id));
        return position === -1 ? rest : [...rest.slice(0, position), updated, ...rest.slice(position)];
      });
      toast.success(`Sayılan adet ${formatCountNumber(updated.quantity)} oldu`, { description: group.name });
      setSheet(null);
    } catch {
      toast.error('Bağlantı hatası, sayım güncellenemedi');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (targets: StockCountReportEntry[]) => {
    if (busy || targets.length === 0) return;
    const total = formatCountNumber(targets.reduce((sum, entry) => sum + entry.quantity, 0));
    const what = targets.length > 1 ? `${targets.length} sayım kaydı (toplam ${total} adet)` : `${total} adetlik sayım kaydı`;
    if (!window.confirm(`${targets[0].name}\n${what} silinsin mi?`)) return;
    setBusy(true);
    try {
      for (const entry of targets) {
        const res = await countActions.removeStockCount(entry.id);
        if (!res.success) {
          toast.error(errorText(res.error, 'Kayıt silinemedi'));
          return;
        }
        setEntries((current) => current.filter((item) => item.id !== entry.id));
      }
      toast.success('Sayım kaydı silindi');
    } catch {
      toast.error('Bağlantı hatası, kayıt silinemedi');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4">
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
      ) : groups.length === 0 ? (
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-8 text-center text-sm text-zinc-400">
          Bu güne ait sayım kaydı yok.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { label: 'Sayılan ürün', value: formatCountNumber(groups.length) },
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
              {filtered.map((group) => {
                const diff = group.stockAtCount === null ? null : group.quantity - group.stockAtCount;
                const merged = group.entries.length > 1;
                const alreadyEqual = !merged && group.quantity === group.currentStock;
                return (
                  <li key={group.key} className="px-3 py-3">
                    <div className="md:flex md:items-center md:gap-4">
                      <div className="min-w-0 md:flex-1">
                        <div className="break-words text-sm font-medium leading-snug text-white">{group.name}</div>
                        <div className="truncate text-xs text-zinc-500">{group.details}</div>
                        <div className="text-xs text-zinc-500">
                          {merged ? `${group.entries.length} kayıt birleşik` : entryLine(group.entries[0])}
                        </div>
                      </div>
                      <div className="mt-2 grid grid-cols-[repeat(4,minmax(0,1fr))_auto_auto_auto] gap-1 md:mt-0 md:shrink-0 md:grid-cols-[repeat(4,5.25rem)_auto_auto_auto] md:gap-1.5">
                        <Figure label="Sayılan" value={formatCountNumber(group.quantity)} className="font-bold text-white" />
                        <Figure label="Sayım günü stok" value={numberOrUnknown(group.stockAtCount)} />
                        <Figure label="Güncel stok" value={numberOrUnknown(group.currentStock)} />
                        <Figure label="Fark" value={formatDifference(diff)} className={differenceColor(diff)} />
                        <RowButton
                          onClick={() => openEdit(group)}
                          disabled={busy}
                          title="Sayım stoğunu güncelle"
                          aria-label={`${group.name}: sayım stoğunu güncelle`}
                          className="border-zinc-700 text-zinc-200 hover:bg-white/5"
                        >
                          Güncelle
                        </RowButton>
                        <RowButton
                          onClick={() => openMatch(group)}
                          disabled={busy || group.currentStock === null || alreadyEqual}
                          title="Sayım stoğunu sistemdeki stok miktarıyla güncelle"
                          aria-label={`${group.name}: sayım stoğunu sistemdeki stokla güncelle`}
                          className="border-primary/60 bg-primary/15 text-white hover:bg-primary/30"
                        >
                          <span>
                            Stoğa <br className="md:hidden" />
                            eşitle
                          </span>
                        </RowButton>
                        <RowButton
                          onClick={() => void remove(group.entries)}
                          disabled={busy}
                          aria-label={`${group.name}: sayım kaydını sil`}
                          className="border-transparent text-zinc-500 hover:bg-white/5 hover:text-rose-300 md:px-2"
                        >
                          <Trash2 className="h-4 w-4" />
                        </RowButton>
                      </div>
                    </div>
                    {merged ? (
                      <ul className="mt-2 border-l border-zinc-800 pl-3">
                        {group.entries.map((entry) => (
                          <li key={entry.id} className="flex items-center gap-2 text-xs text-zinc-400">
                            <span className="min-w-0 flex-1 truncate">{entryLine(entry)}</span>
                            <span className="shrink-0 font-semibold tabular-nums text-zinc-200">
                              {formatCountNumber(entry.quantity)} adet
                            </span>
                            <button
                              type="button"
                              onClick={() => void remove([entry])}
                              disabled={busy}
                              aria-label={`${entryLine(entry)} kaydını sil`}
                              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-zinc-500 transition-colors hover:bg-white/5 hover:text-rose-300 disabled:opacity-40"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}

          <div className="space-y-1 text-xs text-zinc-500">
            <p>Fark = sayılan − sayım günü stok. Eksi değer sayımda eksik, artı değer fazla çıktığını gösterir.</p>
            <p>Güncelle ve Stoğa eşitle yalnızca sayılan adedi değiştirir; sistemdeki stok değişmez.</p>
            {hasUnknownStock ? <p>“—” olan sayım günü stokları, bu bilgi tutulmaya başlanmadan önce yapılmış sayımlardır.</p> : null}
            {hasDeletedItem ? <p>Güncel stoğu “—” olan ürünler sistemden silinmiştir.</p> : null}
          </div>
        </>
      )}

      {sheet ? (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/55 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label={sheet.mode === 'edit' ? 'Sayım stoğunu güncelle' : 'Sayımı sistem stoğuna eşitle'}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !busy) setSheet(null);
          }}
        >
          <form
            className="w-full max-w-xl space-y-4 rounded-t-2xl border border-zinc-700 bg-zinc-950 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-2xl"
            onSubmit={(event) => {
              event.preventDefault();
              void applySheet();
            }}
          >
            <div>
              <div className="text-lg font-semibold leading-snug text-white">
                {sheet.mode === 'edit' ? 'Sayım stoğunu güncelle' : 'Sayım, sistemdeki stoğa eşitlensin mi?'}
              </div>
              <div className="mt-0.5 text-sm text-zinc-400">{sheet.group.name}</div>
            </div>

            {sheet.mode === 'edit' ? (
              <label className="block">
                <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-zinc-500">Yeni sayılan adet</span>
                <Input
                  value={draft}
                  onChange={(event) => setDraft(event.target.value.replace(/\D/g, '').slice(0, MAX_DIGITS))}
                  onFocus={(event) => event.target.select()}
                  inputMode="numeric"
                  autoComplete="off"
                  autoFocus
                  className="h-14 text-right text-3xl font-semibold tabular-nums md:text-3xl"
                />
              </label>
            ) : (
              <div className="flex items-center justify-center gap-6 rounded-lg bg-zinc-900 py-3 text-center tabular-nums">
                <div>
                  <div className="text-2xl font-semibold text-zinc-400">{formatCountNumber(sheet.group.quantity)}</div>
                  <div className="text-xs text-zinc-500">Şimdiki sayım</div>
                </div>
                <div className="text-xl text-zinc-500">→</div>
                <div>
                  <div className="text-2xl font-semibold text-white">{numberOrUnknown(sheet.group.currentStock)}</div>
                  <div className="text-xs text-zinc-500">Yeni sayım</div>
                </div>
              </div>
            )}

            <p className="text-sm text-zinc-400">
              Yalnızca sayım kaydı değişir, sistemdeki stok aynı kalır.
              {sheet.group.entries.length > 1 ? ` Bu ürünün ${sheet.group.entries.length} sayım kaydı tek kayıtta birleşir.` : ''}
            </p>

            <div className="grid grid-cols-[1fr_2fr] gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setSheet(null)}
                disabled={busy}
                className="h-12 gap-2 border-zinc-700 text-base"
              >
                <X className="h-4 w-4" />
                Vazgeç
              </Button>
              <Button type="submit" disabled={busy || (sheet.mode === 'edit' && draft === '')} className="h-12 gap-2 text-base">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                {sheet.mode === 'edit' ? 'Güncelle' : 'Evet, eşitle'}
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
