import { getCountDifferences, getProductCounts, getStockCountDays, getStockCountReport, getStockSyncHistory, getUncountedItems } from '@/lib/stock-counts';

const headers = { 'Cache-Control': 'private, no-store' };

function failure(status: number, error: string) {
  return Response.json({ success: false, entries: [], error }, { status, headers });
}

// Her sorgu kendi oturum kontrolünü yapar. Liste okumaları sekme geçişlerinden bağımsızdır.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const query = params.get('q') ?? '';
  const offset = Number(params.get('offset') ?? 0);
  const day = params.get('day') ?? '';
  if (!Number.isSafeInteger(offset) || offset < 0) return failure(400, 'Geçersiz sayfa.');

  let result;
  switch (params.get('view')) {
    case 'gunler': {
      const { days, success, error } = await getStockCountDays();
      result = { entries: days, success, error };
      break;
    }
    case 'gun':
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return failure(400, 'Geçersiz tarih.');
      result = await getStockCountReport(day);
      break;
    case 'urunler':
      result = await getProductCounts(query, offset);
      break;
    case 'sayilmayanlar':
      result = await getUncountedItems(query, offset);
      break;
    case 'farklar': {
      const from = params.get('from') || '';
      const to = params.get('to') || '';
      if ([from, to].some((d) => d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) || (from && to && from > to)) {
        return failure(400, 'Geçersiz tarih aralığı.');
      }
      result = await getCountDifferences(query, offset, {
        from, to, basis: params.get('basis') || 'sync',
        direction: params.get('direction') || 'all', order: params.get('order') || 'latest',
      });
      break;
    }
    case 'esitlemeler':
      result = await getStockSyncHistory(query, offset);
      break;
    default:
      return failure(400, 'Geçersiz liste.');
  }
  if (result.success) return Response.json(result, { headers });
  if (result.error === 'unauthorized') return failure(401, 'unauthorized');
  if (result.error === 'forbidden') return failure(403, 'Bu rapora erişim yetkiniz yok.');
  return failure(500, 'Liste yüklenemedi. Lütfen yeniden deneyin.');
}
