'use client';

/**
 * Kamerayla barkod okuyucu.
 *
 * Bileşen ekrana gelince arka kamerayı kendiliğinden açar ve görüntüde barkod arar.
 * Tarayıcının kendi okuyucusu (BarcodeDetector — Android Chrome) varsa onu kullanır;
 * yoksa (iPhone / Safari) @zxing/library ile aynı işi JavaScript'te yapar.
 *
 * Kamera yalnızca güvenli bağlantıda (https ya da localhost) açılabilir.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { CameraOff, Flashlight, FlashlightOff, Loader2, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';

type ScannerStatus = 'starting' | 'scanning' | 'denied' | 'unavailable' | 'insecure' | 'error';

type Decoder = (video: HTMLVideoElement) => Promise<string | null>;

type NativeDetector = { detect: (source: HTMLVideoElement) => Promise<{ rawValue?: string }[]> };
type NativeDetectorCtor = {
  new (options?: { formats?: string[] }): NativeDetector;
  getSupportedFormats?: () => Promise<string[]>;
};

/** Ürün etiketlerinde görülen biçimler (tarayıcının kendi okuyucusundaki adlarıyla). */
const NATIVE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'codabar'];

const SCAN_INTERVAL_MS = 140;
const PAUSED_INTERVAL_MS = 250;
/** Aynı kod art arda iki karede okunmadan kabul edilmez (yanlış okumayı önler). */
const CONFIRM_WINDOW_MS = 1500;
/**
 * Bildirilen kod, kameranın görüşünden çıkana kadar yeniden bildirilmez; görüşten çıktığı,
 * bu süre boyunca hiç okunmamasından anlaşılır. Aynı ürünü yeniden saymak için kamerayı
 * etiketten çekip geri getirmek yeterlidir.
 */
const REPEAT_GRACE_MS = 1200;

/**
 * Telefonu titreştirir (destekleyen cihazlarda). Kullanıcı sayfaya henüz dokunmadıysa
 * tarayıcı titreşimi engelleyip konsola hata yazar; o durumda hiç denenmez.
 */
export function vibrateIfAllowed(pattern: number | number[]): void {
  try {
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
    navigator.vibrate?.(pattern);
  } catch {
    /* titreşim desteklenmiyor */
  }
}

async function createNativeDecoder(): Promise<Decoder | null> {
  const Ctor = (window as unknown as { BarcodeDetector?: NativeDetectorCtor }).BarcodeDetector;
  if (!Ctor) return null;
  try {
    const supported = Ctor.getSupportedFormats ? await Ctor.getSupportedFormats() : NATIVE_FORMATS;
    const formats = NATIVE_FORMATS.filter((format) => supported.includes(format));
    if (!formats.length) return null;
    const detector = new Ctor({ formats });
    return async (video) => {
      const found = await detector.detect(video);
      const value = found.find((entry) => entry.rawValue)?.rawValue;
      return value ? String(value) : null;
    };
  } catch {
    return null;
  }
}

async function createZxingDecoder(): Promise<Decoder> {
  const zxing = await import('@zxing/library');
  const hints = new Map<number, unknown>();
  hints.set(zxing.DecodeHintType.POSSIBLE_FORMATS, [
    zxing.BarcodeFormat.EAN_13,
    zxing.BarcodeFormat.EAN_8,
    zxing.BarcodeFormat.UPC_A,
    zxing.BarcodeFormat.UPC_E,
    zxing.BarcodeFormat.CODE_128,
    zxing.BarcodeFormat.CODE_39,
    zxing.BarcodeFormat.ITF,
    zxing.BarcodeFormat.CODABAR,
  ]);
  // Yalnızca çizgili (tek boyutlu) barkodlar okunur. Genel MultiFormatReader bu sürümde
  // barkod bulamadığı her karede konsola uyarı yazdığı için doğrudan bu okuyucu kullanılır.
  const decodeHints = hints as ConstructorParameters<typeof zxing.MultiFormatOneDReader>[0];
  const reader = new zxing.MultiFormatOneDReader(decodeHints);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });

  return async (video) => {
    const videoWidth = video.videoWidth;
    const videoHeight = video.videoHeight;
    if (!context || !videoWidth || !videoHeight) return null;
    // Ekranda görünen orta bölgeyi kırp ve küçült: daha az piksel, daha hızlı okuma
    const cropWidth = videoWidth;
    const cropHeight = Math.round(videoHeight * 0.6);
    const scale = Math.min(1, 960 / cropWidth);
    const width = Math.max(1, Math.round(cropWidth * scale));
    const height = Math.max(1, Math.round(cropHeight * scale));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    context.drawImage(video, 0, Math.round((videoHeight - cropHeight) / 2), cropWidth, cropHeight, 0, 0, width, height);
    const rgba = context.getImageData(0, 0, width, height).data;
    const luminance = new Uint8ClampedArray(width * height);
    for (let i = 0, p = 0; i < luminance.length; i++, p += 4) {
      luminance[i] = (rgba[p] * 306 + rgba[p + 1] * 601 + rgba[p + 2] * 117) >> 10;
    }
    try {
      const source = new zxing.RGBLuminanceSource(luminance, width, height);
      const bitmap = new zxing.BinaryBitmap(new zxing.HybridBinarizer(source));
      const text = reader.decode(bitmap, decodeHints).getText();
      return text ? String(text) : null;
    } catch {
      return null; // bu karede barkod yok
    }
  };
}

