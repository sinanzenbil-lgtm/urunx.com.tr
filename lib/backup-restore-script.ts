import { STOCK_RECONCILIATION_SCHEMA } from './stock-reconciliation-schema';

/**
 * Yedek paketinin içine konan "araclar/geri-yukle.js" betiği.
 *
 * Paketten çıkan JSON dosyalarını ve görselleri okuyup veritabanına geri yazar.
 * Ortak eşitleme şeması paket oluşturulurken betiğe gömülür.
 */
export const RESTORE_SCRIPT = String.raw`#!/usr/bin/env node
/**
 * URUNX — Yedek geri yükleme betiği
 * =================================
 *
 * Kullanim:
 *   cd /urunx/proje/klasoru
 *   DATABASE_URL="postgres://kullanici:sifre@sunucu/veritabani" node /yedek/klasoru/araclar/geri-yukle.js /yedek/klasoru
 *
 * Betik yedekteki veri/*.json dosyalarini ve gorseller/ klasorundeki resimleri
 * okuyup veritabanina yazar. Gorsel dosyalari tekrar base64'e cevrilerek
 * "items.image" alanina konur.
 *
 * DIKKAT: Hedef veritabanindaki mevcut kayitlar silinir ve yedekteki hale
 * donulur. Tum islem tek transaction icinde calisir.
 *
 * Gereksinim: "postgres" npm paketi (Urunx projesinde kurulu gelir).
 */
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  console.error('HATA: DATABASE_URL tanimli degil.');
  console.error('Ornek: DATABASE_URL="postgres://..." node araclar/geri-yukle.js /yedek/klasoru');
  process.exit(1);
}

const MIME_BY_EXT = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
};

function readJson(relativePath) {
  const file = path.join(root, relativePath);
  if (!fs.existsSync(file)) return [];
  // Bozuk bir dosya bos tablo gibi ele alinirsa hedefteki kayitlar silinir.
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(parsed)) throw new Error('Gecersiz yedek dosyasi: ' + relativePath);
  return parsed;
}

/** Gorsel ayri dosyada ise base64 data-url'e cevirir. */
function imageValue(row) {
  const relative = row.gorsel_dosyasi;
  if (relative) {
    const file = path.join(root, relative);
    if (fs.existsSync(file)) {
      const ext = path.extname(file).slice(1).toLowerCase();
      const mime = MIME_BY_EXT[ext] || 'image/jpeg';
      return 'data:' + mime + ';base64,' + fs.readFileSync(file).toString('base64');
    }
    console.warn('UYARI: gorsel bulunamadi -> ' + relative);
  }
  const value = row.image !== undefined ? row.image : row.logo;
  return value === undefined ? null : value;
}

function orDefault(value, fallback) {
  return value === undefined || value === null ? fallback : value;
}

const TABLES = [
  {
    name: 'customers',
    file: 'veri/cariler.json',
    sql:
      'INSERT INTO customers (id, customer_code, name, opening_balance, opening_balance_date, address, phone, created_at)' +
      ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
    values: (r) => [
      r.id,
      orDefault(r.customer_code, null),
      orDefault(r.name, ''),
      orDefault(r.opening_balance, 0),
      orDefault(r.opening_balance_date, '2000-01-01T00:00:00.000Z'),
      orDefault(r.address, null),
      orDefault(r.phone, null),
      orDefault(r.created_at, new Date()),
    ],
  },
  {
    name: 'items',
    file: 'veri/urunler.json',
    sql:
      'INSERT INTO items (id, barcode, stock_code, name, image, description, brand, vat_rate, buy_price, sell_price, quantity, created_at, updated_at)' +
      ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)',
    values: (r) => [
      r.id,
      orDefault(r.barcode, null),
      orDefault(r.stock_code, null),
      orDefault(r.name, ''),
      imageValue(r),
      orDefault(r.description, null),
      orDefault(r.brand, null),
      orDefault(r.vat_rate, 20),
      orDefault(r.buy_price, 0),
      orDefault(r.sell_price, 0),
      orDefault(r.quantity, 0),
      orDefault(r.created_at, new Date()),
      orDefault(r.updated_at, new Date()),
    ],
  },
  {
    name: 'transactions',
    file: 'veri/hareketler.json',
    sql:
      'INSERT INTO transactions (id, item_id, customer_id, date, type, kind, quantity, channel, unit_price, total_price, created_at)' +
      ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)',
    values: (r) => [
      r.id,
      orDefault(r.item_id, null),
      orDefault(r.customer_id, null),
      orDefault(r.date, new Date()),
      orDefault(r.type, 'IN'),
      orDefault(r.kind, 'NORMAL'),
      orDefault(r.quantity, 0),
      orDefault(r.channel, null),
      orDefault(r.unit_price, 0),
      orDefault(r.total_price, 0),
      orDefault(r.created_at, new Date()),
    ],
  },
  {
    name: 'customer_payments',
    file: 'veri/tahsilatlar.json',
    sql:
      'INSERT INTO customer_payments (id, customer_id, date, amount, direction, method, description, created_at)' +
      ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
    values: (r) => [
      r.id,
      orDefault(r.customer_id, null),
      orDefault(r.date, new Date()),
      orDefault(r.amount, 0),
      orDefault(r.direction, 'IN'),
      orDefault(r.method, 'Nakit'),
      orDefault(r.description, null),
      orDefault(r.created_at, new Date()),
    ],
  },
  {
    name: 'company_settings',
    file: 'veri/sirket-ayarlari.json',
    sql:
      'INSERT INTO company_settings (id, company_name, trade_name, address, phone, email, logo, monthly_interest_rate, updated_at)' +
      ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
    values: (r) => [
      r.id,
      orDefault(r.company_name, ''),
      orDefault(r.trade_name, ''),
      orDefault(r.address, ''),
      orDefault(r.phone, ''),
      orDefault(r.email, ''),
      imageValue(r),
      orDefault(r.monthly_interest_rate, 0),
      orDefault(r.updated_at, new Date()),
    ],
  },
  {
    name: 'members',
    file: 'veri/uyeler.json',
    sql:
      'INSERT INTO members (id, username, password_hash, first_name, last_name, company_name, menu_routes, sales_perakende, sales_toptan, created_at, admin_role)' +
      // menu_routes jsonb: metin olarak gonderilip cast edilmezse JSON dizisi degil JSON metni olarak kaydolur
      ' VALUES ($1, $2, $3, $4, $5, $6, $7::text::jsonb, $8, $9, $10, $11)',
    values: (r) => [
      r.id,
      r.username,
      r.password_hash,
      orDefault(r.first_name, ''),
      orDefault(r.last_name, ''),
      orDefault(r.company_name, ''),
      JSON.stringify(orDefault(r.menu_routes, [])),
      r.sales_perakende !== false,
      r.sales_toptan !== false,
      orDefault(r.created_at, new Date()),
      orDefault(r.admin_role, 'member'),
    ],
  },
  // Teklifler cari ve urunlere baglidir; bu yuzden onlardan sonra yazilir.
  {
    name: 'quotes',
    file: 'veri/teklifler.json',
    sql:
      'INSERT INTO quotes (id, quote_no, customer_id, customer_name, customer_code, customer_address, customer_phone, date, valid_until, note, status, subtotal, vat_total, grand_total, created_at, updated_at)' +
      ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)',
    values: (r) => [
      r.id,
      orDefault(r.quote_no, ''),
      orDefault(r.customer_id, null),
      orDefault(r.customer_name, ''),
      orDefault(r.customer_code, null),
      orDefault(r.customer_address, null),
      orDefault(r.customer_phone, null),
      orDefault(r.date, new Date()),
      orDefault(r.valid_until, null),
      orDefault(r.note, null),
      orDefault(r.status, 'HAZIRLANDI'),
      orDefault(r.subtotal, 0),
      orDefault(r.vat_total, 0),
      orDefault(r.grand_total, 0),
      orDefault(r.created_at, new Date()),
      orDefault(r.updated_at, new Date()),
    ],
  },
  {
    name: 'quote_items',
    file: 'veri/teklif-kalemleri.json',
    sql:
      'INSERT INTO quote_items (id, quote_id, item_id, name, stock_code, barcode, brand, buy_price, unit_price, quantity, vat_rate, line_subtotal, line_vat, line_total, sort_order)' +
      ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)',
    values: (r) => [
      r.id,
      r.quote_id,
      orDefault(r.item_id, null),
      orDefault(r.name, ''),
      orDefault(r.stock_code, null),
      orDefault(r.barcode, null),
      orDefault(r.brand, null),
      orDefault(r.buy_price, 0),
      orDefault(r.unit_price, 0),
      orDefault(r.quantity, 1),
      orDefault(r.vat_rate, 20),
      orDefault(r.line_subtotal, 0),
      orDefault(r.line_vat, 0),
      orDefault(r.line_total, 0),
      orDefault(r.sort_order, 0),
    ],
  },
  {
    name: 'quote_settings',
    file: 'veri/teklif-ayarlari.json',
    sql:
      'INSERT INTO quote_settings (id, subtitle, title, validity_days, default_note, terms, updated_at)' +
      ' VALUES ($1, $2, $3, $4, $5, $6, $7)',
    values: (r) => [
      r.id,
      orDefault(r.subtitle, ''),
      orDefault(r.title, ''),
      orDefault(r.validity_days, 15),
      orDefault(r.default_note, ''),
      orDefault(r.terms, ''),
      orDefault(r.updated_at, new Date()),
    ],
  },
  {
    name: 'stock_counts',
    file: 'veri/sayimlar.json',
    sql:
      'INSERT INTO stock_counts (id, count_day, item_id, barcode, stock_code, item_name, brand, quantity, counted_by, created_at, stock_at_count, additions)' +
      ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::text::jsonb)',
    values: (r) => [
      r.id,
      orDefault(r.count_day, ''),
      orDefault(r.item_id, null),
      orDefault(r.barcode, null),
      orDefault(r.stock_code, null),
      orDefault(r.item_name, ''),
      orDefault(r.brand, null),
      orDefault(r.quantity, 0),
      orDefault(r.counted_by, null),
      orDefault(r.created_at, new Date()),
      orDefault(r.stock_at_count, null),
      JSON.stringify(r.additions ?? []),
    ],
  },
  {
    name: 'stock_reconciliations',
    file: 'veri/stok-esitlemeleri.json',
    sql:
      'INSERT INTO stock_reconciliations (id, count_id, item_id, synced_at, synced_by, details)' +
      ' VALUES ($1, $2, $3, $4, $5, $6::text::jsonb)',
    values: (r) => [r.id, r.count_id, r.item_id, r.synced_at, r.synced_by, JSON.stringify(r.details)],
  },
];

/**
 * Cari tablosuna sonradan eklenen sutunlar. Hedef veritabani eski bir kurulumdan
 * kalmissa bu sutunlar eksik olabilir; uygulamanin kendisinin de calistirdigi ayni
 * komutlarla (lib/actions.ts) yoksa eklenir, varsa dokunulmaz.
 */
const CUSTOMER_COLUMNS = [
  'ALTER TABLE customers ADD COLUMN IF NOT EXISTS opening_balance DECIMAL NOT NULL DEFAULT 0',
  "ALTER TABLE customers ADD COLUMN IF NOT EXISTS opening_balance_date TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT '2000-01-01T00:00:00.000Z'",
  'ALTER TABLE customers ADD COLUMN IF NOT EXISTS address TEXT',
  'ALTER TABLE customers ADD COLUMN IF NOT EXISTS phone TEXT',
];

/**
 * Teklif tablolari uygulamada ilk kullanimda olusturulur; hedef veritabaninda hic
 * bulunmayabilir. Bu yuzden geri yuklemeden once (yoksa) olusturulur.
 * Sema lib/quotes.ts icindeki tanimla ayni tutulmalidir.
 */
const QUOTE_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS quotes (' +
    'id TEXT PRIMARY KEY, ' +
    'quote_no TEXT NOT NULL, ' +
    'customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL, ' +
    "customer_name TEXT NOT NULL DEFAULT '', " +
    'customer_code TEXT, ' +
    'customer_address TEXT, ' +
    'customer_phone TEXT, ' +
    'date TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP, ' +
    'valid_until TIMESTAMP WITH TIME ZONE, ' +
    'note TEXT, ' +
    "status TEXT NOT NULL DEFAULT 'HAZIRLANDI', " +
    'subtotal DECIMAL NOT NULL DEFAULT 0, ' +
    'vat_total DECIMAL NOT NULL DEFAULT 0, ' +
    'grand_total DECIMAL NOT NULL DEFAULT 0, ' +
    'created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP, ' +
    'updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP)',
  'ALTER TABLE quotes ADD COLUMN IF NOT EXISTS customer_address TEXT',
  'ALTER TABLE quotes ADD COLUMN IF NOT EXISTS customer_phone TEXT',
  'CREATE UNIQUE INDEX IF NOT EXISTS quotes_quote_no_key ON quotes(quote_no)',
  'CREATE INDEX IF NOT EXISTS quotes_date_idx ON quotes(date DESC)',
  'CREATE INDEX IF NOT EXISTS quotes_customer_id_idx ON quotes(customer_id)',
  'CREATE TABLE IF NOT EXISTS quote_items (' +
    'id TEXT PRIMARY KEY, ' +
    'quote_id TEXT NOT NULL REFERENCES quotes(id) ON DELETE CASCADE, ' +
    'item_id TEXT REFERENCES items(id) ON DELETE SET NULL, ' +
    'name TEXT NOT NULL, ' +
    'stock_code TEXT, ' +
    'barcode TEXT, ' +
    'brand TEXT, ' +
    'buy_price DECIMAL NOT NULL DEFAULT 0, ' +
    'unit_price DECIMAL NOT NULL DEFAULT 0, ' +
    'quantity INTEGER NOT NULL DEFAULT 1, ' +
    'vat_rate DECIMAL NOT NULL DEFAULT 20, ' +
    'line_subtotal DECIMAL NOT NULL DEFAULT 0, ' +
    'line_vat DECIMAL NOT NULL DEFAULT 0, ' +
    'line_total DECIMAL NOT NULL DEFAULT 0, ' +
    'sort_order INTEGER NOT NULL DEFAULT 0)',
  'CREATE INDEX IF NOT EXISTS quote_items_quote_id_idx ON quote_items(quote_id)',
];

const QUOTE_SETTINGS_SCHEMA =
  'CREATE TABLE IF NOT EXISTS quote_settings (' +
  'id TEXT PRIMARY KEY, ' +
  "subtitle TEXT NOT NULL DEFAULT '', " +
  "title TEXT NOT NULL DEFAULT '', " +
  'validity_days INTEGER NOT NULL DEFAULT 15, ' +
  "default_note TEXT NOT NULL DEFAULT '', " +
  "terms TEXT NOT NULL DEFAULT '', " +
  'updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP)';

/** Sayim kayitlari; sema lib/stock-counts.ts icindeki tanimla ayni tutulmalidir. */
const COUNT_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS stock_counts (' +
    'id TEXT PRIMARY KEY, ' +
    'count_day TEXT NOT NULL, ' +
    'item_id TEXT, ' +
    'barcode TEXT, ' +
    'stock_code TEXT, ' +
    "item_name TEXT NOT NULL DEFAULT '', " +
    'brand TEXT, ' +
    'quantity INTEGER NOT NULL DEFAULT 0, ' +
    'counted_by TEXT, ' +
    'created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP, ' +
    'stock_at_count INTEGER)',
  'ALTER TABLE stock_counts ADD COLUMN IF NOT EXISTS stock_at_count INTEGER',
  "ALTER TABLE stock_counts ADD COLUMN IF NOT EXISTS additions JSONB NOT NULL DEFAULT '[]'::jsonb",
  'CREATE INDEX IF NOT EXISTS stock_counts_day_idx ON stock_counts(count_day, created_at)',
  'CREATE INDEX IF NOT EXISTS stock_counts_item_day_idx ON stock_counts(item_id, count_day)',
];

const RECONCILIATION_SCHEMA = ${JSON.stringify(STOCK_RECONCILIATION_SCHEMA)};

/** "postgres" paketini once calisilan klasorde, sonra yedek klasorunde arar. */
function loadPostgres() {
  const candidates = [
    'postgres',
    path.join(process.cwd(), 'node_modules', 'postgres'),
    path.join(root, 'node_modules', 'postgres'),
    path.join(__dirname, '..', 'node_modules', 'postgres'),
  ];
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch (error) {
      // sonraki adaya gec
    }
  }
  return null;
}

async function main() {
  const postgres = loadPostgres();
  if (!postgres) {
    console.error('HATA: "postgres" paketi bulunamadi.');
    console.error('Betigi Urunx proje klasorunden calistirin ya da "npm install postgres" komutunu verin.');
    process.exit(1);
  }

  // Eksik dosya ile eski yedeklerde hic bulunmayan tabloyu ayirt et.
  const manifestFile = path.join(root, 'yedek-bilgi.json');
  const manifest = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')) : {};
  const expected = new Set((manifest.dosyalar || []).map((file) => file.ad));
  const data = TABLES.map((table) => {
    const required = ['customers', 'items', 'transactions', 'customer_payments', 'company_settings'].includes(table.name);
    if ((required || expected.has(table.file)) && !fs.existsSync(path.join(root, table.file))) {
      throw new Error('Eksik yedek dosyasi: ' + table.file);
    }
    return { table, rows: readJson(table.file) };
  });

  console.log('Yedek klasoru : ' + root);
  for (const entry of data) console.log('  ' + entry.table.name + ': ' + entry.rows.length + ' kayit');

  // Teklif dosyalari yedek surumu 2 ile geldi. Dosya varsa (bos olsa bile) hedefteki
  // teklifler yedekteki hale getirilir; eski yedeklerde dosya yoktur ve o durumda
  // hedefteki teklif tablolarina dokunulmaz.
  const hasQuotes = fs.existsSync(path.join(root, 'veri/teklifler.json'));
  const hasQuoteSettings = fs.existsSync(path.join(root, 'veri/teklif-ayarlari.json'));
  const hasCounts = fs.existsSync(path.join(root, 'veri/sayimlar.json'));
  const hasReconciliations = fs.existsSync(path.join(root, 'veri/stok-esitlemeleri.json'));
  if (!hasQuotes) console.log('Not: bu yedekte teklif dosyalari yok; hedefteki teklifler oldugu gibi birakilacak.');

  // 'prefer': sunucu destekliyorsa SSL kullanir (Neon), yerel sunucuda duz baglanir
  const sql = postgres(databaseUrl, { ssl: 'prefer', max: 1 });
  try {
    await sql.begin(async (tx) => {
      for (const statement of CUSTOMER_COLUMNS) await tx.unsafe(statement);
      if (hasQuotes) {
        for (const statement of QUOTE_SCHEMA) await tx.unsafe(statement);
        await tx.unsafe('DELETE FROM quote_items');
        await tx.unsafe('DELETE FROM quotes');
      }
      if (hasQuoteSettings) {
        await tx.unsafe(QUOTE_SETTINGS_SCHEMA);
        await tx.unsafe('DELETE FROM quote_settings');
      }
      if (hasCounts) {
        for (const statement of COUNT_SCHEMA) await tx.unsafe(statement);
        await tx.unsafe('DELETE FROM stock_counts');
      }
      if (hasReconciliations) {
        for (const statement of RECONCILIATION_SCHEMA) await tx.unsafe(statement);
        await tx.unsafe('DELETE FROM stock_reconciliations');
      }
      await tx.unsafe('DELETE FROM transactions');
      await tx.unsafe('DELETE FROM customer_payments');
      await tx.unsafe('DELETE FROM items');
      await tx.unsafe('DELETE FROM customers');
      await tx.unsafe('DELETE FROM company_settings');
      const members = data.find((entry) => entry.table.name === 'members');
      if (members && members.rows.length) {
        await tx.unsafe("ALTER TABLE members ADD COLUMN IF NOT EXISTS admin_role TEXT NOT NULL DEFAULT 'member'");
        // Eski yedekte rol yoksa yalnızca aynı kimliğin mevcut yetkisini koru.
        const existing = await tx.unsafe('SELECT id, admin_role FROM members');
        const roles = new Map(existing.map((m) => [m.id, m.admin_role]));
        for (const row of members.rows) {
          if (row.admin_role == null) row.admin_role = roles.get(row.id) || 'member';
        }
        await tx.unsafe('DELETE FROM members');
      }

      for (const entry of data) {
        for (const row of entry.rows) {
          await tx.unsafe(entry.table.sql, entry.table.values(row));
        }
        if (entry.rows.length) console.log(entry.table.name + ' yuklendi (' + entry.rows.length + ')');
      }
    });
    console.log('Geri yukleme tamamlandi.');
  } catch (error) {
    console.error('Geri yukleme BASARISIZ:', error && error.message ? error.message : error);
    process.exitCode = 1;
  } finally {
    await sql.end();
  }
}

main().catch((error) => {
  console.error('Geri yukleme baslatilamadi:', error.message);
  process.exitCode = 1;
});
`;
