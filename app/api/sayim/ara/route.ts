import { findCountItems, searchCountItems } from '@/lib/stock-counts';

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const code = params.get('q') ?? '';
  const offset = Number(params.get('offset') ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || code.length > 120) {
    return Response.json({ success: false, error: 'Geçersiz arama.' }, { status: 400, headers });
  }
  const search = params.get('scan') === '1' ? findCountItems : searchCountItems;
  const result = await search(code, offset);
  if (result.success) return Response.json(result, { headers });
  const expired = result.error === 'unauthorized';
  return Response.json({
    success: false,
    error: expired ? 'Oturum süreniz dolmuş. Lütfen yeniden giriş yapın.' : 'Ürünler aranamadı. Tekrar deneyin.',
  }, { status: expired ? 401 : 500, headers });
}
