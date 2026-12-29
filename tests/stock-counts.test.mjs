// npm run test:counts — initdb ve pg_ctl gerektirir. Yalnızca bu testin oluşturduğu,
// ağ dinlemeyen geçici PostgreSQL örneği kullanılır. DATABASE_URL asla okunmaz.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import postgres from 'postgres';

const dir = mkdtempSync(join(tmpdir(), 'urunx-'));
const data = join(dir, 'data');
const jiti = createJiti(import.meta.url, { alias: { '@': dirname(dirname(fileURLToPath(import.meta.url))) } });
let started = false, db, counts, actions;

// Neon'un parametreli sorgularını ve transaction sınırlarını koruyarak yerelde çalıştır.
async function execute(tx, { query, params }) {
  const rows = await tx.unsafe(query, params).raw();
  return {
    fields: (rows.columns ?? []).map((c) => ({ name: c.name, dataTypeID: c.type })),
    rows: rows.map((row) => row.map((value) => value?.toString() ?? null)),
  };
}

before(async () => {
  execFileSync('initdb', ['-D', data, '-U', 'tester', '--locale=C', '-E', 'UTF8', '--auth-host=reject', '--auth-local=trust', '--no-sync']);
  execFileSync('pg_ctl', ['-D', data, '-l', join(dir, 'test.log'), '-o',
    `-k "${dir}" -c listen_addresses='' -c unix_socket_permissions=0700 -p 54872`, 'start']);
  started = true;
  db = postgres({
    host: dir, port: 54872, user: 'tester', database: 'postgres', onnotice() {}, fetch_types: false,
    // Neon parametreleri zaten metin olarak gönderir.
    types: { rawtext: { to: 16, from: [16, 114, 3802, 1009, 1184], serialize: String } },
  });
  process.env.DATABASE_URL = 'postgresql://tester:local@count.localhost/test';
  jiti('@neondatabase/serverless').neonConfig.fetchFunction = async (_, opts) => {
    const req = JSON.parse(opts.body);
    if (!req.queries) return Response.json(await execute(db, req));
    const results = await db.begin(async (tx) => {
      const rows = [];
      for (const query of req.queries) rows.push(await execute(tx, query));
      return rows;
    });
    return Response.json({ results });
  };
  jiti('../lib/session.ts').requireSession = async () => ({ username: 'Test', userId: 'test' });
  jiti('next/cache').revalidatePath = () => {};
  counts = jiti('../lib/stock-counts.ts');
  actions = jiti('../lib/actions.ts');
  assert.ok((await jiti('../lib/db-setup.ts').setupDatabase()).success);
  assert.ok((await counts.getStockCountDays()).success);
});

after(async () => {
  await db?.end();
  if (started) execFileSync('pg_ctl', ['-D', data, '-m', 'fast', 'stop']);
  rmSync(dir, { recursive: true, force: true });
});

async function fixture(id, stock = 95) {
  await db`INSERT INTO items(id, name, barcode, quantity) VALUES (${id}, ${'Mavi Tişört ' + id}, ${id}, ${stock})`;
}
async function stock(id) {
  return (await db`SELECT quantity FROM items WHERE id = ${id}`)[0].quantity;
}
async function recent(id) {
  return (await counts.findCountItems(id)).items[0].recentCount;
}
async function move(itemId, type, quantity) {
  const result = await actions.addTransaction(itemId, {
    id: crypto.randomUUID(), type, quantity, date: '2020-01-01T01:02:03Z',
  });
  assert.ok(result.success, result.error);
}

test('Son bir ay sınırı, isim ve barkod araması, geçmişe onaylı ekleme', async () => {
  await fixture('limit');
  await db`INSERT INTO stock_counts(id, count_day, item_id, quantity, created_at, stock_at_count)
           SELECT 'old', to_char(d - INTERVAL '1 day', 'YYYY-MM-DD'), 'limit', 11, d, 95
           FROM (SELECT (now() AT TIME ZONE 'Europe/Istanbul')::date - INTERVAL '1 month' AS d) s`;
  assert.equal(await recent('limit'), null);
  await db`UPDATE stock_counts SET count_day = to_char((now() AT TIME ZONE 'Europe/Istanbul')::date - INTERVAL '1 month', 'YYYY-MM-DD')
           WHERE id = 'old'`;
  const previous = await recent('limit');
  assert.equal(previous.quantity, 11);
  assert.deepEqual((await counts.searchCountItems('mavi tisort limit')).items[0].recentCount, previous);
  const input = { itemId: 'limit', quantity: 4, mode: 'add', previous };
  const pair = await Promise.all([counts.saveStockCount(input), counts.saveStockCount(input)]);
  assert.equal(pair.filter((res) => res.success).length, 1);
  assert.equal(pair.find((res) => !res.success).alreadyCounted.quantity, 15);
  assert.equal((await recent('limit')).day, previous.day);
  assert.equal(await stock('limit'), 95);
});

