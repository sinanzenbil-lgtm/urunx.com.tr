'use client';

import Link from 'next/link';
import { CalendarDays, ChevronRight } from 'lucide-react';
import { formatCountDay, formatCountNumber } from '@/lib/stock-count-format';
import { HistoryRows, useHistoryList } from './history-list';

export default function GecmisSayimlarPage() {
  const { entries, query, search, status } = useHistoryList('gunler');
  const needle = query.trim().toLocaleLowerCase('tr-TR');
  const days = entries.filter(({ day }) => {
    const date = day.split('-').reverse().join('.');
    return [day, date, formatCountDay(day)].join(' ').toLocaleLowerCase('tr-TR').includes(needle);
  });

  return (
    <>
      {search}
      {status || (
        <HistoryRows empty={needle ? 'Aramayla eşleşen gün yok.' : 'Henüz sayım yapılmamış.'}>
          {days.map((day) => (
            <li key={day.day}>
              <Link
                href={`/sayim/gecmis/${day.day}`}
                className="flex items-center gap-3 p-3 transition-colors hover:bg-white/5 sm:p-4"
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-zinc-400">
                  <CalendarDays className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-semibold leading-snug text-white">{formatCountDay(day.day)}</span>
                    {day.pendingCount > 0 ? (
                      <span className="rounded-md bg-amber-400/10 px-2 py-1 text-xs font-medium text-amber-300">
                        {formatCountNumber(day.pendingCount)} eşitlenmemiş sayım
                      </span>
                    ) : !day.skippedCount && (
                      <span className="text-xs text-emerald-400">Bekleyen eşitleme yok</span>
                    )}
                    {day.skippedCount > 0 && (
                      <span className="text-xs text-zinc-400">{formatCountNumber(day.skippedCount)} kayıt işlem dışı</span>
                    )}
                  </div>
                  <div className="mt-1 text-sm text-zinc-400 tabular-nums">
                    {formatCountNumber(day.productCount)} ürün · {formatCountNumber(day.entryCount)} kayıt ·{' '}
                    {formatCountNumber(day.totalQuantity)} adet
                  </div>
                  {day.mergedCount > 0 && (
                    <div className="mt-1 text-xs text-violet-300">
                      {formatCountNumber(day.mergedCount)} birleşik sayım · Ortak toplam
                    </div>
                  )}
                </div>
                <ChevronRight className="size-5 shrink-0 text-zinc-500" />
              </Link>
            </li>
          ))}
        </HistoryRows>
      )}
    </>
  );
}
