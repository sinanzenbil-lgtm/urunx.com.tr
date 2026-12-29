'use server';

/** Sayım kaydı stoğu değiştirmez. Stok düzeltmesi ayrı bir önizleme ve onay gerektirir. */
import { randomUUID } from 'node:crypto';
import { getSql, sql } from './db';
import { effectiveMenuRoutes } from './route-access';
import { requireSession } from './session';
import { STOCK_RECONCILIATION_SCHEMA } from './stock-reconciliation-schema';
import type {
    CountItem, CountSearchResult, RecentCount, StockCountDay, StockCountEntry, StockCountReportEntry,
    CountDifference, DifferenceFilters, DifferenceSummary, DailySyncPreview, StockSyncPreview, StockSyncRecord, UndoSyncPreview,
} from '@/types';

type Row = Record<string, unknown>;

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_QUANTITY = 999999;
const MAX_CODE_LENGTH = 120;
const MAX_SEARCH_RESULTS = 40;

/**
 * İsim aramasında Türkçe harfler ve büyük/küçük harf fark etmesin diye ("mavi" → "MAVİ",
 * "tisort" → "TİŞÖRT") hem aranan söz hem ürün metni aynı tabloyla sadeleştirilir.
 */
const FOLD_FROM = 'İIıĞğÜüŞşÖöÇçÂâÎîÛû';
const FOLD_TO = 'iiigguussooccaaiiuu';

function foldText(text: string): string {
    return [...text.normalize('NFC')]
        .map((char) => {
            const index = FOLD_FROM.indexOf(char);
            return index === -1 ? char : FOLD_TO[index];
        })
        .join('')
        .toLowerCase();
}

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
    await sql`ALTER TABLE stock_counts ADD COLUMN IF NOT EXISTS additions JSONB NOT NULL DEFAULT '[]'::jsonb`;
    await sql`CREATE INDEX IF NOT EXISTS stock_counts_day_idx ON stock_counts(count_day, created_at)`;
    await sql`CREATE INDEX IF NOT EXISTS stock_counts_item_day_idx ON stock_counts(item_id, count_day)`;
    const db = getSql();
    await db.transaction(STOCK_RECONCILIATION_SCHEMA.map((statement) => db.query(statement)));
}

/**
 * Tabloyu ve eksik sütunları sunucu örneği başına bir kez oluşturur.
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
        additions: Array.isArray(row.additions) ? row.additions : [],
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

/** Barkod, isim araması ve kayıt aynı takvim aralığı ve sıralamayı kullanır. */
function latestCount() {
    const db = getSql();
    return db`
        SELECT sc.id AS recent_id, sc.count_day AS recent_day, sc.quantity AS recent_quantity,
               sc.counted_by AS recent_by, sc.created_at AS recent_at, sc.xmin::text AS recent_revision,
               sc.additions->-1 AS last_addition
        FROM stock_counts sc
        WHERE sc.item_id = i.id
          AND COALESCE(sc.additions->-1->>'day', sc.count_day) BETWEEN
              to_char((statement_timestamp() AT TIME ZONE 'Europe/Istanbul')::date - INTERVAL '1 month', 'YYYY-MM-DD')
              AND to_char(statement_timestamp() AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-DD')
        ORDER BY sc.created_at DESC, sc.id DESC
        LIMIT 1
    `;
}

function mapRecentCount(row: Row | undefined): RecentCount | null {
    if (!row?.recent_id) return null;
    return {
        id: String(row.recent_id),
        revision: String(row.recent_revision),
        lastAddition: (row.last_addition ?? null) as RecentCount['lastAddition'],
        day: String(row.recent_day),
        quantity: Number(row.recent_quantity),
        countedBy: String(row.recent_by || ''),
        countedAt: toIso(row.recent_at),
    };
}

function mapCountItem(row: Row): CountItem {
    return {
        id: String(row.id),
        name: String(row.name || ''),
        barcode: String(row.barcode || '').trim(),
        stockCode: String(row.stock_code || '').trim(),
        brand: String(row.brand || ''),
        description: String(row.description || '').trim(),
        image: String(row.image || ''),
        recentCount: mapRecentCount(row),
    };
}

