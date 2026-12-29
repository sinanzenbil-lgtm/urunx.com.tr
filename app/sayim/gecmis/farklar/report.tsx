'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { formatCountDay, formatCountNumber as number, formatCountTime } from '@/lib/stock-count-format';
import type { CountDifference, DifferenceSummary } from '@/types';
import { HistoryRows, useHistoryList } from '../history-list';
import { signed } from '../sync-summary';

const money = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });
const dateTime = new Intl.DateTimeFormat('tr-TR', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul',
});
const control = 'mt-1 h-10 w-full min-w-0 rounded-lg border border-zinc-700 bg-zinc-950 px-2 text-sm text-white [color-scheme:dark]';

function tone(n: number) {
  return n < 0 ? 'text-rose-400' : n > 0 ? 'text-emerald-400' : 'text-white';
}

function amount(value: number | null) {
  return value === null ? '—' : (value > 0 ? '+' : '') + money.format(value);
}

function Summary({ data }: { data: DifferenceSummary }) {
  const { products, count, plus, minus, net, cost } = data;
  const total = plus - minus;
  const metrics = [
    { label: 'Eksik', qty: minus, n: data.minusCount, value: cost?.minus },
    { label: 'Fazla', qty: plus, n: data.plusCount, value: cost?.plus },
    { label: 'Net fark', qty: net, n: count, value: cost?.net },
  ];
  return (
    <section className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 sm:p-4" aria-label="Fark özeti">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h2 className="font-semibold text-white">Sayım farkları</h2>
        <p className="text-xs text-zinc-300">{number(products)} ürün · {number(count)} eşitleme</p>
      </div>
      <div className="grid grid-cols-2 gap-2 tabular-nums sm:grid-cols-3">
        {metrics.map(({ label, qty, n, value }) => (
          <div key={label} className="min-w-0 rounded-lg bg-zinc-900 px-3 py-2 [overflow-wrap:anywhere] last:col-span-2 sm:last:col-span-1">
            <p className="text-xs text-zinc-300">{label} · {number(n)} kayıt</p>
            <p className={'text-lg font-semibold sm:text-xl ' + tone(qty)}>{signed(qty)} adet</p>
            {cost && <p className="text-sm text-zinc-300">{amount(n ? value ?? null : 0)}</p>}
          </div>
        ))}
      </div>
      {total > 0 && (
        <div aria-hidden className="flex h-1.5 overflow-hidden rounded-full bg-emerald-400">
          <div className="bg-rose-400" style={{ width: (-minus / total * 100) + '%' }} />
        </div>
      )}
      <div className="space-y-1 text-xs leading-relaxed text-zinc-400">
        <p>Net fark, eşitlemelerin stokta yaptığı toplam değişimdir. Geri alınan işlemler hariçtir.</p>
        {cost && <p>Tutarlar alış fiyatına göre hesaplanır.
          {cost.estimated > 0 && <span className="text-amber-300"> {number(cost.estimated)} eski kayıtta güncel alış fiyatıyla tahmin yapıldı.</span>}
          {cost.missing > 0 && <span className="text-amber-300"> Fiyatı bulunmayan {number(cost.missing)} kayıt TL toplamına dahil edilmedi.</span>}
        </p>}
      </div>
    </section>
  );
}

function DifferenceRow({ row, showCost }: { row: CountDifference; showCost: boolean }) {
  const delta = row.after - row.before;
  const countDelta = row.quantity - row.stockAtCount;
  const adjustments = countDelta - delta;
  const cost = row.unitCost;
  return (
    <li>
      <details className="group">
        <summary className="grid cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-center gap-3 p-3 hover:bg-white/5 sm:p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] [&::-webkit-details-marker]:hidden">
          <div className="min-w-0 space-y-1 break-words">
            <h3 className="text-sm font-semibold leading-snug text-white">{row.name}</h3>
            <p className="text-xs text-zinc-400">{[row.stockCode, row.barcode].filter(Boolean).join(' · ')}</p>
            <p className="text-xs text-zinc-400">{dateTime.format(new Date(row.syncedAt))} · {row.syncedBy}</p>
          </div>
          <div className="col-span-2 grid grid-cols-3 gap-2 text-xs text-zinc-400 tabular-nums [overflow-wrap:anywhere] lg:col-span-1 lg:col-start-2 lg:row-start-1">
            <div>Önceki stok<strong className="block text-base text-white">{number(row.before)}</strong></div>
            <div>Eşitlenen<strong className="block text-base text-white">{number(row.after)}</strong></div>
            <div>Stok farkı<strong className={'block text-base ' + tone(delta)}>{signed(delta)}</strong></div>
          </div>
          <div className="col-start-2 row-start-1 flex max-w-[37vw] flex-col items-end gap-1 text-right text-xs lg:col-start-3 lg:w-40">
            {showCost && (
              <span className={'text-sm font-semibold tabular-nums [overflow-wrap:anywhere] ' + tone(delta)}>
                {row.amount === null ? 'Fiyat yok' : amount(row.amount)}
                {row.estimated && <span className="block text-xs font-normal text-amber-300">Tahmini</span>}
              </span>
            )}
            <span className="flex items-center gap-1 text-violet-300">Ayrıntılar <ChevronDown className="size-4 group-open:rotate-180" /></span>
          </div>
        </summary>
        <div className="mx-3 mb-3 grid gap-3 rounded-lg bg-zinc-900 p-3 text-sm text-zinc-300 tabular-nums sm:mx-4 sm:mb-4 sm:grid-cols-2">
          <div className="space-y-1">
            <p className="mb-2 font-medium text-white">Sayım · {formatCountDay(row.day, false)} · {formatCountTime(row.countedAt)}</p>
            <p>Sayım günü stok <strong>{number(row.stockAtCount)}</strong> · Sayılan <strong>{number(row.quantity)}</strong></p>
            <p>İlk stokla fark <strong className={tone(countDelta)}>{signed(countDelta)} adet</strong></p>
            <p className="pt-2 text-xs text-zinc-400">Sayımdan eşitlemeye kadar {number(row.movementCount)} hareket</p>
            <p>Giriş {signed(row.incoming)} · Çıkış {signed(-row.outgoing)} · Net {signed(row.incoming - row.outgoing)}</p>
            {adjustments !== 0 && <p>Aradaki stok düzeltmeleri {signed(adjustments)} adet</p>}
          </div>
          <div className="space-y-1 [overflow-wrap:anywhere]">
            <p className="mb-2 font-medium text-white">Eşitleme · {dateTime.format(new Date(row.syncedAt))}</p>
            <p>Stok {number(row.before)} → {number(row.after)} adet
              {row.before > 0 && ' (' + signed(Math.round(delta / row.before * 10000) / 100) + '%)'}
            </p>
            {showCost && (cost === null ? <p>Alış fiyatı bulunmadığı için tutar hesaplanamadı.</p> : (
              <>
                <p>{row.estimated ? 'Güncel alış fiyatı' : 'Eşitleme anındaki alış fiyatı'} {money.format(cost)}</p>
                <p>Önceki tutar {money.format(row.before * cost)}</p>
                <p>Eşitlenen tutar {money.format(row.after * cost)}</p>
                <p>{row.estimated ? 'Tahmini fark' : 'Tutar farkı'} <strong className={tone(delta)}>{amount(row.amount)}</strong></p>
              </>
            ))}
          </div>
        </div>
      </details>
    </li>
  );
}

