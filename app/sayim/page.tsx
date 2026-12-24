'use client';

/**
 * Sayım ekranı (telefon öncelikli).
 *
 * Açılınca kamera kendiliğinden başlar ve ekranın üst yarısında durur. Barkod okununca
 * ürün bilgisi ve tuş takımı alttan açılır; adet girilip Kaydet'e basılınca sayım kaydı
 * oluşur. Sistemdeki stok adedi bu ekranda hiç gösterilmez ve sayım stok adedini değiştirmez.
 * Bir ürün aynı gün yalnızca bir kez sayılabilir; ikinci okutmada kırmızı uyarı çıkar.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Check, Delete, History, Loader2, Package, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import BarcodeScanner, { vibrateIfAllowed } from '@/components/barcode-scanner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import * as countActions from '@/lib/stock-counts';
import { formatCountNumber, formatCountTime } from '@/lib/stock-count-format';
import type { CountItem, StockCountEntry, TodayCount } from '@/types';

const MAX_DIGITS = 6;
/** Ürün bugün zaten sayılmışsa verilen uyarı titreşimi */
const WARNING_VIBRATION = [150, 80, 150];
/** Birden fazla ürün bulununca gösterilen seçim listesi */
interface ItemChoices {
  items: CountItem[];
  byName: boolean;
  hasMore: boolean;
}

const NO_CHOICES: ItemChoices = { items: [], byName: false, hasMore: false };
const DIGIT_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

function actionErrorText(error: string | undefined, fallback: string): string {
  if (error === 'unauthorized') return 'Oturum süreniz dolmuş. Lütfen yeniden giriş yapın.';
  return error ? `${fallback}: ${error}` : fallback;
}

function ItemSummary({ item }: { item: CountItem }) {
  const details = [item.brand, item.stockCode].filter(Boolean).join(' · ');
  return (
    <div className="flex items-start gap-3">
      <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900">
        {item.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.image} alt="" className="h-full w-full object-cover" />
        ) : (
          <Package className="h-6 w-6 text-zinc-600" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        {/* Ad kısaltılmaz: beden/numara çoğunlukla adın sonunda yazar */}
        <div className="break-words text-base font-semibold leading-snug text-white">{item.name}</div>
        {details ? <div className="mt-0.5 truncate text-sm text-zinc-400">{details}</div> : null}
        {item.barcode ? <div className="truncate font-mono text-xs text-zinc-500">{item.barcode}</div> : null}
      </div>
    </div>
  );
}

/** Kırmızı uyarı: ürün bugün sayılmış, ikinci kez sayılamaz. */
function AlreadyCountedAlert({ count }: { count: TodayCount }) {
  const details = [
    `${formatCountNumber(count.quantity)} adet`,
    formatCountTime(count.countedAt) ? `saat ${formatCountTime(count.countedAt)}` : '',
    count.countedBy,
  ].filter(Boolean);
  return (
    <div role="alert" className="flex items-start gap-3 rounded-lg bg-rose-600 p-4 text-white">
      <AlertTriangle className="mt-0.5 h-7 w-7 shrink-0" />
      <div className="min-w-0">
        <div className="text-lg font-bold leading-snug">Bu ürün bugün sayılmıştır</div>
        <div className="mt-0.5 text-sm font-medium tabular-nums">{details.join(' · ')}</div>
      </div>
    </div>
  );
}

function KeypadButton({ className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        'flex h-14 touch-manipulation select-none items-center justify-center rounded-lg bg-zinc-800 text-2xl font-semibold text-white transition-colors active:bg-zinc-600',
        className
      )}
      {...props}
    />
  );
}

