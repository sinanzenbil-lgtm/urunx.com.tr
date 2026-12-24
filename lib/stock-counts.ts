'use server';

/**
 * Sayım (envanter sayımı) kayıtları.
 *
 * Bu modül yalnızca kendi tablosuna (stock_counts) yazar. Ürünler (items) yalnızca okunur;
 * stok adedi, hareketler ve diğer tablolar değişmez. Tablonun başka tablolara yabancı
 * anahtarı da yoktur: ürün silinse ya da yedekten geri yüklense bile sayım kayıtları,
 * kaydedildiği andaki ürün adı/barkoduyla olduğu gibi kalır.
 */

import { sql } from './db';
import { requireSession } from './session';
import type { CountItem, StockCountDay, StockCountEntry, StockCountReportEntry, TodayCount } from '@/types';

type Row = Record<string, unknown>;

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_QUANTITY = 999999;
const MAX_CODE_LENGTH = 120;

/** Server Action yanıtı JSON olmalı; Postgres Error nesnesi dönmek 500 üretebilir */
function safeActionError(err: unknown): string {
    if (err instanceof Error) return err.message;
    return String(err);
}

function toIso(v: unknown): string {
    if (v instanceof Date) return v.toISOString();
    const d = new Date(String(v ?? ''));
    return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

/** 0 ile "bilinmiyor" karışmasın: boş değer null kalır. */
function toIntOrNull(v: unknown): number | null {
    if (v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
}

let schemaReady: Promise<void> | null = null;

async function createStockCountsSchema(): Promise<void> {
    await sql`
        CREATE TABLE IF NOT EXISTS stock_counts (
            id TEXT PRIMARY KEY,
            count_day TEXT NOT NULL,
            item_id TEXT,
            barcode TEXT,
            stock_code TEXT,
            item_name TEXT NOT NULL DEFAULT '',
            brand TEXT,
            quantity INTEGER NOT NULL DEFAULT 0,
            counted_by TEXT,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
            stock_at_count INTEGER
        );
    `;
    // Sayım anındaki sistem stoğu sonradan eklendi; önceki kayıtlarda boş (NULL) kalır
    await sql`ALTER TABLE stock_counts ADD COLUMN IF NOT EXISTS stock_at_count INTEGER`;
    await sql`CREATE INDEX IF NOT EXISTS stock_counts_day_idx ON stock_counts(count_day, created_at)`;
    await sql`CREATE INDEX IF NOT EXISTS stock_counts_item_day_idx ON stock_counts(item_id, count_day)`;
}

/**
 * Tabloyu (yoksa) oluşturur. Sunucu örneği başına bir kez çalışır; mevcut tablolara dokunmaz.
 * İlk kullanımda iki sunucu örneği tabloyu aynı anda oluşturmaya kalkarsa Postgres, IF NOT
 * EXISTS olsa bile birine "duplicate key" hatası verebilir; bu yüzden kısa aralıkla yinelenir.
 */
function ensureStockCountsSchema(): Promise<void> {
    if (!schemaReady) {
        schemaReady = (async () => {
            const MAX_ATTEMPTS = 4;
            for (let attempt = 1; ; attempt++) {
                try {
                    await createStockCountsSchema();
                    return;
                } catch (error) {
                    if (attempt >= MAX_ATTEMPTS) throw error;
                    await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
                }
            }
        })().catch((error) => {
            schemaReady = null;
            throw error;
        });
    }
    return schemaReady;
}

function mapEntry(row: Row): StockCountEntry {
    return {
        id: String(row.id),
        day: String(row.count_day || ''),
        itemId: row.item_id ? String(row.item_id) : null,
        name: String(row.item_name || ''),
        barcode: String(row.barcode || ''),
        stockCode: String(row.stock_code || ''),
        brand: String(row.brand || ''),
        quantity: Number(row.quantity) || 0,
        countedBy: String(row.counted_by || ''),
        createdAt: toIso(row.created_at),
    };
}

/** today_* sütunlarından ürünün bugünkü sayımını çıkarır; bugün sayılmadıysa null. */
function mapTodayCount(row: Row | undefined): TodayCount | null {
    if (!row || !(Number(row.today_entries) > 0)) return null;
    return {
        day: String(row.today_day || ''),
        quantity: Number(row.today_quantity) || 0,
        countedBy: String(row.today_counted_by || ''),
        countedAt: toIso(row.today_counted_at),
    };
}

/**
 * Okutulan kodun eşleşebileceği barkod yazımları. Aynı etiket okuyucuya göre 12 haneli
 * (UPC-A) ya da başına 0 eklenmiş 13 haneli (EAN-13) gelebilir; ürün kartında hangisi
 * yazılıysa onu bulabilmek için ikisi de denenir.
 */
function barcodeCandidates(code: string): string[] {
    const candidates = new Set<string>([code]);
    if (/^\d+$/.test(code)) {
        if (code.length === 13 && code.startsWith('0')) candidates.add(code.slice(1));
        if (code.length === 12) candidates.add(`0${code}`);
    }
    return [...candidates];
}

/**
 * Barkod ya da stok koduna göre ürün bulur. Stok adedi ve fiyat bilerek SEÇİLMEZ:
 * sayım ekranına hiç gönderilmez. Aynı barkod birden fazla üründe varsa hepsi döner.
 */
export async function findCountItems(rawCode: string): Promise<{ success: boolean; items: CountItem[]; error?: string }> {
    try {
        await requireSession();
        const code = String(rawCode ?? '').trim();
        if (!code || code.length > MAX_CODE_LENGTH) return { success: true, items: [] };
        await ensureStockCountsSchema();
        const candidates = barcodeCandidates(code);
        const rows = (await sql`
            SELECT i.id, i.name, i.barcode, i.stock_code, i.brand, i.image, tc.*
            FROM items i
            CROSS JOIN LATERAL (
                SELECT COUNT(*)::int AS today_entries,
                       COALESCE(SUM(sc.quantity), 0)::int AS today_quantity,
                       MAX(sc.count_day) AS today_day,
                       MAX(sc.created_at) AS today_counted_at,
                       (array_agg(sc.counted_by ORDER BY sc.created_at DESC))[1] AS today_counted_by
                FROM stock_counts sc
                WHERE sc.item_id = i.id
                  AND sc.count_day = to_char(CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-DD')
            ) tc
            WHERE btrim(i.barcode) = ANY(${candidates})
               OR lower(btrim(i.stock_code)) = lower(${code})
            ORDER BY (btrim(i.barcode) = ${code}) DESC, i.name
            LIMIT 8
        `) as Row[];
        return {
            success: true,
            items: rows.map((row) => ({
                id: String(row.id),
                name: String(row.name || ''),
                barcode: String(row.barcode || '').trim(),
                stockCode: String(row.stock_code || '').trim(),
                brand: String(row.brand || ''),
                image: String(row.image || ''),
                todayCount: mapTodayCount(row),
            })),
        };
    } catch (error) {
        console.error('Error finding count item:', error);
        return { success: false, items: [], error: safeActionError(error) };
    }
}

/**
 * Bir sayım kaydı ekler. Ürün bilgisi istemciden değil veritabanından alınır.
 * Stok adedi DEĞİŞMEZ; yalnızca stock_counts tablosuna bir satır yazılır. O andaki sistem
 * stoğu da aynı komutla kayda işlenir ama yanıtta dönmez (sayan kişi stoğu görmez).
 *
 * Aynı ürün aynı gün yalnızca bir kez sayılabilir. Kaydın kimliği "gün:ürün" olduğu için
 * iki kişi aynı anda kaydetse bile birincil anahtar yalnızca birine izin verir. Ürün o gün
 * sayılmışsa kayıt yapılmaz, mevcut sayım alreadyCounted ile döner.
 */
export async function saveStockCount(input: {
    itemId: string;
    quantity: number;
}): Promise<{ success: boolean; entry?: StockCountEntry; alreadyCounted?: TodayCount; error?: string }> {
    try {
        const session = await requireSession();
        const itemId = String(input?.itemId ?? '').trim();
        const quantity = input?.quantity;
        if (!itemId) return { success: false, error: 'Ürün seçilmedi' };
        if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 0 || quantity > MAX_QUANTITY) {
            return { success: false, error: 'Geçersiz adet' };
        }
        await ensureStockCountsSchema();
        const rows = (await sql`
            INSERT INTO stock_counts (id, count_day, item_id, barcode, stock_code, item_name, brand, quantity, counted_by, stock_at_count)
            SELECT d.day || ':' || i.id, d.day,
                   i.id, btrim(i.barcode), btrim(i.stock_code), i.name, i.brand,
                   ${quantity}::int, ${session.username}::text, COALESCE(i.quantity, 0)
            FROM items i
            CROSS JOIN (SELECT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-DD') AS day) d
            WHERE i.id = ${itemId}
              AND NOT EXISTS (SELECT 1 FROM stock_counts sc WHERE sc.item_id = i.id AND sc.count_day = d.day)
            ON CONFLICT (id) DO NOTHING
            RETURNING id, count_day, item_id, barcode, stock_code, item_name, brand, quantity, counted_by, created_at
        `) as Row[];
        if (rows.length) return { success: true, entry: mapEntry(rows[0]) };

        const counted = (await sql`
            SELECT COUNT(*)::int AS today_entries,
                   COALESCE(SUM(quantity), 0)::int AS today_quantity,
                   MAX(count_day) AS today_day,
                   MAX(created_at) AS today_counted_at,
                   (array_agg(counted_by ORDER BY created_at DESC))[1] AS today_counted_by
            FROM stock_counts
            WHERE item_id = ${itemId}
              AND count_day = to_char(CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-DD')
        `) as Row[];
        const alreadyCounted = mapTodayCount(counted[0]);
        if (alreadyCounted) return { success: false, alreadyCounted, error: 'Bu ürün bugün sayılmıştır' };
        return { success: false, error: 'Ürün bulunamadı' };
    } catch (error) {
        console.error('Error saving stock count:', error);
        return { success: false, error: safeActionError(error) };
    }
}

/** Geçmiş Sayımlar: sayım yapılan günler, en yeni en üstte. */
export async function getStockCountDays(): Promise<{ success: boolean; days: StockCountDay[]; error?: string }> {
    try {
        await requireSession();
        await ensureStockCountsSchema();
        const rows = (await sql`
            SELECT count_day,
                   COUNT(*)::int AS entry_count,
                   COUNT(DISTINCT COALESCE(item_id, barcode, item_name))::int AS product_count,
                   COALESCE(SUM(quantity), 0)::int AS total_quantity,
                   MAX(created_at) AS last_at
            FROM stock_counts
            GROUP BY count_day
            ORDER BY count_day DESC
            LIMIT 1000
        `) as Row[];
        return {
            success: true,
            days: rows.map((row) => ({
                day: String(row.count_day),
                entryCount: Number(row.entry_count) || 0,
                productCount: Number(row.product_count) || 0,
                totalQuantity: Number(row.total_quantity) || 0,
                lastAt: toIso(row.last_at),
            })),
        };
    } catch (error) {
        console.error('Error listing stock count days:', error);
        return { success: false, days: [], error: safeActionError(error) };
    }
}

/**
 * Bir günün sayım kayıtları, en yeni en üstte. Gün verilmezse bugün (Türkiye saatiyle).
 * Sayım ekranı kullanır; stok bilgisi bilerek dönmez (bkz. getStockCountReport).
 */
export async function getStockCountsByDay(
    day?: string
): Promise<{ success: boolean; day: string; entries: StockCountEntry[]; error?: string }> {
    try {
        await requireSession();
        await ensureStockCountsSchema();
        let target = String(day ?? '').trim();
        if (target && !DAY_PATTERN.test(target)) return { success: false, day: '', entries: [], error: 'Geçersiz tarih' };
        if (!target) {
            const today = (await sql`
                SELECT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-DD') AS today
            `) as Row[];
            target = String(today[0]?.today || '');
        }
        const rows = (await sql`
            SELECT id, count_day, item_id, barcode, stock_code, item_name, brand, quantity, counted_by, created_at
            FROM stock_counts
            WHERE count_day = ${target}
            ORDER BY created_at DESC, id
            LIMIT 20000
        `) as Row[];
        return { success: true, day: target, entries: rows.map(mapEntry) };
    } catch (error) {
        console.error('Error listing stock counts:', error);
        return { success: false, day: '', entries: [], error: safeActionError(error) };
    }
}

/**
 * Geçmiş Sayımlar: bir günün kayıtları, sayım anındaki ve şu anki sistem stoğuyla birlikte.
 */
export async function getStockCountReport(
    day: string
): Promise<{ success: boolean; entries: StockCountReportEntry[]; error?: string }> {
    try {
        await requireSession();
        const target = String(day ?? '').trim();
        if (!DAY_PATTERN.test(target)) return { success: false, entries: [], error: 'Geçersiz tarih' };
        await ensureStockCountsSchema();
        const rows = (await sql`
            SELECT sc.id, sc.count_day, sc.item_id, sc.barcode, sc.stock_code, sc.item_name, sc.brand,
                   sc.quantity, sc.counted_by, sc.created_at, sc.stock_at_count,
                   CASE WHEN i.id IS NULL THEN NULL ELSE COALESCE(i.quantity, 0) END AS current_stock
            FROM stock_counts sc
            LEFT JOIN items i ON i.id = sc.item_id
            WHERE sc.count_day = ${target}
            ORDER BY sc.created_at DESC, sc.id
            LIMIT 20000
        `) as Row[];
        return {
            success: true,
            entries: rows.map((row) => ({
                ...mapEntry(row),
                stockAtCount: toIntOrNull(row.stock_at_count),
                currentStock: toIntOrNull(row.current_stock),
            })),
        };
    } catch (error) {
        console.error('Error loading stock count report:', error);
        return { success: false, entries: [], error: safeActionError(error) };
    }
}

/** Yanlış girilen tek bir sayım kaydını siler (yalnızca stock_counts). */
export async function removeStockCount(entryId: string): Promise<{ success: boolean; error?: string }> {
    try {
        await requireSession();
        const id = String(entryId ?? '').trim();
        if (!id) return { success: false, error: 'Kayıt seçilmedi' };
        await ensureStockCountsSchema();
        await sql`DELETE FROM stock_counts WHERE id = ${id}`;
        return { success: true };
    } catch (error) {
        console.error('Error removing stock count:', error);
        return { success: false, error: safeActionError(error) };
    }
}
