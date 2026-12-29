'use client';

/**
 * Sayım ekranı (telefon öncelikli).
 *
 * Açılınca kamera kendiliğinden başlar ve ekranın üst yarısında durur. Barkod okununca
 * ürün bilgisi ve tuş takımı alttan açılır; adet girilip Kaydet'e basılınca sayım kaydı
 * oluşur. Sistemdeki stok adedi bu ekranda hiç gösterilmez ve sayım stok adedini değiştirmez.
 * Son bir ayda sayılan üründe yeni bir sayım açılabilir veya son sayıma onayla eklenebilir.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { History } from 'lucide-react';
import { toast } from 'sonner';
import { buttonVariants } from '@/components/ui/button';
import { CountSearch } from './count-search';
import { useCountEntry } from './use-count-entry';
import { getStockCountsByDay } from '@/lib/stock-counts';
import { formatCountNumber, formatCountTime } from '@/lib/stock-count-format';
import type { StockCountEntry } from '@/types';

export default function SayimPage() {
  const [today, setToday] = useState<{ day: string; entries: StockCountEntry[] }>({ day: '', entries: [] });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await getStockCountsByDay();
        if (!cancelled && res.success) setToday({ day: res.day, entries: res.entries });
      } catch {
        /* özet yüklenemese de sayım yapılabilir */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const onSaved = useCallback((entry: StockCountEntry) => {
    setToday((current) => {
      const day = entry.additions.at(-1)?.day ?? entry.day;
      const entries = current.day === day ? current.entries : [];
      return { day, entries: [entry, ...entries.filter((row) => row.id !== entry.id)] };
    });
  }, []);
  const { openItem, sheetOpen, dialog } = useCountEntry(onSaved);

  const todayTotals = useMemo(
    () => ({
      entries: today.entries.length,
      quantity: today.entries.reduce((sum, entry) => sum + entry.quantity, 0),
    }),
    [today.entries]
  );

  const recentEntries = today.entries.slice(0, 5);

  return (
    <div className="mx-auto max-w-xl space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-white">Sayım</h1>
        <Link href="/sayim/gecmis" onClick={() => toast.dismiss()} className={buttonVariants({ variant: 'outline', className: 'gap-2 border-zinc-700' })}>
          <History className="h-4 w-4" />
          Geçmiş Sayımlar
        </Link>
      </div>

      <CountSearch paused={sheetOpen} onSelect={openItem} />

      <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
        <div className="flex items-center justify-between gap-3">
          <div className="text-sm text-zinc-400">
            Bugün{' '}
            <span className="font-semibold text-white tabular-nums">{formatCountNumber(todayTotals.entries)}</span> kayıt ·{' '}
            <span className="font-semibold text-white tabular-nums">{formatCountNumber(todayTotals.quantity)}</span> adet
            {today.entries.some((entry) => entry.additions.length > 0) && (
              <span className="block text-xs">Birleşik toplamlar dahil</span>
            )}
          </div>
          {today.day && today.entries.length > 0 ? (
            <Link href={`/sayim/gecmis/${today.day}`} onClick={() => toast.dismiss()} className="shrink-0 text-sm text-primary hover:underline">
              Tümünü gör
            </Link>
          ) : null}
        </div>
        {recentEntries.length > 0 ? (
          <ul className="mt-2 divide-y divide-zinc-800/80">
            {recentEntries.map((entry) => (
              <li key={entry.id} className="flex items-center gap-3 py-2">
                <span className="w-11 shrink-0 text-xs tabular-nums text-zinc-500">{formatCountTime(entry.additions.at(-1)?.at ?? entry.createdAt)}</span>
                <span className="min-w-0 flex-1 text-sm text-zinc-200">
                  <span className="block truncate">{entry.name}</span>
                  {entry.additions.length > 0 && (
                    <span className="block text-xs text-violet-300">
                      Birleştirildi · Son ekleme +{formatCountNumber(entry.additions.at(-1)!.quantity)}
                    </span>
                  )}
                </span>
                <span className="shrink-0 text-sm font-semibold tabular-nums text-white">{formatCountNumber(entry.quantity)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-xs text-zinc-500">Barkodu okutun veya arama listesinden ürünü seçin. Adedi girip kaydedin.</p>
        )}
      </div>

      {dialog}
    </div>
  );
}
