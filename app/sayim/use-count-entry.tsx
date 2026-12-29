'use client';

import { useCallback, useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { AlertTriangle, Check, Delete, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { vibrateIfAllowed } from '@/components/barcode-scanner';
import { Button } from '@/components/ui/button';
import { ItemSummary } from './count-search';
import { cn } from '@/lib/utils';
import * as countActions from '@/lib/stock-counts';
import { formatCountDay, formatCountNumber, formatCountTime } from '@/lib/stock-count-format';
import type { CountItem, RecentCount, StockCountEntry } from '@/types';

const MAX_DIGITS = 6;
type CountStep = 'choose' | 'new' | 'add' | 'confirm';
const WARNING_VIBRATION = [150, 80, 150];
const DIGIT_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

function actionErrorText(error: string | undefined, fallback: string): string {
  if (error === 'unauthorized') return 'Oturum süreniz dolmuş. Lütfen yeniden giriş yapın.';
  return error ? `${fallback}: ${error}` : fallback;
}

function RecentCountAlert({ count }: { count: RecentCount }) {
  const last = count.lastAddition;
  const details = [
    `${formatCountNumber(count.quantity)} adet`,
    formatCountTime(count.countedAt) ? `saat ${formatCountTime(count.countedAt)}` : '',
    count.countedBy,
  ].filter(Boolean);
  return (
    <div className="flex items-start gap-3 rounded-lg bg-rose-700 p-4 text-white">
      <AlertTriangle className="mt-0.5 h-7 w-7 shrink-0" />
      <div className="min-w-0">
        <Dialog.Title className="text-xl font-bold leading-snug">
          Bu ürün {formatCountDay(count.day, false)} tarihinde sayılmıştır.
        </Dialog.Title>
        <Dialog.Description className="mt-2 break-words font-medium tabular-nums">
          {last ? (
            <>
              Birleşik toplam {formatCountNumber(count.quantity)} adet
              <span className="block text-sm">
                Son ekleme · {formatCountDay(last.day, false)} · {formatCountTime(last.at)} · +{formatCountNumber(last.quantity)} adet
              </span>
            </>
          ) : details.join(' · ')}
        </Dialog.Description>
      </div>
    </div>
  );
}

function AdditionReview({ count, amount }: { count: RecentCount; amount: number }) {
  return (
    <>
      <Dialog.Title className="text-xl font-bold text-white">Eklemeyi onaylıyor musunuz?</Dialog.Title>
      <Dialog.Description className="text-zinc-200">
        {formatCountDay(count.day, false)} günü saat {formatCountTime(count.countedAt)} itibarıyla başlayan sayımdaki{' '}
        <strong>{formatCountNumber(count.quantity)} adedin</strong> üzerine <strong>{formatCountNumber(amount)} adet</strong> eklenecek.
        <span className="sr-only"> Yeni toplam {formatCountNumber(count.quantity + amount)} adet.</span>
      </Dialog.Description>
      <dl className="space-y-2 rounded-xl border border-zinc-700 bg-zinc-900 p-4 text-zinc-300 tabular-nums">
        <div className="flex justify-between gap-2">
          <dt>Önceki sayım</dt><dd>{formatCountNumber(count.quantity)}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt>Eklenecek</dt><dd>+{formatCountNumber(amount)}</dd>
        </div>
        <div className="flex flex-wrap justify-between gap-2 border-t border-zinc-700 pt-2 text-xl font-bold text-white">
          <dt>Yeni toplam</dt><dd>{formatCountNumber(count.quantity + amount)} adet</dd>
        </div>
      </dl>
      <p className="text-sm text-zinc-400">Sayımlar birleştirilecek. İlgili günlerde aynı toplam görünecek. Ürün stoğu değişmeyecek.</p>
    </>
  );
}

function KeypadButton({ className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        'flex h-[clamp(2.75rem,6.8dvh,3.5rem)] touch-manipulation select-none items-center justify-center rounded-lg bg-zinc-800 text-2xl font-semibold text-white transition-colors active:bg-zinc-600',
        className
      )}
      {...props}
    />
  );
}

