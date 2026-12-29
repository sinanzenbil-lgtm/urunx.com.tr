'use client';

import Link from 'next/link';
import { useSelectedLayoutSegment } from 'next/navigation';
import { ArrowLeft, CalendarDays, ChartNoAxesCombined, ClipboardList, History, Package } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const views = [
  { segment: '', label: 'Günler', icon: CalendarDays },
  { segment: 'urunler', label: 'Ürünler', icon: Package },
  { segment: 'esitlemeler', label: 'Eşitlemeler', icon: History },
  { segment: 'sayilmayanlar', label: 'Sayılmayanların listesi', icon: ClipboardList },
  { segment: 'farklar', label: 'Sayım farkları', icon: ChartNoAxesCombined },
];

export default function HistoryLayout({ children }: { children: React.ReactNode }) {
  const segment = useSelectedLayoutSegment();
  const active = views.find((view) => view.segment === segment) ?? views[0];

  return (
    <div className="count-history mx-auto flex w-full max-w-5xl flex-col gap-4">
      <header className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-bold leading-tight tracking-tight text-white sm:text-2xl">Geçmiş Sayımlar</h1>
        <Link href="/sayim" className={buttonVariants({ variant: 'outline', className: 'shrink-0 gap-2 border-zinc-700 px-3' })}>
          <ArrowLeft className="size-4" />
          Sayım
        </Link>
      </header>
      <nav aria-label="Sayım geçmişi" className="grid grid-cols-6 gap-1 lg:grid-cols-[1fr_1fr_1.2fr_1.7fr_1.3fr] rounded-xl border border-zinc-800 bg-zinc-900/70 p-1">
        {views.map(({ segment, label, icon: Icon }) => (
          <Link
            key={label}
            href={segment ? '/sayim/gecmis/' + segment : '/sayim/gecmis'}
            aria-current={active.segment === segment ? 'page' : undefined}
            className={cn(
              'col-span-2 flex min-h-12 min-w-0 flex-col px-1 py-1 text-center lg:col-span-1 items-center justify-center gap-1 rounded-lg text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-violet-300 sm:min-h-11 sm:flex-row sm:gap-2 sm:text-sm',
              (segment === 'sayilmayanlar' || segment === 'farklar') && 'col-span-3',
              active.segment === segment ? 'bg-primary text-white' : 'text-zinc-400 hover:bg-white/5 hover:text-white'
            )}
          >
            <Icon className="size-4 shrink-0" />
            <span>{label}</span>
          </Link>
        ))}
      </nav>
      {children}
    </div>
  );
}
