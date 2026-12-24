/** Sayım ekranlarında ortak tarih/saat biçimleri (Türkiye saati). */

/** "2026-12-24" → "24 Aralık 2026 Perşembe" */
export function formatCountDay(day: string, withWeekday = true): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return day;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12));
  return date.toLocaleDateString('tr-TR', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    ...(withWeekday ? { weekday: 'long' as const } : {}),
  });
}

/** ISO zaman → "14:05" */
export function formatCountTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' });
}

export function formatCountNumber(value: number): string {
  return (Number(value) || 0).toLocaleString('tr-TR');
}
