'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowLeft, CalendarDays, History, Package } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const views = [
  { path: '/sayim/gecmis', label: 'Gün gün', icon: CalendarDays },
  { path: '/sayim/gecmis/urunler', label: 'Ürün bazında göster', icon: Package },
  { path: '/sayim/gecmis/esitlemeler', label: 'Geçmiş stok eşitleme işlemleri', icon: History },
];

export function HistoryHeader({ title = 'Geçmiş Sayımlar', day = false }: { title?: string; day?: boolean }) {
  const pathname = usePathname();
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold leading-tight tracking-tight text-white sm:text-2xl">{title}</h1>
        <Link href={day ? views[0].path : '/sayim'} className={cn(buttonVariants({ variant: 'outline', className: 'shrink-0 gap-2 border-zinc-700' }))}>
          <ArrowLeft className="h-4 w-4" />
          {day ? 'Günler' : 'Sayım'}
        </Link>
      </div>
      <nav aria-label="Sayım geçmişi" className="grid grid-cols-[2fr_3fr] gap-2 lg:flex">
        {views.slice(day ? 2 : 0).map(({ path, label, icon: Icon }) => (
          <Link
            key={path}
            href={path}
            aria-current={path === pathname ? 'page' : undefined}
            className={cn(buttonVariants({
              variant: 'outline',
              className: 'h-auto min-h-11 gap-1.5 whitespace-normal border-zinc-700 px-2 text-center text-sm last:col-span-2 aria-[current=page]:border-primary aria-[current=page]:bg-primary/20 sm:px-4',
            }))}
          >
            <Icon className="h-4 w-4 shrink-0" />
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
}