test('Aynı gün ilk kaydı iki kez gönderme, bağımsız yeni sayım, satır düzenleme ve silme', async () => {
  await fixture('two');
  const input = { itemId: 'two', quantity: 17 };
  const pair = await Promise.all([counts.saveStockCount(input), counts.saveStockCount(input)]);
  assert.equal(pair.filter((r) => r.success).length, 1);
  const previous = await recent('two');
  const second = await counts.saveStockCount({ ...input, mode: 'new', previous, quantity: 0 });
  assert.notEqual(second.entry.id, previous.id);
  assert.equal(second.entry.day, previous.day);
  assert.equal((await counts.saveStockCount({ ...input, mode: 'add', previous })).success, false);
  const rows = (await counts.getProductCounts('two')).entries;
  assert.deepEqual(rows.map((r) => r.quantity), [0, 17]);
  const edit = { entryId: previous.id, quantity: 30, revision: previous.revision };
  const changed = await counts.updateStockCount(edit);
  assert.equal(changed.entry.quantity, 30);
  assert.equal((await counts.updateStockCount(edit)).success, false);
  assert.equal((await counts.removeStockCount(previous.id, previous.revision)).success, false);
  assert.equal((await counts.removeStockCount(previous.id, changed.entry.revision)).success, true);
  assert.equal((await recent('two')).id, second.entry.id);
  assert.equal(await stock('two'), 95);
});

test('Sayım sonrası giriş/çıkış, eski onay, çift istek, tekrar eşitleme ve kalıcı geçmiş', async () => {
  await fixture('sync');
  await move('sync', 'IN', 2);
  const { entry } = await counts.saveStockCount({ itemId: 'sync', quantity: 100 });
  await move('sync', 'IN', 8);
  const stale = (await counts.previewStockSync(entry.id)).preview;
  await move('sync', 'OUT', 3);
  assert.equal((await counts.applyStockSync(stale)).success, false);
  const { preview } = await counts.previewStockSync(entry.id);
  assert.deepEqual([preview.stockAtCount, preview.quantity, preview.movementCount,
    preview.incoming, preview.outgoing, preview.before, preview.after], [97, 100, 2, 8, 3, 102, 105]);
  assert.equal((await counts.applyStockSync({ ...preview, after: 1000 })).success, false);
  assert.equal(await stock('sync'), 102);
  const pair = await Promise.all([counts.applyStockSync(preview), counts.applyStockSync(preview)]);
  assert.equal(pair.filter((r) => r.success).length, 1);
  assert.equal(await stock('sync'), 105);
  assert.ok((await counts.previewStockSync(entry.id)).preview.blockedReason);
  const report = (await counts.getStockCountReport(entry.day)).entries.find((r) => r.id === entry.id);
  assert.deepEqual([report.quantity, report.stockAtCount, report.matchedQuantity], [100, 97, 100]);
  const add = await counts.saveStockCount({ itemId: 'sync', quantity: 2, mode: 'add', previous: await recent('sync') });
  assert.equal(add.entry.quantity, 102);
  assert.equal(await stock('sync'), 105);
  const next = (await counts.previewStockSync(entry.id)).preview;
  assert.equal(next.after, 107);
  assert.ok((await counts.applyStockSync(next)).success);
  const old = await recent('sync');
  const second = await counts.saveStockCount({ itemId: 'sync', mode: 'new', previous: old, quantity: 88 });
  assert.ok((await counts.applyStockSync((await counts.previewStockSync(second.entry.id)).preview)).success);
  assert.match((await counts.previewStockSync(entry.id)).preview.blockedReason, /Daha yeni/);
  assert.ok((await counts.removeStockCount(entry.id, old.revision)).success);
  const history = (await counts.getStockSyncHistory('sync')).entries;
  assert.deepEqual(history.map((r) => r.after), [88, 107, 105]);
  assert.equal(history[2].syncedBy, 'Test');
});

