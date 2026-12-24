'use client';

/** Geçmiş Sayımlar: sayım yapılan günlerin listesi. Bir güne dokununca o günün sayımları açılır. */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CalendarDays, ChevronRight, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import * as countActions from '@/lib/stock-counts';
import { formatCountDay, formatCountNumber } from '@/lib/stock-count-format';
import type { StockCountDay } from '@/types';

export default function GecmisSayimlarPage() {
  const [loading, setLoading] = useState(true);
  const [days, setDays] = useState<StockCountDay[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await countActions.getStockCountDays();
        if (cancelled) return;
        if (res.success) setDays(res.days);
        else setError(res.error === 'unauthorized' ? 'Oturum süreniz dolmuş. Lütfen yeniden giriş yapın.' : 'Sayımlar yüklenemedi.');
      } catch {
        if (!cancelled) setError('Bağlantı hatası, sayımlar yüklenemedi.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-white">Geçmiş Sayımlar</h1>
        <Link href="/sayim">
          <Button variant="outline" className="gap-2 border-zinc-700">
            <ArrowLeft className="h-4 w-4" />
            Sayım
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
      ) : days.length === 0 ? (
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-8 text-center">
          <CalendarDays className="mx-auto h-8 w-8 text-zinc-600" />
          <div className="mt-2 text-sm font-medium text-white">Henüz sayım yapılmamış</div>
          <p className="mt-1 text-sm text-zinc-500">Sayım ekranında kaydedilen sayımlar burada gün gün listelenir.</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {days.map((day) => (
            <li key={day.day}>
              <Link
                href={`/sayim/gecmis/${day.day}`}
                className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 transition-colors hover:border-zinc-600 active:bg-zinc-900"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-zinc-400">
                  <CalendarDays className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-base font-semibold text-white">{formatCountDay(day.day)}</div>
                  <div className="mt-0.5 text-sm text-zinc-400 tabular-nums">
                    {formatCountNumber(day.productCount)} ürün · {formatCountNumber(day.entryCount)} kayıt ·{' '}
                    {formatCountNumber(day.totalQuantity)} adet
                  </div>
                </div>
                <ChevronRight className="h-5 w-5 shrink-0 text-zinc-600" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