export function useCountEntry(onSaved: (entry: StockCountEntry) => void, onAlreadyCounted?: () => void) {
  const [selected, setSelected] = useState<CountItem | null>(null);
  const [step, setStep] = useState<CountStep>('new');
  const [quantity, setQuantity] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const sheetOpen = selected !== null;
  const recent = selected?.recentCount;
  const fullScreen = step === 'choose' || step === 'confirm';
  const adding = step === 'add' || step === 'confirm';
  const overflow = adding && recent && recent.quantity + Number(quantity) >= 10 ** MAX_DIGITS;
  const canSubmit = !saving && quantity !== '' && (!adding || (Number(quantity) > 0 && !overflow));

  const openItem = useCallback((item: CountItem) => {
    setQuantity('');
    setSelected(item);
    setSaveError('');
    setStep(item.recentCount ? 'choose' : 'new');
    if (item.recentCount) vibrateIfAllowed(WARNING_VIBRATION);
  }, []);

  const closeSheet = useCallback(() => {
    setSelected(null);
    setQuantity('');
    setStep('new');
    setSaveError('');
  }, []);

  const enterQuantity = (mode: 'new' | 'add') => {
    setSaveError('');
    setStep(mode);
  };

  const pressDigit = useCallback((digit: string) => {
    setSaveError('');
    setQuantity((current) => {
      const next = (current === '0' ? '' : current) + digit;
      return next.length > MAX_DIGITS ? current : next;
    });
  }, []);

  const backspace = useCallback(() => {
    setSaveError('');
    setQuantity((current) => current.slice(0, -1));
  }, []);

  const save = useCallback(async () => {
    if (!selected || !canSubmit || step === 'choose') return;
    if (step === 'add') {
      setStep('confirm');
      return;
    }
    const value = Number.parseInt(quantity, 10);
    if (!Number.isInteger(value) || value < 0) return;
    const previous = selected.recentCount;
    if (step === 'confirm' && !previous) return;
    setSaving(true);
    setSaveError('');
    try {
      const mode: 'add' | 'new' = step === 'confirm' ? 'add' : 'new';
      const res = await countActions.saveStockCount({
        itemId: selected.id,
        quantity: value,
        ...(previous ? { previous, mode } : {}),
      });
      const entry = res.entry;
      if (res.alreadyCounted) {
        onAlreadyCounted?.();
        openItem({ ...selected, recentCount: res.alreadyCounted });
        setSaveError('Son sayım değişti. İşleminiz kaydedilmedi. Güncel sayımı kontrol edip yeniden seçim yapın.');
        return;
      }
      if (!res.success || !entry) {
        setSaveError(actionErrorText(res.error, 'Kaydedilemedi'));
        return;
      }
      toast.success(
        step === 'confirm'
          ? `${formatCountNumber(value)} adet eklendi. Yeni toplam ${formatCountNumber(entry.quantity)} adet.`
          : `${formatCountNumber(value)} adet kaydedildi`,
        { description: selected.name }
      );
      onSaved(entry);
      closeSheet();
    } catch {
      setSaveError('Bağlantı kesildi. Tekrar denemeden önce geçmiş sayımları kontrol edin.');
    } finally {
      setSaving(false);
    }
  }, [selected, canSubmit, step, quantity, closeSheet, openItem, onSaved, onAlreadyCounted]);

  // Klavyesi olan cihazlarda tuş takımı klavyeden de kullanılabilir
  useEffect(() => {
    if (!selected || fullScreen || saving) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (/^[0-9]$/.test(event.key)) {
        event.preventDefault();
        pressDigit(event.key);
      } else if (event.key === 'Backspace') {
        event.preventDefault();
        backspace();
      } else if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        void save();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, fullScreen, saving, pressDigit, backspace, save]);

  const dialog = (
    <Dialog.Root open={sheetOpen} onOpenChange={(open) => { if (!open && !saving) closeSheet(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/55" />
        <Dialog.Content
          key={step}
          role={fullScreen ? 'alertdialog' : 'dialog'}
          {...(fullScreen ? {} : { 'aria-describedby': undefined })}
          onPointerDownOutside={(event) => event.preventDefault()}
          onOpenAutoFocus={(event) => {
            // Okuyucunun Enter tuşu kendiliğinden bir düğmeye basmasın.
            event.preventDefault();
            if (event.target instanceof HTMLElement) event.target.focus();
          }}
          className={cn(
            'fixed inset-x-0 bottom-0 z-[101] mx-auto overflow-y-auto bg-zinc-950 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl outline-none',
            fullScreen
              ? 'flex h-dvh flex-col pt-[max(1rem,env(safe-area-inset-top))]'
              : 'max-h-[95dvh] max-w-xl rounded-t-2xl border border-b-0 border-zinc-700'
          )}
        >
          {selected && recent && step === 'choose' ? (
            <div className="m-auto w-full max-w-md space-y-4">
              <RecentCountAlert count={recent} />
              <ItemSummary item={selected} />
              {saveError && <p role="alert" className="text-amber-300">{saveError}</p>}
              <p className="text-lg font-semibold text-white">Ne yapmak istersiniz?</p>
              <div className="grid gap-3">
                <Button type="button" className="h-14 text-lg" onClick={() => enterQuantity('add')}>
                  Üstüne ekle
                </Button>
                <Button type="button" variant="outline" className="h-14 border-zinc-600 text-lg" onClick={() => enterQuantity('new')}>
                  Yeni sayım ekle
                </Button>
                <Button type="button" variant="ghost" className="h-12 text-base" onClick={closeSheet}>Vazgeç</Button>
              </div>
            </div>
          ) : selected && recent && step === 'confirm' ? (
            <div className="m-auto w-full max-w-md space-y-4">
              <ItemSummary item={selected} />
              <AdditionReview count={recent} amount={Number(quantity)} />
              {saveError && <p role="alert" className="text-rose-300">{saveError}</p>}
              <div className="grid gap-2">
                <Button type="button" className="h-14 gap-2 text-lg" disabled={!canSubmit} onClick={() => void save()}>
                  {saving ? <Loader2 className="h-5 w-5 animate-spin" /> : <Check className="h-5 w-5" />}
                  Onayla ve ekle
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="h-12 border-zinc-700 text-base"
                  disabled={saving}
                  onClick={() => enterQuantity('add')}
                >
                  Adedi düzelt
                </Button>
                <Button type="button" variant="ghost" className="h-12 text-base" disabled={saving} onClick={closeSheet}>Vazgeç</Button>
              </div>
            </div>
          ) : selected && (
            <div className="space-y-3">
              <Dialog.Title className="sr-only">{adding ? 'Eklenecek adedi girin' : 'Sayılan adedi girin'}</Dialog.Title>
              {recent && adding ? (
                <div role="alert" className="sticky top-0 z-10 rounded-lg bg-rose-700 p-3 text-lg font-bold leading-snug text-white">
                  Bu sayım {formatCountDay(recent.day, false)} tarihindeki {formatCountNumber(recent.quantity)} adetlik
                  sayımın üzerine eklenecektir.
                </div>
              ) : recent ? (
                <p className="rounded-lg bg-zinc-900 p-3 text-sm text-zinc-200">
                  Bugün için yeni bir sayım açılacak. Önceki sayım korunacak.
                </p>
              ) : null}
              <ItemSummary item={selected} />
              <div>
                <div className="mb-1 text-xs font-medium uppercase tracking-wide text-zinc-400">
                  {adding ? 'Eklenecek adet' : 'Sayılan adet'}
                </div>
                <div
                  className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-right text-4xl font-semibold tabular-nums text-white"
                  aria-live="polite"
                >
                  {quantity === '' ? <span className="text-zinc-600">0</span> : formatCountNumber(Number(quantity))}
                </div>
              </div>
              {overflow ? (
                <p role="alert" className="text-sm text-rose-300">Yeni toplam 999.999 adedi aşamaz.</p>
              ) : adding && quantity === '0' ? (
                <p role="alert" className="text-sm text-rose-300">Eklenecek adet en az 1 olmalıdır.</p>
              ) : null}
              {saveError && <p role="alert" className="text-rose-300">{saveError}</p>}
              <fieldset className="grid grid-cols-3 gap-2" disabled={saving}>
                {DIGIT_KEYS.map((digit) => (
                  <KeypadButton key={digit} onClick={() => pressDigit(digit)}>
                    {digit}
                  </KeypadButton>
                ))}
                <KeypadButton onClick={() => { setSaveError(''); setQuantity(''); }} className="text-base font-medium text-zinc-300">
                  Temizle
                </KeypadButton>
                <KeypadButton onClick={() => pressDigit('0')}>0</KeypadButton>
                <KeypadButton onClick={backspace} aria-label="Son rakamı sil">
                  <Delete className="h-6 w-6" />
                </KeypadButton>
              </fieldset>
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
                <Button type="button" onClick={() => void save()} disabled={!canSubmit} className="h-14 gap-2 text-lg">
                  {saving ? <Loader2 className="h-5 w-5 animate-spin" /> : <Check className="h-5 w-5" />}
                  {adding ? 'Devam et' : 'Kaydet'}
                </Button>
              </div>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
  return { openItem, sheetOpen, dialog };
}