function mapReportEntry(row: Row): StockCountReportEntry {
    return {
        ...mapEntry(row),
        revision: String(row.revision),
        matchedQuantity: toIntOrNull(row.matched_quantity),
        stockAtCount: toIntOrNull(row.stock_at_count),
        currentStock: toIntOrNull(row.current_stock),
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

function matchesCountItem(query: string) {
    const db = getSql();
    const words = foldText(query).split(/\s+/).filter(Boolean);
    return db`
        NOT EXISTS (
            SELECT 1 FROM unnest(${words}::text[]) AS w(word)
            WHERE strpos(lower(translate(
                concat_ws(' ', p.name, p.description, p.brand, p.stock_code, p.barcode),
                ${FOLD_FROM}::text, ${FOLD_TO}::text
            )), w.word) = 0
        )
    `;
}

/** Kamera yalnız tam kodları arar. Elle aramada tam eşleşmeler önce gelir.
 * Stok ve fiyatlar arama sonuçlarına dahil edilmez. */
async function queryCountItems(raw: string, exactOnly: boolean, offset: number): Promise<CountSearchResult> {
    const empty = { items: [], exactCount: 0, hasMore: false };
    try {
        await requireSession();
        const code = String(raw ?? '').trim();
        if (!code || code.length > MAX_CODE_LENGTH) return { success: true, ...empty };
        await ensureStockCountsSchema();
        const db = getSql();
        const partial = exactOnly ? db`FALSE` : matchesCountItem(code);
        const rows = await db`
            SELECT i.id, i.name, i.description, i.barcode, i.stock_code, i.brand, i.exact_match,
                   CASE WHEN length(i.image) <= 60000 THEN i.image ELSE '' END AS image, tc.*
            FROM (
                SELECT p.id, p.name, p.description, p.barcode, p.stock_code, p.brand, p.image, m.exact_match
                FROM items p
                CROSS JOIN LATERAL (
                    SELECT (btrim(p.barcode) = ANY(${barcodeCandidates(code)}::text[])
                         OR lower(btrim(p.stock_code)) = lower(${code})) IS TRUE AS exact_match
                ) m
                WHERE m.exact_match OR (${partial})
                ORDER BY m.exact_match DESC, p.name, p.id
                LIMIT ${MAX_SEARCH_RESULTS + 1} OFFSET ${pageOffset(offset)}
            ) i
            LEFT JOIN LATERAL (${latestCount()}) tc ON TRUE
            ORDER BY i.exact_match DESC, i.name, i.id
        `;
        const page = rows.slice(0, MAX_SEARCH_RESULTS);
        return {
            success: true,
            items: page.map(mapCountItem),
            exactCount: page.filter((row) => row.exact_match).length,
            hasMore: rows.length > MAX_SEARCH_RESULTS,
        };
    } catch (error) {
        return { success: false, ...empty, error: safeActionError(error) };
    }
}

export async function findCountItems(rawCode: string, offset = 0) {
    return queryCountItems(rawCode, true, offset);
}

export async function searchCountItems(rawQuery: string, offset = 0) {
    return queryCountItems(rawQuery, false, offset);
}

/**
 * Ürün kilidi alındıktan sonra yeni bir sorguyla son kaydı tekrar oku. Böylece iki
 * cihaz aynı eski onayla ekleme yapamaz. İlk sayımın zamanı ve stok fotoğrafı sabit
 * kalır. Yeni sayımlar aynı gün bile ayrı kimlik alır.
 */
export async function saveStockCount(input: {
    itemId: string;
    quantity: number;
    mode?: 'new' | 'add';
    previous?: RecentCount;
}): Promise<{ success: boolean; entry?: StockCountEntry; alreadyCounted?: RecentCount; error?: string }> {
    try {
        const session = await requireSession();
        const itemId = String(input?.itemId ?? '').trim();
        const { quantity, mode, previous } = input;
        if (!itemId) return { success: false, error: 'Ürün seçilmedi' };
        if (!Number.isInteger(quantity) || quantity < 0 || quantity > MAX_QUANTITY || (mode === 'add' && !quantity)) {
            return { success: false, error: 'Geçersiz adet' };
        }
        if (mode !== undefined && ((mode !== 'new' && mode !== 'add') || !previous?.id || !previous.revision)) {
            return { success: false, error: 'Önceki sayımı doğrulayın.' };
        }
        await ensureStockCountsSchema();
        const db = getSql();
        const target = db`
            SELECT i.id, i.barcode, i.stock_code, i.name, i.brand, i.quantity, rc.recent_id, rc.recent_revision
            FROM items i
            LEFT JOIN LATERAL (${latestCount()} FOR UPDATE) rc ON TRUE
            WHERE i.id = ${itemId}
              AND (CASE WHEN ${mode === undefined}::boolean THEN rc.recent_id IS NULL
                        ELSE rc.recent_id = ${previous?.id ?? null}
                         AND rc.recent_revision = ${previous?.revision ?? null}
                         AND rc.recent_quantity = ${previous?.quantity ?? null}
                         AND rc.recent_day = ${previous?.day ?? null}
                   END)
        `;
        const write = mode === 'add' ? db`
            WITH chosen AS (${target}), stamp AS (SELECT clock_timestamp() AS at)
            UPDATE stock_counts sc
            SET quantity = sc.quantity + ${quantity},
                additions = sc.additions || jsonb_build_array(jsonb_build_object(
                    'day', to_char(stamp.at AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-DD'),
                    'at', stamp.at, 'by', ${session.username}::text,
                    'before', sc.quantity, 'quantity', ${quantity}::int
                ))
            FROM chosen c CROSS JOIN stamp
            WHERE sc.id = c.recent_id AND sc.xmin::text = c.recent_revision
              AND sc.quantity BETWEEN 0 AND ${MAX_QUANTITY - quantity}
            RETURNING sc.*
        ` : db`
            WITH chosen AS (${target}), stamp AS (SELECT clock_timestamp() AS at)
            INSERT INTO stock_counts (id, count_day, item_id, barcode, stock_code, item_name, brand,
                                      quantity, counted_by, created_at, stock_at_count)
            SELECT ${randomUUID()}, to_char(stamp.at AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-DD'),
                   i.id, btrim(i.barcode), btrim(i.stock_code), i.name, i.brand,
                   ${quantity}, ${session.username}, stamp.at, i.quantity
            FROM chosen i CROSS JOIN stamp
            RETURNING *
        `;
        const [, rows] = await db.transaction([
            db`SELECT id FROM items WHERE id = ${itemId} FOR UPDATE`,
            write,
        ]);
        if (rows.length) return { success: true, entry: mapEntry(rows[0]) };

        const [item] = await db`
            SELECT rc.* FROM items i LEFT JOIN LATERAL (${latestCount()}) rc ON TRUE WHERE i.id = ${itemId}
        `;
        if (!item) return { success: false, error: 'Ürün bulunamadı' };
        const recent = mapRecentCount(item);
        if (recent && mode === 'add' && recent.revision === previous?.revision && recent.quantity + quantity > MAX_QUANTITY) {
            return { success: false, error: 'Toplam adet 999.999 sınırını aşıyor.' };
        }
        return {
            success: false, alreadyCounted: recent ?? undefined,
            error: 'Sayım değişti. Ürünü yeniden kontrol edin.',
        };
    } catch (error) {
        console.error('Error saving stock count:', error);
        return { success: false, error: safeActionError(error) };
    }
}

/** Aynı gün kaç kez eklenirse eklensin, birleşik kayıt o günün listesine bir kez girer. */
function countDates() {
    const db = getSql();
    return db`
        CROSS JOIN LATERAL (
            SELECT day, MAX(at) AS last_at FROM (
                SELECT sc.count_day AS day, sc.created_at AS at
                UNION ALL
                SELECT part->>'day', (part->>'at')::timestamptz FROM jsonb_array_elements(sc.additions) part
            ) activity
            GROUP BY day
        ) dates
    `;
}

/** Geçmiş Sayımlar: sayım yapılan günler, en yeni en üstte. */
export async function getStockCountDays(): Promise<{ success: boolean; days: StockCountDay[]; error?: string }> {
    try {
        await requireSession();
        await ensureStockCountsSchema();
        const rows = (await sql`
            SELECT activity_day AS count_day,
                   COUNT(*) FILTER (WHERE state = 'ready')::int AS pending_count,
                   COUNT(*) FILTER (WHERE state = 'blocked')::int AS skipped_count,
                   COUNT(*)::int AS entry_count,
                   COUNT(*) FILTER (WHERE jsonb_array_length(additions) > 0)::int AS merged_count,
                   COUNT(DISTINCT COALESCE(item_id, barcode, item_name))::int AS product_count,
                   COALESCE(SUM(quantity), 0) AS total_quantity,
                   MAX(last_at) AS last_at
            FROM (${syncFacts({})}) plan
            GROUP BY activity_day
            ORDER BY activity_day DESC
            LIMIT 1000
        `) as Row[];
        return {
            success: true,
            days: rows.map((row) => ({
                day: String(row.count_day),
                pendingCount: Number(row.pending_count) || 0,
                skippedCount: Number(row.skipped_count) || 0,
                entryCount: Number(row.entry_count) || 0,
                mergedCount: Number(row.merged_count) || 0,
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
            SELECT id, count_day, item_id, barcode, stock_code, item_name, brand, quantity, counted_by, created_at, additions
            FROM stock_counts sc ${countDates()}
            WHERE dates.day = ${target}
            ORDER BY dates.last_at DESC, id
            LIMIT 20000
        `) as Row[];
        return { success: true, day: target, entries: rows.map(mapEntry) };
    } catch (error) {
        console.error('Error listing stock counts:', error);
        return { success: false, day: '', entries: [], error: safeActionError(error) };
    }
}

const PAGE_SIZE = 60;
const STALE_COUNT = 'Sayım değişmiş veya silinmiş. Listeyi yenileyip tekrar kontrol edin.';

function reportFields() {
    const db = getSql();
    return db`
        sc.*, sc.xmin::text AS revision,
        (SELECT quantity FROM items WHERE id = sc.item_id) AS current_stock,
        (SELECT r.details->>'quantity' FROM stock_reconciliations r
         WHERE r.count_id = sc.id AND r.details->'undo' IS NULL ORDER BY r.synced_at DESC, r.id DESC LIMIT 1) AS matched_quantity
    `;
}

/** Aynı ürünün aynı günkü bağımsız sayımları da ayrı satırlardır. */
export async function getStockCountReport(
    day: string
): Promise<{ success: boolean; entries: StockCountReportEntry[]; error?: string }> {
    try {
        await requireSession();
        const target = String(day ?? '').trim();
        if (!DAY_PATTERN.test(target)) return { success: false, entries: [], error: 'Geçersiz tarih' };
        await ensureStockCountsSchema();
        const rows = await getSql()`
            SELECT ${reportFields()} FROM stock_counts sc ${countDates()}
            WHERE dates.day = ${target}
            ORDER BY dates.last_at DESC, sc.id
        `;
        return { success: true, entries: rows.map(mapReportEntry) };
    } catch (error) {
        return { success: false, entries: [], error: safeActionError(error) };
    }
}

type CountPage<T> = { success: boolean; entries: T[]; hasMore: boolean; error?: string };

function pageOffset(offset: number) {
    return Number.isSafeInteger(offset) && offset > 0 ? offset : 0;
}

function searchTerm(query: string) {
    return foldText(String(query ?? '').trim().slice(0, MAX_CODE_LENGTH));
}

/** Aynı kodu taşıyan ürünler ayrı sayılır. Tarihten ve sayılan adetten bağımsız olarak tüm geçmişi kontrol et. */
export async function getUncountedItems(query = '', offset = 0): Promise<CountPage<CountItem> & { total: number }> {
    try {
        await requireSession();
        await ensureStockCountsSchema();
        const db = getSql();
        const term = String(query ?? '').trim().slice(0, MAX_CODE_LENGTH);
        const start = pageOffset(offset);
        const rows = await db`
            SELECT p.id, p.name, p.description, p.brand, p.stock_code, p.barcode,
                   CASE WHEN length(p.image) <= 60000 THEN p.image ELSE '' END AS image,
                   COUNT(*) OVER ()::int AS total
            FROM items p
            WHERE NOT EXISTS (SELECT 1 FROM stock_counts sc WHERE sc.item_id = p.id)
              AND ${term ? matchesCountItem(term) : db`TRUE`}
            ORDER BY lower(translate(p.name, ${FOLD_FROM}, ${FOLD_TO})), p.id
            LIMIT ${MAX_SEARCH_RESULTS} OFFSET ${start}
        `;
        const total = Number(rows[0]?.total ?? 0);
        return { success: true, entries: rows.map(mapCountItem), total, hasMore: start + rows.length < total };
    } catch (error) {
        return { success: false, entries: [], total: 0, hasMore: false, error: safeActionError(error) };
    }
}

export async function getProductCounts(query = '', offset = 0): Promise<CountPage<StockCountReportEntry>> {
    try {
        await requireSession();
        await ensureStockCountsSchema();
        const rows = await getSql()`
            SELECT ${reportFields()} FROM stock_counts sc
            WHERE strpos(lower(translate(concat_ws(' ', sc.item_name, sc.brand, sc.stock_code, sc.barcode),
                         ${FOLD_FROM}, ${FOLD_TO})), ${searchTerm(query)}) > 0
            ORDER BY lower(translate(sc.item_name, ${FOLD_FROM}, ${FOLD_TO})), sc.item_id, sc.created_at DESC, sc.id
            LIMIT ${PAGE_SIZE + 1} OFFSET ${pageOffset(offset)}
        `;
        return { success: true, entries: rows.slice(0, PAGE_SIZE).map(mapReportEntry), hasMore: rows.length > PAGE_SIZE };
    } catch (error) {
        return { success: false, entries: [], hasMore: false, error: safeActionError(error) };
    }
}

/** Yalnızca kullanıcının gördüğü sürümü değiştir. Diğer sayımlara ve stoğa dokunma. */
export async function updateStockCount(input: {
    entryId: string;
    quantity: number;
    revision: string;
}): Promise<{ success: boolean; entry?: StockCountReportEntry; error?: string }> {
    try {
        await requireSession();
        const { entryId, quantity, revision } = input;
        if (!Number.isInteger(quantity) || quantity < 0 || quantity > MAX_QUANTITY) {
            return { success: false, error: 'Geçersiz adet' };
        }
        await ensureStockCountsSchema();
        const [row] = await getSql()`
            UPDATE stock_counts sc SET quantity = ${quantity}
            WHERE sc.id = ${entryId} AND sc.xmin::text = ${revision}
            RETURNING ${reportFields()}
        `;
        return row ? { success: true, entry: mapReportEntry(row) } : { success: false, error: STALE_COUNT };
    } catch (error) {
        return { success: false, error: safeActionError(error) };
    }
}

export async function removeStockCount(entryId: string, revision: string): Promise<{ success: boolean; error?: string }> {
    try {
        await requireSession();
        await ensureStockCountsSchema();
        const rows = await getSql()`
            DELETE FROM stock_counts WHERE id = ${entryId} AND xmin::text = ${revision} RETURNING id
        `;
        return rows.length ? { success: true } : { success: false, error: STALE_COUNT };
    } catch (error) {
        return { success: false, error: safeActionError(error) };
    }
}

/**
 * Eşitleme hedefi = fiziksel sayım + o andan sonraki gerçek girişler − çıkışlar.
 * Hareketin düzenlenebilir belge tarihi yerine sisteme işlendiği anı kullan.
 * Önceki eşitlemeler yalnızca mevcut stoğu doğrulamak içindir. Hedefe yeniden
 * eklenmezler. Açıklanamayan bir fark (ör. elle stok değişikliği) varsa dur.
 */
function syncFacts(scope: string | { day?: string }) {
    const db = getSql();
    // Tekil eşitleme yalnız seçilen kaydı inceler. Toplu işlemde aynı ürüne bir kez dokunulur.
    const single = typeof scope === 'string';
    const filter = single ? db`sc.id = ${scope} AND sc.created_at IS NOT NULL
        AND sc.stock_at_count IS NOT NULL AND i.quantity IS NOT NULL`
        : scope.day ? db`dates.day = ${scope.day}` : db`TRUE`;
    return db`
        WITH facts AS (
            SELECT sc.*, sc.xmin::text || ':' || i.xmin::text AS revision,
                   i.quantity AS current_stock, m.*, r.*,
                   dates.day AS activity_day, dates.last_at,
                   ROW_NUMBER() OVER (PARTITION BY dates.day, sc.item_id ORDER BY sc.created_at DESC, sc.id DESC) AS priority,
                   sc.quantity + m.incoming - m.outgoing AS target_stock
            FROM stock_counts sc
            ${single ? db`CROSS JOIN LATERAL (SELECT sc.count_day AS day, sc.created_at AS last_at) dates` : countDates()}
            LEFT JOIN items i ON i.id = sc.item_id
            CROSS JOIN LATERAL (
                SELECT COUNT(*) AS movements,
                       COALESCE(SUM(t.quantity) FILTER (WHERE t.type = 'IN'), 0) AS incoming,
                       COALESCE(SUM(t.quantity) FILTER (WHERE t.type = 'OUT'), 0) AS outgoing,
                       BOOL_OR(t.type NOT IN ('IN', 'OUT') OR t.quantity < 0) AS invalid_movement
                FROM transactions t
                WHERE t.item_id = sc.item_id AND COALESCE(t.created_at, t.date) > sc.created_at
            ) m
            CROSS JOIN LATERAL (
                -- Sayım eşitleme ile geri alma arasındaysa yalnız ters hareket sayımdan sonradır.
                SELECT COALESCE(SUM(CASE
                           WHEN h.synced_at >= sc.created_at AND h.details->'undo' IS NULL
                               THEN (h.details->>'after')::bigint - (h.details->>'before')::bigint
                           WHEN h.synced_at < sc.created_at AND (h.details->'undo'->>'at')::timestamptz >= sc.created_at
                               THEN (h.details->>'before')::bigint - (h.details->>'after')::bigint
                       END), 0) AS adjustments,
                       BOOL_OR(h.count_id = sc.id AND h.details->'undo' IS NULL) AS already_synced,
                       BOOL_OR(h.details->'undo' IS NULL AND h.count_id <> sc.id
                               AND (h.details->>'countedAt')::timestamptz > sc.created_at) AS newer_synced
                FROM stock_reconciliations h
                WHERE h.item_id = sc.item_id
            ) r
            WHERE ${filter}
        ), checked AS (
            SELECT facts.*, CASE
                     WHEN newer_synced THEN 'Daha yeni bir sayım eşitlenmiş. Bu eski sayımla stok değiştirilemez.'
                     WHEN already_synced THEN 'Bu sayım daha önce eşitlendi. Yeniden eşitlemek için önce Eşitlemeler bölümünden işlemi geri alın.'
                     WHEN current_stock IS NULL THEN 'Ürün veya güncel stok bulunamadı.'
                     WHEN created_at IS NULL OR stock_at_count IS NULL THEN 'Sayım anındaki stok bilgisi eksik.'
                     WHEN priority > 1 THEN 'Bu ürünün aynı gün içinde daha yeni bir sayımı var.'
                     WHEN invalid_movement OR quantity NOT BETWEEN 0 AND ${MAX_QUANTITY}
                         THEN 'Sayım adedi veya stok hareketi geçersiz.'
                     WHEN current_stock <> stock_at_count + incoming - outgoing + adjustments
                         THEN 'Güncel stok ile kayıtlı hareketler uyuşmuyor. Stoğu değiştirmeden önce hareketleri kontrol edin.'
                     WHEN target_stock < 0 THEN 'Eşitleme stoğu eksiye düşüreceği için uygulanamaz.'
                     WHEN target_stock > 2147483647 THEN 'Hesaplanan stok kayıt sınırını aşıyor.'
                   END AS reason
            FROM facts
        )
        SELECT id, item_id, target_stock, activity_day, last_at, additions, barcode, item_name, quantity,
               CASE WHEN already_synced THEN 'synced'
                    WHEN reason IS NOT NULL THEN 'blocked'
                    WHEN target_stock = current_stock THEN 'aligned'
                    ELSE 'ready' END AS state,
               jsonb_build_object(
                   'entryId', id, 'itemId', item_id, 'name', item_name,
                   'barcode', COALESCE(barcode, ''), 'stockCode', COALESCE(stock_code, ''),
                   'day', count_day, 'countedAt', created_at, 'quantity', quantity,
                   'stockAtCount', stock_at_count, 'movementCount', movements,
                   'incoming', incoming, 'outgoing', outgoing, 'before', current_stock,
                   'after', target_stock, 'revision', revision,
                   'blockedReason', COALESCE(reason, CASE WHEN target_stock = current_stock
                       THEN 'Stok zaten bu sayım ve sonraki hareketlerle uyumlu.' END)
               ) AS preview
        FROM checked
    `;
}

export async function previewStockSync(
    entryId: string
): Promise<{ success: boolean; preview?: StockSyncPreview; error?: string }> {
    try {
        await requireSession();
        await ensureStockCountsSchema();
        const [row] = await syncFacts(entryId);
        if (!row) return { success: false, error: 'Ürün, sayım veya sayım anındaki stok bilgisi bulunamadı.' };
        return { success: true, preview: row.preview };
    } catch (error) {
        console.error('Error previewing stock reconciliation:', error);
        return { success: false, error: 'Stok hareketleri kontrol edilemedi.' };
    }
}

function mapSyncRecord(row: Row): StockSyncRecord {
    // Maliyet yalnızca rapor yetkisi olanlara, farklar sorgusundan döner.
    const details = { ...(row.details as StockSyncPreview & { unitCost?: number }) };
    delete details.unitCost;
    return {
        ...details,
        id: String(row.id),
        syncedAt: toIso(row.synced_at),
        syncedBy: String(row.synced_by),
    };
}

/** Satırları sayım kaydıyla aynı sırada kilitle. Onaydan sonra veriler değiştiyse
 * hiçbir şey yazma. Stok ve geçmiş kaydı tek işlemde başarılı olur veya geri alınır. */
export async function applyStockSync(
    preview: StockSyncPreview
): Promise<{ success: boolean; record?: StockSyncRecord; error?: string }> {
    try {
        const session = await requireSession();
        if (!preview?.entryId || !preview.itemId || preview.blockedReason) {
            return { success: false, error: 'Geçerli bir stok önizlemesi gerekli.' };
        }
        await ensureStockCountsSchema();
        const db = getSql();
        const [, , rows] = await db.transaction([
            db`SELECT id FROM items WHERE id = ${preview.itemId} FOR UPDATE`,
            db`SELECT id FROM stock_counts WHERE id = ${preview.entryId} AND item_id = ${preview.itemId} FOR UPDATE`,
            db`
                WITH verified AS (${syncFacts(preview.entryId)}),
                changed AS (
                    UPDATE items i SET quantity = v.target_stock, updated_at = clock_timestamp()
                    FROM verified v
                    WHERE i.id = v.item_id AND v.preview->>'blockedReason' IS NULL
                      AND v.preview = ${JSON.stringify(preview)}::jsonb
                    RETURNING v.id, v.item_id, v.preview || jsonb_build_object('unitCost', i.buy_price) AS preview
                )
                INSERT INTO stock_reconciliations (id, count_id, item_id, synced_by, details)
                SELECT ${randomUUID()}, id, item_id, ${session.username}, preview FROM changed
                RETURNING *
            `,
        ]);
        if (!rows.length) return { success: false, error: 'Stok veya sayım değişti. Yeni değerleri kontrol edip tekrar onaylayın.' };
        return { success: true, record: mapSyncRecord(rows[0]) };
    } catch (error) {
        console.error('Error reconciling stock:', error);
        return { success: false, error: 'İşlem doğrulanamadı. Tekrar denemeden önce eşitleme geçmişini kontrol edin.' };
    }
}

export async function previewDailySync(day: string): Promise<{ success: boolean; plan?: DailySyncPreview; error?: string }> {
    try {
        await requireSession();
        if (!DAY_PATTERN.test(day)) return { success: false, error: 'Geçersiz tarih.' };
        await ensureStockCountsSchema();
        const rows = await getSql()`
            SELECT state, preview FROM (${syncFacts({ day })}) plan
            ORDER BY lower(translate(item_name, ${FOLD_FROM}, ${FOLD_TO})), id
        `;
        const plan: DailySyncPreview = { day, ready: [], skipped: [], synced: 0, aligned: 0 };
        for (const { state, preview } of rows) {
            if (state === 'ready') plan.ready.push(preview);
            else if (state === 'synced') plan.synced++;
            else if (state === 'aligned') plan.aligned++;
            else plan.skipped.push({
                entryId: preview.entryId, name: preview.name, code: preview.stockCode || preview.barcode,
                reason: preview.blockedReason,
            });
        }
        return { success: true, plan };
    } catch (error) {
        console.error('Error previewing daily reconciliation:', error);
        return { success: false, error: 'Günün stokları kontrol edilemedi. İşlem yapılmadı.' };
    }
}

/** Onaydan sonra stokları ve sayımları aynı sırayla kilitle. Tüm seçili önizlemeler
 * sunucuda yeniden hesaplanan değerlerle uyuşmadan hiçbir stoğu güncelleme. */
export async function applyDailySync(day: string, selected: StockSyncPreview[], mode: 'all' | 'selected'):
    Promise<{ success: boolean; applied?: number; error?: string }> {
    try {
        const session = await requireSession();
        if (!DAY_PATTERN.test(day) || !['all', 'selected'].includes(mode) || !Array.isArray(selected)
            || !selected.length || selected.some((p) => !p?.entryId || !p.itemId || p.blockedReason)) {
            return { success: false, error: 'Eşitlenecek kayıtları kontrol edin.' };
        }
        const itemIds = selected.map((p) => p.itemId);
        const countIds = selected.map((p) => p.entryId);
        if (new Set(itemIds).size !== selected.length || new Set(countIds).size !== selected.length) {
            return { success: false, error: 'Aynı ürün birden fazla kez eşitlenemez.' };
        }
        await ensureStockCountsSchema();
        const db = getSql();
        const [, , rows] = await db.transaction([
            db`SELECT id FROM items WHERE id = ANY(${itemIds}::text[]) ORDER BY id FOR UPDATE`,
            db`SELECT id FROM stock_counts WHERE id = ANY(${countIds}::text[]) ORDER BY id FOR UPDATE`,
            db`
                WITH ready AS MATERIALIZED (
                    SELECT id, item_id, target_stock, preview FROM (${syncFacts({ day })}) plan
                    WHERE state = 'ready'
                ), verified AS MATERIALIZED (
                    SELECT r.* FROM ready r
                    JOIN jsonb_array_elements(${JSON.stringify(selected)}::jsonb) input(data)
                      ON r.id = input.data->>'entryId' AND r.preview = input.data
                ), changed AS (
                    UPDATE items i SET quantity = v.target_stock, updated_at = clock_timestamp()
                    FROM verified v
                    WHERE i.id = v.item_id
                      AND (SELECT count(*) FROM verified) = ${selected.length}
                      AND (${mode !== 'all'}::boolean OR (SELECT count(*) FROM ready) = ${selected.length})
                    RETURNING v.id, v.item_id, v.preview || jsonb_build_object('unitCost', i.buy_price) AS preview
                ), recorded AS (
                    INSERT INTO stock_reconciliations (id, count_id, item_id, synced_by, details)
                    SELECT gen_random_uuid()::text, id, item_id, ${session.username}, preview FROM changed
                    RETURNING id
                )
                SELECT count(*)::int AS applied FROM recorded
            `,
        ]);
        if (!rows[0]?.applied) {
            return { success: false, error: 'Stok veya sayım değişti. Hiçbir işlem yapılmadı. Önizlemeyi yenileyin.' };
        }
        return { success: true, applied: Number(rows[0].applied) };
    } catch (error) {
        console.error('Error applying daily reconciliation:', error);
        return { success: false, error: 'Sonuç doğrulanamadı. Yeniden denemeden önce eşitleme geçmişini kontrol edin.' };
    }
}

export async function getStockSyncHistory(query = '', offset = 0): Promise<CountPage<StockSyncRecord>> {
    try {
        await requireSession();
        await ensureStockCountsSchema();
        const rows = await getSql()`
            SELECT * FROM stock_reconciliations
            WHERE details->'undo' IS NULL
              AND strpos(lower(translate(concat_ws(' ', details->>'name', details->>'stockCode',
                         details->>'barcode', synced_by), ${FOLD_FROM}, ${FOLD_TO})), ${searchTerm(query)}) > 0
            ORDER BY synced_at DESC, id DESC
            LIMIT ${PAGE_SIZE + 1} OFFSET ${pageOffset(offset)}
        `;
        return { success: true, entries: rows.slice(0, PAGE_SIZE).map(mapSyncRecord), hasMore: rows.length > PAGE_SIZE };
    } catch (error) {
        return { success: false, entries: [], hasMore: false, error: safeActionError(error) };
    }
}

/** Her etkin eşitleme tek satırdır. Sonraki sayımlar ve stok hareketleri raporu değiştirmez. */
export async function getCountDifferences(query = '', offset = 0, filters: DifferenceFilters = {}):
    Promise<CountPage<CountDifference> & { summary?: DifferenceSummary }> {
    try {
        const session = await requireSession();
        const db = getSql();
        const [member] = await db`SELECT menu_routes FROM members WHERE id = ${session.userId}`;
        if (!member || !Array.isArray(member.menu_routes)) throw new Error('unauthorized');
        const routes = effectiveMenuRoutes({ companyName: '', menuRoutes: member.menu_routes });
        if (!routes.includes('sayim')) throw new Error('unauthorized');
        const showCost = routes.includes('raporlar');
        const { from = '', to = '', basis, direction, order } = filters;
        if ((from && !DAY_PATTERN.test(from)) || (to && !DAY_PATTERN.test(to)) || (from && to && from > to)) {
            throw new Error('Geçersiz tarih aralığı.');
        }
        await ensureStockCountsSchema();
        const [row] = await db`
            WITH history AS (
                SELECT r.id, r.item_id, r.synced_at, r.synced_by, r.details - 'unitCost' AS details,
                       (r.details->>'before')::bigint AS old_qty, (r.details->>'after')::bigint AS new_qty,
                       CASE WHEN ${basis === 'count'}::boolean THEN r.details->>'day'
                            ELSE to_char(r.synced_at AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-DD') END AS report_day,
                       CASE WHEN ${showCost}::boolean THEN
                           CASE WHEN r.details ? 'unitCost' THEN (r.details->>'unitCost')::numeric ELSE i.buy_price END
                       END AS price,
                       NOT (r.details ? 'unitCost') AS legacy
                FROM stock_reconciliations r LEFT JOIN items i ON i.id = r.item_id
                WHERE r.details->'undo' IS NULL
                  AND strpos(lower(translate(concat_ws(' ', r.details->>'name', r.details->>'stockCode',
                        r.details->>'barcode', r.synced_by), ${FOLD_FROM}, ${FOLD_TO})), ${searchTerm(query)}) > 0
            ), filtered AS (
                SELECT *, new_qty - old_qty AS delta,
                       CASE WHEN price > 0 THEN round((new_qty - old_qty) * price, 2) END AS amount
                FROM history
                WHERE report_day BETWEEN ${from || '0000-01-01'} AND ${to || '9999-12-31'}
                  AND ${direction === 'plus' ? db`new_qty > old_qty` : direction === 'minus' ? db`new_qty < old_qty` : db`TRUE`}
            ), page AS (
                SELECT *, row_number() OVER (ORDER BY
                    CASE WHEN ${order === 'largest'}::boolean THEN abs(delta) END DESC, synced_at DESC, id DESC
                ) AS pos FROM filtered ORDER BY pos LIMIT ${PAGE_SIZE} OFFSET ${pageOffset(offset)}
            )
            SELECT jsonb_build_object(
                'count', count(*), 'products', count(DISTINCT item_id),
                'plusCount', count(*) FILTER (WHERE delta > 0), 'minusCount', count(*) FILTER (WHERE delta < 0),
                'plus', coalesce(sum(delta) FILTER (WHERE delta > 0),0),
                'minus', coalesce(sum(delta) FILTER (WHERE delta < 0),0),
                'net', coalesce(sum(delta),0),
                'cost', CASE WHEN ${showCost}::boolean THEN jsonb_build_object(
                    'plus', sum(amount) FILTER (WHERE delta > 0), 'minus', sum(amount) FILTER (WHERE delta < 0),
                    'net', sum(amount), 'missing', count(*) FILTER (WHERE amount IS NULL),
                    'estimated', count(*) FILTER (WHERE legacy AND amount IS NOT NULL)
                ) END
            ) AS summary,
            (SELECT jsonb_agg(details || jsonb_build_object(
                'id', id, 'syncedAt', synced_at, 'syncedBy', synced_by,
                'unitCost', CASE WHEN amount IS NOT NULL THEN price END, 'amount', amount,
                'estimated', legacy AND amount IS NOT NULL
            ) ORDER BY pos) FROM page) AS entries
            FROM filtered
        `;
        const entries = row.entries ?? [];
        return { success: true, entries, summary: row.summary, hasMore: pageOffset(offset) + entries.length < row.summary.count };
    } catch (error) {
        return { success: false, entries: [], hasMore: false, error: safeActionError(error) };
    }
}

/** Yalnızca ürünün son etkin eşitlemesi geri alınabilir. Sonraki giriş ve çıkışlar korunur. */
function undoFacts(id: string) {
    const db = getSql();
    return db`
        WITH facts AS (
            SELECT r.id, r.item_id, r.xmin::text || ':' || i.xmin::text AS revision,
                   (r.details->>'before')::bigint AS old_stock, (r.details->>'after')::bigint AS synced_stock,
                   i.quantity AS current_stock, m.*,
                   EXISTS (
                       SELECT 1 FROM stock_reconciliations newer
                       WHERE newer.item_id = r.item_id AND newer.details->'undo' IS NULL
                         AND (newer.synced_at, newer.id) > (r.synced_at, r.id)
                   ) AS has_newer
            FROM stock_reconciliations r
            JOIN items i ON i.id = r.item_id
            CROSS JOIN LATERAL (
                SELECT COALESCE(SUM(t.quantity) FILTER (WHERE t.type = 'IN'), 0) AS incoming,
                       COALESCE(SUM(t.quantity) FILTER (WHERE t.type = 'OUT'), 0) AS outgoing,
                       BOOL_OR(t.type NOT IN ('IN','OUT') OR t.quantity < 0) AS invalid_movement
                FROM transactions t
                WHERE t.item_id = r.item_id AND COALESCE(t.created_at, t.date) > r.synced_at
            ) m
            WHERE r.id = ${id} AND r.details->'undo' IS NULL AND i.quantity IS NOT NULL
              AND r.details->>'before' IS NOT NULL AND r.details->>'after' IS NOT NULL
        )
        SELECT id, item_id, old_stock + incoming - outgoing AS restored,
               jsonb_build_object(
                   'id', id, 'itemId', item_id, 'revision', revision, 'current', current_stock,
                   'before', old_stock, 'after', synced_stock, 'incoming', incoming, 'outgoing', outgoing,
                   'restored', old_stock + incoming - outgoing,
                   'blockedReason', CASE
                     WHEN has_newer THEN 'Bu üründe daha yeni bir eşitleme var. Önce en son eşitlemeyi geri alın.'
                     WHEN invalid_movement OR current_stock <> synced_stock + incoming - outgoing
                         THEN 'Güncel stok kayıtlı hareketlerle uyuşmuyor. Önce ürünün stok hareketlerini kontrol edin.'
                     WHEN old_stock + incoming - outgoing < 0 THEN 'Geri alma stoğu eksiye düşüreceği için işlem silinemez.'
                     WHEN old_stock + incoming - outgoing > 2147483647 THEN 'Hesaplanan stok kayıt sınırını aşıyor.'
                   END
               ) AS preview
        FROM facts
    `;
}

export async function previewUndoStockSync(id: string): Promise<{ success: boolean; preview?: UndoSyncPreview; error?: string }> {
    try {
        await requireSession();
        await ensureStockCountsSchema();
        const [row] = await undoFacts(id);
        if (!row) return { success: false, error: 'Ürün bulunamadı veya eşitleme zaten geri alındı.' };
        return { success: true, preview: row.preview };
    } catch (error) {
        console.error('Error previewing reconciliation undo:', error);
        return { success: false, error: 'Stok kontrol edilemedi. İşlem yapılmadı.' };
    }
}

/** Stok ve geçmiş birlikte güncellenir. Denetim ve ara sayımlar için işlem izi korunur. */
export async function undoStockSync(preview: UndoSyncPreview): Promise<{ success: boolean; stock?: number; error?: string }> {
    try {
        const session = await requireSession();
        if (!preview?.id || !preview.itemId || preview.blockedReason) {
            return { success: false, error: 'Geri alma bilgisi geçersiz.' };
        }
        await ensureStockCountsSchema();
        const db = getSql();
        const [, , rows] = await db.transaction([
            db`SELECT id FROM items WHERE id = ${preview.itemId} FOR UPDATE`,
            db`SELECT id FROM stock_reconciliations WHERE id = ${preview.id} AND item_id = ${preview.itemId} FOR UPDATE`,
            db`
                WITH verified AS (${undoFacts(preview.id)}),
                changed AS (
                    UPDATE items i SET quantity = v.restored, updated_at = clock_timestamp()
                    FROM verified v
                    WHERE i.id = v.item_id AND v.preview->>'blockedReason' IS NULL
                      AND v.preview = ${JSON.stringify(preview)}::jsonb
                    RETURNING v.id, v.preview, i.quantity
                )
                UPDATE stock_reconciliations r
                SET details = r.details || jsonb_build_object('undo', jsonb_build_object(
                    'at', clock_timestamp(), 'by', ${session.username}::text,
                    'from', c.preview->'current', 'to', c.quantity
                ))
                FROM changed c WHERE r.id = c.id
                RETURNING c.quantity
            `,
        ]);
        if (!rows.length) return { success: false, error: 'Stok veya eşitleme değişti. Listeyi yenileyip tekrar kontrol edin.' };
        return { success: true, stock: Number(rows[0].quantity) };
    } catch (error) {
        console.error('Error undoing reconciliation:', error);
        return { success: false, error: 'İşlem doğrulanamadı. Tekrar denemeden önce listeyi yenileyin.' };
    }
}