test('Eksik anlık stok, hareketle açıklanamayan değişiklik, negatif sonuç ve silinmiş ürün', async () => {
  await fixture('blocked');
  const { entry } = await counts.saveStockCount({ itemId: 'blocked', quantity: 1 });
  await move('blocked', 'OUT', 3);
  assert.match((await counts.previewStockSync(entry.id)).preview.blockedReason, /eksiye/);
  await db`UPDATE items SET quantity = 61 WHERE id = 'blocked'`;
  assert.match((await counts.previewStockSync(entry.id)).preview.blockedReason, /uyuşmuyor/);
  await db`UPDATE stock_counts SET stock_at_count = NULL WHERE id = ${entry.id}`;
  assert.equal((await counts.previewStockSync(entry.id)).success, false);
  assert.equal(await stock('blocked'), 61);
  await db`DELETE FROM items WHERE id = 'blocked'`;
  assert.equal((await counts.getProductCounts('blocked')).entries[0].currentStock, null);
});

test('Geçmiş yazılamazsa stok da değişmez', async (t) => {
  await fixture('rollback');
  const { entry } = await counts.saveStockCount({ itemId: 'rollback', quantity: 101 });
  const { preview } = await counts.previewStockSync(entry.id);
  await db`ALTER TABLE stock_reconciliations ADD CONSTRAINT test_failure CHECK (item_id <> 'rollback')`;
  const errors = t.mock.method(console, 'error', () => {});
  assert.equal((await counts.applyStockSync(preview)).success, false);
  assert.match(String(errors.mock.calls[0].arguments[1]), /test_failure/);
  assert.equal(await stock('rollback'), 95);
  assert.equal((await counts.getStockSyncHistory('rollback')).entries.length, 0);
});

test('Yeni hareketle eşzamanlı eşitleme iki değişikliği de korur', async () => {
  await fixture('race');
  const { entry } = await counts.saveStockCount({ itemId: 'race', quantity: 100 });
  const { preview } = await counts.previewStockSync(entry.id);
  const [result] = await Promise.all([counts.applyStockSync(preview), move('race', 'IN', 6), move('race', 'OUT', 2)]);
  assert.equal(await stock('race'), result.success ? 104 : 99);
  const current = (await counts.previewStockSync(entry.id)).preview;
  assert.equal(current.movementCount, 2);
  if (!result.success) assert.ok((await counts.applyStockSync(current)).success);
  assert.equal(await stock('race'), 104);
});

test('Ürün bazında liste sayfaları sayım atlamaz ve silinmiş ürünü de gösterir', async () => {
  await db`INSERT INTO stock_counts(id, count_day, item_name, barcode, quantity)
           SELECT 'p' || n, '2021-01-01', 'Örnek Şapka', 's' || n, n FROM generate_series(1, 61) n`;
  const page = await counts.getProductCounts('ornek sapka');
  assert.ok(page.hasMore);
  const next = await counts.getProductCounts('ornek sapka', page.entries.length);
  assert.equal(next.hasMore, false);
  assert.equal(new Set([...page.entries, ...next.entries].map((e) => e.id)).size, 61);
});

test('Eşitleme geçmişi JSON, CSV ve SQL yedeklerinde korunur', async () => {
  await fixture('archive');
  const { entry } = await counts.saveStockCount({ itemId: 'archive', quantity: 125 });
  const { preview } = await counts.previewStockSync(entry.id);
  assert.ok((await counts.applyStockSync(preview)).success);
  const { backupEntries, createBackupContext } = jiti('../lib/backup.ts');
  const ctx = createBackupContext({ images: false, csv: true, sql: true, members: false }, 'Test');
  const files = {};
  for await (const file of backupEntries(ctx)) {
    const path = file.name.slice(ctx.root.length + 1);
    if (Buffer.isBuffer(file.data)) files[path] = file.data.toString();
    else {
      const buffers = [];
      for await (const part of file.data) buffers.push(Buffer.from(part));
      files[path] = Buffer.concat(buffers).toString();
    }
  }
  const history = JSON.parse(files['veri/stok-esitlemeleri.json']);
  assert.ok(history.some((row) => row.count_id === entry.id && row.details.after === 125));
  assert.match(files['tablolar/stok-esitlemeleri.csv'], /Mavi Tişört archive/);
  assert.match(files['sql/geri-yukleme.sql'], /INSERT INTO "stock_reconciliations"/);
  assert.equal(JSON.parse(files['yedek-bilgi.json']).kayitSayilari.stock_reconciliations, history.length);
});
