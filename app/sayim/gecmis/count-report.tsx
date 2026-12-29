'use client';

import { useState } from 'react';
import { Check, Trash2 } from 'lucide-react';
import { formatCountDay, formatCountNumber, formatCountTime } from '@/lib/stock-count-format';
import type { StockCountReportEntry } from '@/types';
import { CountDialog, type CountAction } from './count-dialog';
import { DailySyncDialog } from './daily-sync-dialog';
import Link from 'next/link';
import { HistoryRows, useHistoryList } from './history-list';
import { signed } from './sync-summary';

function display(value: number | null) {
  return value === null ? '—' : formatCountNumber(value);
}

// İlk stok kaydını koru. Sayım günü stoğunda onaylanan son düzeltmeyi göster.
function dayStock(entry: StockCountReportEntry) {
  return entry.matchedQuantity ?? entry.stockAtCount;
}

function DailyTotals({ entries }: { entries: StockCountReportEntry[] }) {
  // Kayıtlar en yeniden eskiye gelir. Tekrar sayılan ürünün stoğunu iki kez toplama.
  const products = new Map<string, StockCountReportEntry>();
  for (const entry of entries) {
    const key = entry.itemId ? 'product:' + entry.itemId : 'count:' + entry.id;
    if (!products.has(key)) products.set(key, entry);
  }
  function total(key: 'currentStock' | 'stockAtCount') {
    let sum = 0;
    for (const row of products.values()) {
      const value = key === 'stockAtCount' ? dayStock(row) : row.currentStock;
      if (value === null) return '—';
      sum += value;
    }
    return formatCountNumber(sum);
  }

  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          ['Sayılan ürün', formatCountNumber(products.size)],
          ['Toplam sayılan', formatCountNumber(entries.reduce((sum, row) => sum + row.quantity, 0))],
          ['Sayım günü stok', total('stockAtCount')],
          ['Toplam güncel stok', total('currentStock')],
        ].map(([label, value]) => (
          <div key={label} className="flex flex-col-reverse rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2">
            <dt className="text-xs text-zinc-400">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums text-white">{value}</dd>
          </div>
        ))}
      </dl>
      {entries.some((entry) => entry.additions.length > 0) && (
        <p className="text-xs text-violet-300">
          Birleşik sayımların toplamı ilgili her günde görünür. Stok hesabında ilk sayım tarihi esas alınır.
        </p>
      )}
      {products.size < entries.length && (
        <p className="text-xs text-zinc-400">
          Sayılan adet {formatCountNumber(entries.length)} kaydın toplamıdır. Stok toplamlarında her ürünün son sayımı esas alındı.
        </p>
      )}
    </div>
  );
}

function Figure({ label, value, color = 'text-zinc-200' }: { label: string; value: string; color?: string }) {
  return (
    <div className="flex min-w-0 flex-col-reverse items-center justify-center rounded-md bg-zinc-900/80 py-2 text-center">
      <dt className="mt-1 text-[11px] leading-tight text-zinc-400">{label}</dt>
      <dd className={`break-all font-semibold leading-tight tabular-nums md:text-base ${color} ${value.length > 6 ? 'text-xs' : 'text-base'}`}>
        {value}
      </dd>
    </div>
  );
}

function MergedCount({ entry }: { entry: StockCountReportEntry }) {
  const first = entry.additions[0];
  if (!first) return null;
  return (
    <div className="min-w-0 space-y-1 rounded-lg bg-violet-500/10 px-3 py-2 text-xs leading-relaxed break-words text-zinc-300 lg:col-span-3">
      <p className="font-semibold text-violet-200">Bu sayım birleştirildi · Toplam {display(entry.quantity)} adet</p>
      <p>İlk sayım · {formatCountDay(entry.day, false)} · {formatCountTime(entry.createdAt)} · {display(first.before)} adet</p>
      {entry.additions.map((part, index) => {
        const sum = part.before + part.quantity;
        const adjusted = entry.additions[index + 1]?.before ?? entry.quantity;
        return (
          <div key={index}>
            <p>Ekleme · {formatCountDay(part.day, false)} · {formatCountTime(part.at)} · {part.by}</p>
            <p className="font-medium text-white tabular-nums">{display(part.before)} + {display(part.quantity)} = {display(sum)} adet</p>
            {sum !== adjusted && (
              <p className="text-violet-200">Toplam sonradan güncellendi · {display(sum)} → {display(adjusted)} adet</p>
            )}
          </div>
        );
      })}
    </div>
  );
}