export default function DifferencesPage() {
  const router = useRouter();
  useEffect(() => {
    const check = () => { if (!document.hidden) router.refresh(); };
    window.addEventListener('focus', check);
    const timer = window.setInterval(check, 60000);
    return () => {
      window.removeEventListener('focus', check);
      window.clearInterval(timer);
    };
  }, [router]);
  const { entries, search, query, status, pagination, summary, filters, setFilters } = useHistoryList('farklar');
  const { from = '', to = '', basis = 'sync', direction = 'all', order = 'latest' } = filters;
  const invalid = from && to && from > to;
  const filtered = from || to || direction !== 'all';
  const dateLabel = (day: string) => day.split('-').reverse().join('.');
  return (
    <>
      {search}
      <div className="flex flex-wrap items-center gap-2">
        {([['all', 'Tümü'], ['minus', 'Eksikler'], ['plus', 'Fazlalar']] as const).map(([key, label]) => (
          <button key={key} type="button" aria-pressed={key === direction} onClick={() => setFilters({ ...filters, direction: key })}
            className="min-h-10 flex-1 rounded-lg sm:flex-none border border-zinc-800 px-3 text-sm text-zinc-300 aria-pressed:border-violet-500 aria-pressed:bg-violet-500/15 aria-pressed:text-violet-200">
            {label}
          </button>
        ))}
        <select aria-label="Sıralama" className="ml-auto h-10 w-full max-w-full sm:w-auto rounded-lg border border-zinc-800 bg-zinc-950 px-2 text-sm text-white"
          value={order} onChange={(e) => setFilters({ ...filters, order: e.target.value })}>
          <option value="latest">En yeni eşitleme</option>
          <option value="largest">En büyük adet farkı</option>
        </select>
      </div>
      <details className="group rounded-lg border border-zinc-800 px-3 text-sm text-zinc-300">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 py-2">
          <SlidersHorizontal className="size-4 shrink-0" />
          {basis === 'count' ? 'Sayım tarihi' : 'Eşitleme tarihi'} · {from || to ? (dateLabel(from) || 'Başlangıç') + ' – ' + (dateLabel(to) || 'Bugün') : 'Tüm tarihler'}
          <ChevronDown className="ml-auto size-4 shrink-0 group-open:rotate-180" />
        </summary>
        <div className="grid grid-cols-2 items-end gap-2 pb-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
          <label className="col-span-2 sm:col-span-1">Tarih türü
            <select className={control} value={basis} onChange={(e) => setFilters({ ...filters, basis: e.target.value })}>
              <option value="sync">Eşitleme tarihi</option>
              <option value="count">Sayım tarihi</option>
            </select>
          </label>
          <label className="min-w-0">Başlangıç<input type="date" className={control} value={from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></label>
          <label className="min-w-0">Bitiş<input type="date" className={control} value={to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></label>
          <button type="button" className="min-h-10 text-violet-300" onClick={() => setFilters({ ...filters, from: '', to: '' })}>Tarihi temizle</button>
        </div>
      </details>
      {invalid ? <p role="alert" className="text-sm text-rose-300">Bitiş tarihi başlangıçtan önce olamaz.</p> : status || (
        <>
          {summary && summary.count > 0 && <Summary data={summary} />}
          <HistoryRows empty={query.trim() || filtered ? 'Bu filtrelerle eşleşen işlem yok.' : 'Henüz etkin bir eşitleme yok.'}>
            {entries.map((row) => <DifferenceRow key={row.id} row={row} showCost={!!summary?.cost} />)}
          </HistoryRows>
        </>
      )}
      {pagination}
    </>
  );
}