export default function SayimPage() {
  const [selected, setSelected] = useState<CountItem | null>(null);
  const [choices, setChoices] = useState<ItemChoices>(NO_CHOICES);
  const [quantity, setQuantity] = useState('');
  const [looking, setLooking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [today, setToday] = useState<{ day: string; entries: StockCountEntry[] }>({ day: '', entries: [] });
  const lookingRef = useRef(false);

  const sheetOpen = selected !== null || choices.items.length > 0;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await countActions.getStockCountsByDay();
        if (!cancelled && res.success) setToday({ day: res.day, entries: res.entries });
      } catch {
        /* özet yüklenemese de sayım yapılabilir */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const openItem = useCallback((item: CountItem) => {
    setChoices(NO_CHOICES);
    setQuantity('');
    setSelected(item);
    if (item.todayCount) vibrateIfAllowed(WARNING_VIBRATION);
  }, []);

  const closeSheet = useCallback(() => {
    setSelected(null);
    setChoices(NO_CHOICES);
    setQuantity('');
  }, []);

  /** Kameradan gelen kod yalnızca birebir aranır; elle yazılan metin ürün adında da aranır. */
  const lookup = useCallback(
    async (rawCode: string, typed: boolean) => {
      const code = rawCode.trim();
      if (!code || lookingRef.current) return;
      lookingRef.current = true;
      setLooking(true);
      try {
        const res = typed
          ? await countActions.searchCountItems(code)
          : { ...(await countActions.findCountItems(code)), byName: false, hasMore: false };
        if (!res.success) {
          toast.error(actionErrorText(res.error, 'Ürün aranamadı'));
          return;
        }
        if (res.items.length === 0) {
          vibrateIfAllowed([70, 60, 70]);
          toast.error('Ürün bulunamadı', { description: code });
          return;
        }
        // İsimle aramada yazılan kalır: aynı ürünün diğer bedenleri için yeniden yazmak gerekmesin
        if (!res.byName) setManualCode('');
        toast.dismiss(); // önceki ürünün bildirimi telefonda alttaki düğmeleri kapatmasın
        if (res.items.length === 1) openItem(res.items[0]);
        else setChoices({ items: res.items, byName: res.byName, hasMore: res.hasMore });
      } catch {
        toast.error('Bağlantı hatası, tekrar deneyin');
      } finally {
        lookingRef.current = false;
        setLooking(false);
      }
    },
    [openItem]
  );

  const lookupScanned = useCallback((code: string) => void lookup(code, false), [lookup]);

  const pressDigit = useCallback((digit: string) => {
    setQuantity((current) => {
      const next = (current === '0' ? '' : current) + digit;
      return next.length > MAX_DIGITS ? current : next;
    });
  }, []);

  const backspace = useCallback(() => setQuantity((current) => current.slice(0, -1)), []);

  const save = useCallback(async () => {
    if (!selected || selected.todayCount || saving || quantity === '') return;
    const value = Number.parseInt(quantity, 10);
    if (!Number.isInteger(value) || value < 0) return;
    setSaving(true);
    try {
      const res = await countActions.saveStockCount({ itemId: selected.id, quantity: value });
      const entry = res.entry;
      if (res.alreadyCounted) {
        // Bu arada başka biri aynı ürünü saymış: tuş takımı yerine kırmızı uyarı göster
        setQuantity('');
        setSelected({ ...selected, todayCount: res.alreadyCounted });
        vibrateIfAllowed(WARNING_VIBRATION);
        return;
      }
      if (!res.success || !entry) {
        toast.error(actionErrorText(res.error, 'Kaydedilemedi'));
        return;
      }
      toast.success(`${formatCountNumber(value)} adet kaydedildi`, { description: selected.name });
      setToday((previous) =>
        previous.day === entry.day ? { day: entry.day, entries: [entry, ...previous.entries] } : { day: entry.day, entries: [entry] }
      );
      closeSheet();
    } catch {
      toast.error('Bağlantı hatası, kayıt yapılamadı');
    } finally {
      setSaving(false);
    }
  }, [selected, saving, quantity, closeSheet]);

  // Klavyesi olan cihazlarda tuş takımı klavyeden de kullanılabilir
  useEffect(() => {
    if (!selected) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (selected.todayCount) {
        // Uyarı ekranı: rakamlar işlemez, yalnızca kapatılabilir
        if (event.key === 'Escape') {
          event.preventDefault();
          closeSheet();
        }
        return;
      }
      if (/^[0-9]$/.test(event.key)) {
        event.preventDefault();
        pressDigit(event.key);
      } else if (event.key === 'Backspace') {
        event.preventDefault();
        backspace();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        void save();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        if (!saving) closeSheet();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, saving, pressDigit, backspace, save, closeSheet]);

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
        <Link href="/sayim/gecmis">
          <Button variant="outline" className="gap-2 border-zinc-700">
            <History className="h-4 w-4" />
            Geçmiş Sayımlar
          </Button>
        </Link>
      </div>

      <BarcodeScanner className="h-[45dvh] min-h-[220px]" paused={sheetOpen || looking} onDetected={lookupScanned} />

      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          // Telefon klavyesi kapansın, açılan ürün listesinin üstünü örtmesin
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
          void lookup(manualCode, true);
        }}
      >
        <Input
          value={manualCode}
          onChange={(event) => setManualCode(event.target.value)}
          placeholder="Barkod, kod veya ürün adı"
          aria-label="Barkod, stok kodu veya ürün adı"
          autoComplete="off"
          autoCapitalize="off"
          enterKeyHint="search"
          className="h-12 text-base"
        />
        <Button type="submit" disabled={looking || !manualCode.trim()} className="h-12 gap-2 px-4">
          {looking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          Bul
        </Button>
      </form>

      <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
        <div className="flex items-center justify-between gap-3">
          <div className="text-sm text-zinc-400">
            Bugün{' '}
            <span className="font-semibold text-white tabular-nums">{formatCountNumber(todayTotals.entries)}</span> kayıt ·{' '}
            <span className="font-semibold text-white tabular-nums">{formatCountNumber(todayTotals.quantity)}</span> adet
          </div>
          {today.day && today.entries.length > 0 ? (
            <Link href={`/sayim/gecmis/${today.day}`} className="shrink-0 text-sm text-primary hover:underline">
              Tümünü gör
            </Link>
          ) : null}
        </div>
        {recentEntries.length > 0 ? (
          <ul className="mt-2 divide-y divide-zinc-800/80">
            {recentEntries.map((entry) => (
              <li key={entry.id} className="flex items-center gap-3 py-2">
                <span className="w-11 shrink-0 text-xs tabular-nums text-zinc-500">{formatCountTime(entry.createdAt)}</span>
                <span className="min-w-0 flex-1 truncate text-sm text-zinc-200">{entry.name}</span>
                <span className="shrink-0 text-sm font-semibold tabular-nums text-white">{formatCountNumber(entry.quantity)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-xs text-zinc-500">Barkodu okutun ya da ürün adını yazıp Bul&apos;a basın, adedi girip kaydedin.</p>
        )}
      </div>

      {sheetOpen ? (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/55"
          role="dialog"
          aria-modal="true"
          aria-label={selected?.todayCount ? 'Bu ürün bugün sayılmıştır' : selected ? 'Sayılan adedi girin' : 'Ürün seçin'}
        >
          <div className="max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-t-2xl border border-b-0 border-zinc-700 bg-zinc-950 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl">
            {selected?.todayCount ? (
              <div className="space-y-3">
                <AlreadyCountedAlert count={selected.todayCount} />
                <ItemSummary item={selected} />
                <p className="text-sm text-zinc-400">
                  Aynı ürün aynı gün ikinci kez sayılamaz. Adet yanlışsa bugünkü kaydı açıp Güncelle tuşuyla düzeltebilirsiniz.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <Link href={`/sayim/gecmis/${selected.todayCount.day}`} className="block">
                    <Button type="button" variant="outline" className="h-14 w-full border-zinc-700 text-base">
                      Bugünkü kaydı gör
                    </Button>
                  </Link>
                  <Button type="button" onClick={closeSheet} className="h-14 text-lg">
                    Tamam
                  </Button>
                </div>
              </div>
            ) : selected ? (
              <div className="space-y-3">
                <ItemSummary item={selected} />
                <div>
                  <div className="mb-1 text-xs font-medium uppercase tracking-wide text-zinc-500">Sayılan adet</div>
                  <div
                    className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-right text-4xl font-semibold tabular-nums text-white"
                    aria-live="polite"
                  >
                    {quantity === '' ? <span className="text-zinc-600">0</span> : formatCountNumber(Number(quantity))}
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {DIGIT_KEYS.map((digit) => (
                    <KeypadButton key={digit} onClick={() => pressDigit(digit)}>
                      {digit}
                    </KeypadButton>
                  ))}
                  <KeypadButton onClick={() => setQuantity('')} className="text-base font-medium text-zinc-300">
                    Temizle
                  </KeypadButton>
                  <KeypadButton onClick={() => pressDigit('0')}>0</KeypadButton>
                  <KeypadButton onClick={backspace} aria-label="Son rakamı sil">
                    <Delete className="h-6 w-6" />
                  </KeypadButton>
                </div>
                <div className="grid grid-cols-[1fr_2fr] gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={closeSheet}
                    disabled={saving}
                    className="h-14 gap-2 border-zinc-700 text-base"
                  >
                    <X className="h-5 w-5" />
                    Vazgeç
                  </Button>
                  <Button type="button" onClick={() => void save()} disabled={saving || quantity === ''} className="h-14 gap-2 text-lg">
                    {saving ? <Loader2 className="h-5 w-5 animate-spin" /> : <Check className="h-5 w-5" />}
                    Kaydet
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="text-sm font-medium text-white">
                  {choices.byName
                    ? choices.hasMore
                      ? `İlk ${choices.items.length} ürün gösteriliyor. Aradığınız yoksa adı daha ayrıntılı yazın.`
                      : `${choices.items.length} ürün bulundu. Hangisini sayıyorsunuz?`
                    : 'Bu kod birden fazla üründe kayıtlı. Hangisini sayıyorsunuz?'}
                </div>
                <div className="space-y-2">
                  {choices.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => openItem(item)}
                      className="block w-full rounded-lg border border-zinc-800 bg-zinc-900/60 p-3 text-left transition-colors hover:border-zinc-600 active:bg-zinc-800"
                    >
                      <ItemSummary item={item} />
                      {item.todayCount ? (
                        <span className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-rose-600 px-2 py-1 text-xs font-semibold text-white">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          Bugün sayıldı
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
                <Button type="button" variant="outline" onClick={closeSheet} className="h-12 w-full gap-2 border-zinc-700">
                  <X className="h-4 w-4" />
                  Vazgeç
                </Button>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