function CountRow({ entry, open, syncing }: { entry: StockCountReportEntry; open: (action: CountAction) => void; syncing: boolean }) {
  const synced = entry.matchedQuantity !== null;
  const stock = dayStock(entry);
  const diff = stock === null ? null : entry.quantity - stock;
  const date = formatCountDay(entry.day, false) + ' · ' + formatCountTime(entry.createdAt);
  const details = [entry.brand, entry.stockCode, entry.barcode].filter(Boolean).join(' · ');

  return (
    <li className="grid gap-3 p-3 sm:p-4 lg:grid-cols-[1fr_22rem_auto] lg:items-center">
      <div className="min-w-0 space-y-0.5 break-words">
        <h2 className="text-sm font-semibold leading-snug text-white">{entry.name}</h2>
        <p className="text-xs text-zinc-400">{details}</p>
        <p className="text-xs text-zinc-300">{entry.additions.length > 0 && 'İlk sayım · '}{[date, entry.countedBy].filter(Boolean).join(' · ')}</p>
        {entry.matchedQuantity !== null && (
          <p className={entry.matchedQuantity === entry.quantity ? 'text-xs text-emerald-400' : 'text-xs text-amber-300'}>
            İlk stok {display(entry.stockAtCount)} · Eşitlenen {formatCountNumber(entry.matchedQuantity)} adet
            {entry.matchedQuantity !== entry.quantity && (
              <> · Sayım değişti. Yeniden eşitlemek için önce <Link className="underline" href="/sayim/gecmis/esitlemeler">eşitlemeyi geri alın</Link>.</>
            )}
          </p>
        )}
        {entry.currentStock === null && <p className="text-xs text-rose-300">Ürün artık kayıtlı değil.</p>}
        {entry.stockAtCount === null && <p className="text-xs text-amber-300">Sayım günü stoğu kaydedilmemiş.</p>}
      </div>

      <dl className="grid grid-cols-4 gap-1">
        <Figure label={entry.additions.length ? 'Birleşik adet' : 'Sayılan'} value={display(entry.quantity)} color="text-white" />
        <Figure label="Sayım günü stok" value={display(stock)} />
        <Figure label="Güncel stok" value={display(entry.currentStock)} />
        <Figure
          label="Fark"
          value={diff === null ? '—' : signed(diff)}
          color={diff === null || diff === 0 ? 'text-zinc-400' : diff < 0 ? 'text-rose-400' : 'text-emerald-400'}
        />
      </dl>

      <div role="group" aria-label={entry.name + ' · ' + date} className="grid grid-cols-[1fr_1.4fr_auto] gap-2 text-sm font-medium">
        <button type="button" onClick={() => open('edit')} className="min-h-11 rounded-md border border-zinc-700 px-2 hover:bg-zinc-800">
          Güncelle
        </button>
        <button
          type="button"
          onClick={() => open('sync')}
          disabled={synced || syncing || entry.currentStock === null || entry.stockAtCount === null}
          className={`flex min-h-11 items-center justify-center gap-1 rounded-md border px-2 disabled:cursor-not-allowed ${synced
            ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
            : 'border-primary/60 bg-primary/15 text-white enabled:hover:bg-primary/30 disabled:opacity-40'}`}
        >
          {synced ? <><Check className="size-4 shrink-0" /> Eşitlendi</> : 'Stoğu eşitle'}
        </button>
        <button
          type="button"
          onClick={() => open('delete')}
          aria-label={entry.name + ' ' + date + ' sayımını sil'}
          className="flex size-11 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-800 hover:text-rose-300"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
      <MergedCount entry={entry} />
    </li>
  );
}

export function CountReport({ day }: { day?: string }) {
  const { entries, search, query, status, pagination, reload, updateRows } = useHistoryList(day ? 'gun' : 'urunler', day);
  const [dialog, setDialog] = useState<{ entry: StockCountReportEntry; action: CountAction } | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const needle = query.trim().toLocaleLowerCase('tr-TR');
  const visible = day && needle
    ? entries.filter((row) => [row.name, row.barcode, row.stockCode, row.brand].join(' ').toLocaleLowerCase('tr-TR').includes(needle))
    : entries;

  return (
    <>
      {search}
      {day && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-white sm:text-lg">{formatCountDay(day)}</h2>
            <Link className="shrink-0 text-sm text-violet-300 hover:underline" href="/sayim/gecmis">Tüm günler</Link>
          </div>
          {entries.length > 0 && <DailyTotals entries={entries} />}
        </div>
      )}
      {status || (
        <HistoryRows empty={needle ? 'Aramayla eşleşen kayıt yok.' : 'Sayım kaydı yok.'}>
          {visible.map((entry) => (
            <CountRow key={entry.id} entry={entry} syncing={dialog?.action === 'sync' && dialog.entry.id === entry.id}
              open={(action) => setDialog({ entry, action })} />
          ))}
        </HistoryRows>
      )}
      {pagination}
      {visible.length > 0 && (
        <p className="text-xs leading-relaxed text-zinc-400">
          Fark, sayılan adetten sayım günü stoğu çıkarılarak hesaplanır. Birleşik sayımlarda Güncelle tüm bağlı günlerdeki toplamı değiştirir.
          Stoğu eşitle, sayımdan sonraki giriş ve çıkışları koruyarak güncel stoğu düzeltir.
        </p>
      )}
      {dialog && <CountDialog {...dialog} close={() => setDialog(null)} reload={reload} updateRows={updateRows} />}
      {day && entries.length > 0 && (
        <div className="sticky bottom-0 z-20 flex items-center justify-between gap-2 rounded-xl border border-zinc-700 bg-zinc-950 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-lg">
          <div className="min-w-0 pl-1 text-xs text-zinc-400 sm:text-sm">
            <span className="block font-semibold text-white">{formatCountDay(day, false)}</span>
            {needle ? 'Arama filtresi uygulanmaz' : 'Tüm gün için önizleme'}
          </div>
          <button type="button" onClick={() => setBulkOpen(true)}
            disabled={bulkOpen || entries.every((entry) => entry.matchedQuantity !== null)}
            className="min-h-12 shrink-0 rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:bg-primary/90 disabled:opacity-50">
            Toplu eşitle
          </button>
        </div>
      )}
      {day && bulkOpen && <DailySyncDialog day={day} close={() => { setBulkOpen(false); reload(); }} />}
    </>
  );
}