/** Fener (torch) henüz standart tiplerde yok; destekleyen cihazlarda yetenek olarak gelir. */
type TorchCapabilities = MediaTrackCapabilities & { torch?: boolean };

export interface BarcodeScannerProps {
  /** true iken kamera açık kalır ama barkod aranmaz (ör. adet girilirken). */
  paused?: boolean;
  onDetected: (code: string) => void;
  className?: string;
}

export default function BarcodeScanner({ paused = false, onDetected, className }: BarcodeScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const pausedRef = useRef(paused);
  const onDetectedRef = useRef(onDetected);
  /** Son bildirilen kod. Kamera yeniden başlasa da korunur ki aynı etiket hemen yeniden açılmasın. */
  const repeatBlockRef = useRef({ code: '', seenAt: 0 });

  const [status, setStatus] = useState<ScannerStatus>('starting');
  const [attempt, setAttempt] = useState(0);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    onDetectedRef.current = onDetected;
  }, [onDetected]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stream: MediaStream | null = null;

    const stop = () => {
      if (timer) clearTimeout(timer);
      timer = undefined;
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
      trackRef.current = null;
      const video = videoRef.current;
      if (video) video.srcObject = null;
    };

    const start = async () => {
      await Promise.resolve(); // durum güncellemeleri etkinin gövdesinde eşzamanlı yapılmasın
      if (cancelled) return;
      setTorchSupported(false);
      setTorchOn(false);
      if (!window.isSecureContext) {
        setStatus('insecure');
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('unavailable');
        return;
      }
      setStatus('starting');

      let opened: MediaStream;
      try {
        opened = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        });
      } catch (error) {
        if (cancelled) return;
        const name = (error as { name?: string } | null)?.name || '';
        if (name === 'NotAllowedError' || name === 'SecurityError') setStatus('denied');
        else if (name === 'NotFoundError' || name === 'OverconstrainedError') setStatus('unavailable');
        else setStatus('error');
        return;
      }
      if (cancelled) {
        opened.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = opened;

      const video = videoRef.current;
      if (!video) return;
      video.srcObject = opened;
      try {
        await video.play();
      } catch {
        /* otomatik oynatma engellenirse kullanıcı dokununca başlar */
      }

      const track = opened.getVideoTracks()[0];
      trackRef.current = track ?? null;
      try {
        const capabilities = track?.getCapabilities?.() as TorchCapabilities | undefined;
        setTorchSupported(Boolean(capabilities?.torch));
      } catch {
        setTorchSupported(false);
      }

      let decode: Decoder;
      try {
        decode = (await createNativeDecoder()) ?? (await createZxingDecoder());
      } catch {
        if (!cancelled) setStatus('error');
        return;
      }
      if (cancelled) return;
      setStatus('scanning');

      let candidate = '';
      let candidateAt = 0;
      const block = repeatBlockRef.current;

      const tick = async () => {
        if (cancelled) return;
        const now = Date.now();
        if (pausedRef.current || document.hidden || video.readyState < 2) {
          // Duraklatılmışken okunan son kod engelli kalır: devam edince aynı etiket yeniden açılmaz
          if (block.code) block.seenAt = now;
          candidate = '';
          timer = setTimeout(tick, PAUSED_INTERVAL_MS);
          return;
        }
        let value: string | null = null;
        try {
          value = await decode(video);
        } catch {
          value = null;
        }
        if (cancelled) return;
        const code = (value || '').trim();
        if (block.code && code === block.code) {
          // Aynı etiket hâlâ görüşte: yeniden bildirme
          block.seenAt = now;
          candidate = '';
        } else {
          if (block.code && now - block.seenAt > REPEAT_GRACE_MS) block.code = '';
          if (code) {
            if (code === candidate && now - candidateAt <= CONFIRM_WINDOW_MS) {
              candidate = '';
              block.code = code;
              block.seenAt = now;
              vibrateIfAllowed(60);
              onDetectedRef.current(code);
            } else {
              candidate = code;
              candidateAt = now;
            }
          }
        }
        timer = setTimeout(tick, SCAN_INTERVAL_MS);
      };
      timer = setTimeout(tick, SCAN_INTERVAL_MS);
    };

    // Sekme arka plana geçince kamerayı bırak, geri gelince yeniden aç
    const onVisibility = () => {
      if (document.hidden) stop();
      else setAttempt((value) => value + 1);
    };
    document.addEventListener('visibilitychange', onVisibility);

    if (!document.hidden) void start();

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      stop();
    };
  }, [attempt]);

  const toggleTorch = useCallback(async () => {
    const track = trackRef.current;
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  }, [torchOn]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  const problem: { title: string; detail: string } | null =
    status === 'denied'
      ? {
          title: 'Kamera izni verilmedi',
          detail: 'Tarayıcının adres çubuğundaki site ayarlarından kameraya izin verip tekrar deneyin.',
        }
      : status === 'unavailable'
        ? { title: 'Kamera bulunamadı', detail: 'Bu cihazda kullanılabilir bir kamera yok. Barkodu aşağıdan elle girebilirsiniz.' }
        : status === 'insecure'
          ? {
              title: 'Kamera bu adreste açılamıyor',
              detail: 'Kamera yalnızca güvenli bağlantıda (https) çalışır. Barkodu aşağıdan elle girebilirsiniz.',
            }
          : status === 'error'
            ? { title: 'Kamera açılamadı', detail: 'Kamerayı başka bir uygulama kullanıyor olabilir. Tekrar deneyin.' }
            : null;

  return (
    <div className={cn('relative overflow-hidden rounded-xl border border-zinc-800 bg-black', className)}>
      <video ref={videoRef} className="absolute inset-0 h-full w-full object-cover" playsInline muted autoPlay />

      {status === 'scanning' ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div
            className={cn(
              'relative h-[46%] w-[82%] max-w-md rounded-lg border-2 transition-colors',
              paused ? 'border-white/25' : 'border-emerald-400/80'
            )}
          >
            {!paused ? <div className="absolute inset-x-3 top-1/2 h-0.5 -translate-y-1/2 animate-pulse bg-rose-500/90" /> : null}
          </div>
        </div>
      ) : null}

      {status === 'scanning' ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center">
          <span className="rounded-full bg-black/60 px-3 py-1 text-xs text-zinc-200">
            {paused ? 'Okuma duraklatıldı' : 'Barkodu çerçevenin içine getirin'}
          </span>
        </div>
      ) : null}

      {status === 'starting' ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-zinc-300">
          <Loader2 className="h-6 w-6 animate-spin" />
          <span className="text-sm">Kamera açılıyor…</span>
        </div>
      ) : null}

      {problem ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-zinc-950 px-6 text-center">
          <CameraOff className="h-7 w-7 text-zinc-500" />
          <div className="text-sm font-medium text-white">{problem.title}</div>
          <div className="max-w-xs text-xs text-zinc-400">{problem.detail}</div>
          {status !== 'insecure' ? (
            <button
              type="button"
              onClick={retry}
              className="mt-1 inline-flex items-center gap-2 rounded-md border border-zinc-700 px-3 py-2 text-sm text-zinc-200 hover:bg-white/5"
            >
              <RefreshCw className="h-4 w-4" />
              Tekrar dene
            </button>
          ) : null}
        </div>
      ) : null}

      {status === 'scanning' && torchSupported ? (
        <button
          type="button"
          onClick={toggleTorch}
          aria-label={torchOn ? 'Feneri kapat' : 'Feneri aç'}
          aria-pressed={torchOn}
          className={cn(
            'absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-full border backdrop-blur',
            torchOn ? 'border-amber-300/60 bg-amber-400/90 text-black' : 'border-white/20 bg-black/50 text-white'
          )}
        >
          {torchOn ? <Flashlight className="h-5 w-5" /> : <FlashlightOff className="h-5 w-5" />}
        </button>
      ) : null}
    </div>
  );
}
