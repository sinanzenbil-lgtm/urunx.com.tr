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

test('Sayım sonrası giriş/çıkış, eski onay, çift istek ve bağımsız sayımların eşitleme geçmişi', async () => {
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
  assert.match(next.blockedReason, /daha önce eşitlendi/);
  assert.equal((await counts.applyStockSync({ ...next, blockedReason: null })).success, false);
  assert.equal(await stock('sync'), 105);
  const old = await recent('sync');
  const second = await counts.saveStockCount({ itemId: 'sync', mode: 'new', previous: old, quantity: 88 });
  assert.ok((await counts.applyStockSync((await counts.previewStockSync(second.entry.id)).preview)).success);
  assert.match((await counts.previewStockSync(entry.id)).preview.blockedReason, /Daha yeni/);
  assert.ok((await counts.removeStockCount(entry.id, old.revision)).success);
  const history = (await counts.getStockSyncHistory('sync')).entries;
  assert.deepEqual(history.map((r) => r.after), [88, 105]);
  assert.equal(history[1].syncedBy, 'Test');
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

test('Ekleme, eşitleme ve geri alma bilgileri JSON, CSV ve SQL yedeklerinde korunur', async () => {
  await fixture('archive');
  await counts.saveStockCount({ itemId: 'archive', quantity: 120 });
  const { entry } = await counts.saveStockCount({
    itemId: 'archive', quantity: 5, mode: 'add', previous: await recent('archive'),
  });
  const { preview } = await counts.previewStockSync(entry.id);
  const { record } = await counts.applyStockSync(preview);
  assert.ok((await counts.undoStockSync((await counts.previewUndoStockSync(record.id)).preview)).success);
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
  const saved = history.find((row) => row.count_id === entry.id).details;
  assert.deepEqual([saved.after, saved.undo.from, saved.undo.to], [125, 125, 95]);
  const archived = JSON.parse(files['veri/sayimlar.json']).find((row) => row.id === entry.id);
  assert.deepEqual(archived.additions, entry.additions);
  assert.match(files['tablolar/sayimlar.csv'], /120 \+ 5/);
  assert.match(files['sql/geri-yukleme.sql'], /"before":120/);
  assert.match(files['sql/geri-yukleme.sql'], /"undo":\{/);
  assert.match(files['tablolar/stok-esitlemeleri.csv'], /Mavi Tişört archive/);
  assert.match(files['sql/geri-yukleme.sql'], /INSERT INTO "stock_reconciliations"/);
  assert.equal(JSON.parse(files['yedek-bilgi.json']).kayitSayilari.stock_reconciliations, history.length);
});

async function syncItem(itemId, quantity) {
  const previous = await recent(itemId);
  const { entry } = await counts.saveStockCount({ itemId, quantity, ...(previous && { previous, mode: 'new' }) });
  const { preview } = await counts.previewStockSync(entry.id);
  const result = await counts.applyStockSync(preview);
  assert.ok(result.success, result.error);
  return result.record;
}

test('Geri alma sonraki hareketleri korur, çift onayı engeller ve sayımı silmez', async () => {
  await fixture('undo-one');
  const record = await syncItem('undo-one', 100);
  const stale = (await counts.previewUndoStockSync(record.id)).preview;
  assert.equal(stale.restored, 95);
  await move('undo-one', 'IN', 8);
  await move('undo-one', 'OUT', 3);
  assert.equal((await counts.undoStockSync(stale)).success, false);
  const { preview } = await counts.previewUndoStockSync(record.id);
  assert.deepEqual([preview.before, preview.after, preview.current, preview.restored], [95, 100, 105, 100]);
  assert.equal((await counts.undoStockSync({ ...preview, restored: 999 })).success, false);
  assert.equal(await stock('undo-one'), 105);
  const pair = await Promise.all([counts.undoStockSync(preview), counts.undoStockSync(preview)]);
  assert.equal(pair.filter((r) => r.success).length, 1);
  assert.equal(await stock('undo-one'), 100);
  assert.equal((await counts.previewUndoStockSync(record.id)).success, false);
  assert.equal((await counts.getStockSyncHistory('undo-one')).entries.length, 0);
  const [report] = (await counts.getProductCounts('undo-one')).entries;
  assert.deepEqual([report.quantity, report.stockAtCount, report.matchedQuantity], [100, 95, null]);
  const [audit] = await db`SELECT details->'undo'->>'by' AS username,
                                   (details->'undo'->>'from')::int AS previous,
                                   (details->'undo'->>'to')::int AS restored
                            FROM stock_reconciliations WHERE id = ${record.id}`;
  assert.deepEqual([audit.username, audit.previous, audit.restored], ['Test', 105, 100]);
  assert.ok((await counts.applyStockSync((await counts.previewStockSync(record.entryId)).preview)).success);
  assert.equal(await stock('undo-one'), 105);
});

test('Eşitlemeler sonuncudan başlanarak geri alınır, arada yapılan sayım doğrulanabilir', async () => {
  await fixture('undo-many', 50);
  const first = await syncItem('undo-many', 40);
  const last = await syncItem('undo-many', 60);
  const blocked = (await counts.previewUndoStockSync(first.id)).preview;
  assert.match(blocked.blockedReason, /daha yeni/);
  assert.equal((await counts.undoStockSync({ ...blocked, blockedReason: null })).success, false);
  assert.equal(await stock('undo-many'), 60);
  for (const record of [last, first]) {
    const { preview } = await counts.previewUndoStockSync(record.id);
    assert.equal((await counts.undoStockSync(preview)).stock, record.before);
  }
  assert.equal(await stock('undo-many'), 50);
  assert.equal((await counts.previewStockSync(last.entryId)).preview.blockedReason, null);
  assert.equal((await counts.previewStockSync(first.entryId)).preview.blockedReason, null);
});

test('Stok eksiye düşecekse, ürün yoksa veya hareketler uyuşmuyorsa geri alma durur', async () => {
  await fixture('undo-limit', 1);
  const record = await syncItem('undo-limit', 6);
  await move('undo-limit', 'OUT', 4);
  const { preview } = await counts.previewUndoStockSync(record.id);
  assert.match(preview.blockedReason, /eksiye/);
  assert.equal((await counts.undoStockSync(preview)).success, false);
  assert.equal(await stock('undo-limit'), 2);
  await db`UPDATE items SET quantity = 50 WHERE id = 'undo-limit'`;
  assert.match((await counts.previewUndoStockSync(record.id)).preview.blockedReason, /uyuşmuyor/);
  await db`DELETE FROM items WHERE id = 'undo-limit'`;
  assert.equal((await counts.previewUndoStockSync(record.id)).success, false);
  assert.equal((await counts.getStockSyncHistory('undo-limit')).entries.length, 1);
});

test('Geri alma kaydı yazılamadığında stok ve eşitleme birlikte korunur', async (t) => {
  await fixture('undo-failure');
  const record = await syncItem('undo-failure', 70);
  const { preview } = await counts.previewUndoStockSync(record.id);
  await db`ALTER TABLE stock_reconciliations ADD CONSTRAINT test_undo_failure
           CHECK (item_id <> 'undo-failure' OR details->'undo' IS NULL)`;
  const errors = t.mock.method(console, 'error', () => {});
  assert.equal((await counts.undoStockSync(preview)).success, false);
  assert.match(String(errors.mock.calls[0].arguments[1]), /test_undo_failure/);
  assert.equal(await stock('undo-failure'), 70);
  assert.equal((await counts.getStockSyncHistory('undo-failure')).entries.length, 1);
});

test('Birleşen sayım iki günde aynı kaydı gösterir, düzenleme ve eşitleme ortak toplamı kullanır', async () => {
  await fixture('combine', 25);
  const { entry } = await counts.saveStockCount({ itemId: 'combine', quantity: 10 });
  const [day] = await db`UPDATE stock_counts SET created_at = now() - interval '2 days',
        count_day = to_char(now() AT TIME ZONE 'Europe/Istanbul' - interval '2 days', 'YYYY-MM-DD')
        WHERE id = ${entry.id} RETURNING count_day`;
  await move('combine', 'IN', 4);
  const add = async (quantity) => counts.saveStockCount({
    itemId: 'combine', quantity, mode: 'add', previous: await recent('combine'),
  });
  await add(7);
  const { entry: merged } = await add(2);
  assert.deepEqual(merged.additions.map((x) => [x.day, x.before, x.quantity]), [[entry.day, 10, 7], [entry.day, 17, 2]]);
  assert.equal((await counts.getProductCounts('combine')).entries.length, 1);
  const report = async (d) => (await counts.getStockCountReport(d)).entries.filter((r) => r.itemId === 'combine');
  for (const d of [day.count_day, entry.day]) {
    const rows = await report(d);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, entry.id);
    assert.equal(rows[0].quantity, 19);
    assert.ok((await counts.getStockCountDays()).days.some((r) => r.day === d && r.mergedCount > 0));
    assert.equal((await counts.getStockCountsByDay(d)).entries.filter((r) => r.id === entry.id).length, 1);
  }
  const [today] = await report(entry.day);
  assert.ok((await counts.updateStockCount({ entryId: today.id, quantity: 22, revision: today.revision })).success);
  const [original] = await report(day.count_day);
  assert.equal(original.quantity, 22);
  assert.equal(original.additions.length, 2);
  const { preview } = await counts.previewStockSync(original.id);
  assert.equal(preview.after, 26);
  assert.ok((await counts.applyStockSync(preview)).success);
  assert.equal(await stock('combine'), 26);
  assert.equal((await report(entry.day))[0].matchedQuantity, 22);
  assert.equal((await counts.applyStockSync(preview)).success, false);
});

test('Birleşik sayımın eşitlemesi geri alınmadan tekrar yapılamaz, geri alındığında yeni toplam kullanılır', async () => {
  await fixture('recombine', 50);
  const original = await syncItem('recombine', 40);
  await move('recombine', 'OUT', 3);
  const previous = await recent('recombine');
  const { entry } = await counts.saveStockCount({ itemId: 'recombine', quantity: 8, mode: 'add', previous });
  assert.equal(entry.id, original.entryId);
  assert.deepEqual((await recent('recombine')).lastAddition, entry.additions[0]);
  const rows = (await counts.getStockCountReport(entry.day)).entries.filter((r) => r.itemId === 'recombine');
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].quantity, rows[0].matchedQuantity, rows[0].currentStock], [48, 40, 37]);
  const blocked = (await counts.previewStockSync(entry.id)).preview;
  assert.match(blocked.blockedReason, /daha önce eşitlendi/);
  assert.equal((await counts.applyStockSync(blocked)).success, false);
  assert.equal(await stock('recombine'), 37);
  assert.ok((await counts.undoStockSync((await counts.previewUndoStockSync(original.id)).preview)).success);
  assert.equal(await stock('recombine'), 47);
  const { preview } = await counts.previewStockSync(entry.id);
  assert.equal(preview.blockedReason, null);
  assert.equal(preview.after, 45);
  assert.ok((await counts.applyStockSync(preview)).success);
  assert.equal(await stock('recombine'), 45);
  assert.equal((await recent('recombine')).quantity, 48);
});

test('Sıfıra eşitlenen sayım düzenlense bile gün ve ürün listelerinde kilitli kalır', async () => {
  await fixture('sync-zero', 12);
  const original = await syncItem('sync-zero', 0);
  const previous = await recent('sync-zero');
  const edit = await counts.updateStockCount({ entryId: previous.id, revision: previous.revision, quantity: 9 });
  assert.equal(edit.entry.matchedQuantity, 0);
  const daily = (await counts.getStockCountReport(original.day)).entries.find(r => r.id === previous.id);
  const products = (await counts.getProductCounts('sync-zero')).entries;
  assert.equal(daily.matchedQuantity, 0);
  assert.equal(products[0].matchedQuantity, 0);
  const { preview } = await counts.previewStockSync(previous.id);
  assert.match(preview.blockedReason, /daha önce eşitlendi/);
  assert.equal((await counts.applyStockSync({ ...preview, blockedReason: null })).success, false);
  assert.equal((await counts.getStockSyncHistory('sync-zero')).entries.length, 1);
  assert.equal(await stock('sync-zero'), 0);
});

test('Geçmiş sekmelerinin eşzamanlı istekleri kendi listelerini ve arama sonuçlarını döndürür', async () => {
  const { GET } = jiti('../app/api/sayim/gecmis/route.ts');
  const request = (params) => GET(new Request('http://localhost/api/sayim/gecmis?' + new URLSearchParams(params)));
  await fixture('history-tab');
  const record = await syncItem('history-tab', 80);
  const responses = await Promise.all([
    request({ view: 'urunler', q: 'history-tab' }),
    request({ view: 'gunler' }),
    request({ view: 'esitlemeler', q: 'history-tab' }),
    request({ view: 'gun', day: record.day }),
    request({ view: 'urunler', q: 'history-tab', offset: 1 }),
  ]);
  const [products, days, syncs, report, next] = await Promise.all(responses.map(async (res) => {
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control'), /no-store/);
    return (await res.json()).entries;
  }));
  assert.deepEqual(products.map((r) => r.id), [record.entryId]);
  assert.ok(days.some((r) => r.day === record.day && r.entryCount > 0));
  assert.deepEqual(syncs.map((r) => r.id), [record.id]);
  assert.ok(report.some((r) => r.id === record.entryId));
  assert.deepEqual(next, []);
  assert.equal((await request({ view: 'gun' })).status, 400);
  assert.equal((await request({ view: 'urunler', offset: -1 })).status, 400);
});

test('Sayım araması açıklama, marka ve stok kodunu birlikte tarar, kamera sadece tam kodu bulur', async () => {
  await db`INSERT INTO items(id, name, description, brand, stock_code, barcode, quantity, sell_price)
           VALUES ('searchItem', 'Koşu ayakkabısı', 'Yağmurluk kumaş, açık yeşil', 'Işık', 'ABC-142', '0123456789123', 123, 456)`;
  const { GET } = jiti('../app/api/sayim/ara/route.ts');
  const response = await GET(new Request('http://localhost/api/sayim/ara?' + new URLSearchParams({ q: 'yesil abc-14 isik' })));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const { items } = await response.json();
  assert.deepEqual(items.map((item) => item.id), ['searchItem']);
  assert.equal(items[0].description, 'Yağmurluk kumaş, açık yeşil');
  assert.ok(!('quantity' in items[0]) && !('sellPrice' in items[0]) && !('buyPrice' in items[0]));
  assert.equal((await counts.searchCountItems('yagmurluk')).items[0].id, 'searchItem');
  assert.equal((await counts.findCountItems('ABC-14')).items.length, 0);
  assert.equal((await counts.findCountItems('yagmurluk')).items.length, 0);
  assert.equal((await counts.findCountItems('123456789123')).items[0].id, 'searchItem');
  assert.equal((await counts.searchCountItems('abc-142')).exactCount, 1);
});

test('Ortak stok kodunda tüm seçenekler listelenir, kısmi eşleşmeler tam kodun arkasında kalır', async () => {
  await db`INSERT INTO items(id, name, description, stock_code, barcode)
           SELECT 'variant-' || n, 'Tişört', 'Beden ' || n, 'T-889', 'b-' || n FROM generate_series(1, 44) n`;
  await db`INSERT INTO items(id, name, stock_code) VALUES ('other-code', 'Atlet', 'T-8890')`;
  const first = await counts.searchCountItems('t-889');
  assert.ok(first.success, first.error);
  assert.ok(first.hasMore);
  assert.equal(first.exactCount, first.items.length);
  const next = await counts.searchCountItems('t-889', first.items.length);
  const all = [...first.items, ...next.items];
  assert.equal(new Set(all.map((item) => item.id)).size, 45);
  assert.equal(all.at(-1).id, 'other-code');
  assert.equal((await counts.findCountItems('T-889', first.items.length)).items.length, 4);
  assert.deepEqual((await counts.searchCountItems('T-889 beden 39')).items.map((item) => item.id), ['variant-39']);
});

test('Sayılmayanlar tüm geçmişe bakar, sıfır ve eski sayımları dışlar, aynı kodlu ürünleri ayırır', async () => {
  await db`INSERT INTO items(id, name, brand, stock_code, barcode, description, quantity)
           SELECT 'unc-' || n, 'Deneme', 'Örnek', 'ORTAK-554', 'barkod-' || n, 'Çizgili mavi', 0
           FROM generate_series(1, 4) n`;
  await db`INSERT INTO stock_counts(id, count_day, item_id, quantity, created_at)
           VALUES ('very-old', '2020-01-01', 'unc-1', 42, '2020-01-01'),
                  ('no-id', '2020-01-01', NULL, 5, '2020-01-01')`;
  const zero = await counts.saveStockCount({ itemId: 'unc-2', quantity: 0 });
  assert.ok(zero.success);
  const { GET } = jiti('../app/api/sayim/gecmis/route.ts');
  const response = await GET(new Request('http://localhost/api/sayim/gecmis?view=sayilmayanlar&q=ortak-554'));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const list = await response.json();
  assert.equal(list.total, 2);
  assert.deepEqual(list.entries.map(item => item.id), ['unc-3','unc-4']);
  assert.ok(list.entries.every(item => !('quantity' in item) && !('sellPrice' in item) && !item.recentCount));
  assert.equal((await counts.getUncountedItems('cizgili ornek barkod-4')).entries[0].id, 'unc-4');
  assert.ok((await counts.saveStockCount({ itemId: 'unc-3', quantity: 7 })).success);
  assert.equal((await counts.getUncountedItems('ortak-554')).total, 1);
  assert.equal(await stock('unc-3'), 0);
  assert.ok((await counts.saveStockCount({ itemId: 'unc-4', quantity: 0 })).success);
  assert.equal((await counts.getUncountedItems('ortak-554')).total, 0);
});

test('Sayılmayanlar listesi kodu olmayanları da kapsar ve sayfalar arasında ürün atlamaz', async () => {
  await db`INSERT INTO items(id, name) SELECT 'unc-page-' || n, 'Kodsuz Test 908' FROM generate_series(1, 61) n`;
  const first = await counts.getUncountedItems('Kodsuz Test 908');
  const second = await counts.getUncountedItems('Kodsuz Test 908', first.entries.length);
  assert.equal(first.total, 61);
  assert.equal(second.total, 61);
  assert.ok(first.hasMore);
  assert.equal(second.hasMore, false);
  assert.equal(new Set([...first.entries, ...second.entries].map(item => item.id)).size, 61);
  const [expected] = await db`SELECT count(*)::int AS n FROM items i LEFT JOIN stock_counts s ON s.item_id=i.id WHERE s.id IS NULL`;
  assert.equal((await counts.getUncountedItems()).total, expected.n);
});

async function batchEntry(day, id, quantity, stockAtCount = 10) {
  await fixture(id, stockAtCount);
  await db`INSERT INTO stock_counts(id,count_day,item_id,item_name,quantity,stock_at_count,created_at)
      SELECT ${id}, ${day}, id, name, ${quantity}, quantity, now() - interval '1 day' FROM items WHERE id=${id}`;
}

test('Gün önizlemesi pasif, uyumlu ve sorunlu kayıtları ayırır. Tekrar sayımda son kayıt, birleşikte ortak kayıt işlenir', async () => {
  const day = '2024-04-01';
  for(const [id,qty] of [['plus',14],['minus',7],['aligned',10],['done',16],['missing',12],['bad',1]]) {
    await batchEntry(day,'batch-'+id,qty);
  }
  await db`UPDATE stock_counts SET additions='[{"day":"2024-04-02","at":"2024-04-02T11:00:00Z","before":10,"quantity":4}]'::jsonb WHERE id='batch-plus'`;
  await db`INSERT INTO stock_counts(id,count_day,item_id,quantity,stock_at_count,created_at)
           VALUES ('batch-earlier',${day},'batch-minus',90,10,now()-interval '2 days')`;
  await db`UPDATE stock_counts SET stock_at_count=NULL WHERE id='batch-missing'`;
  await move('batch-plus','IN',5);
  await move('batch-minus','OUT',2);
  await move('batch-bad','OUT',2);
  assert.ok((await counts.applyStockSync((await counts.previewStockSync('batch-done')).preview)).success);
  const planFor = async (d=day) => (await counts.previewDailySync(d)).plan;
  const pending = async (d=day) => (await counts.getStockCountDays()).days.find(r=>r.day===d).pendingCount;
  const plan=await planFor();
  assert.equal(plan.synced,1);
  assert.equal(plan.aligned,1);
  assert.equal(plan.skipped.length,3);
  assert.equal(await pending(),2);
  assert.equal(await pending('2024-04-02'),1);
  assert.deepEqual(plan.ready.map(r=>[r.entryId,r.before,r.after]),[['batch-minus',8,5],['batch-plus',15,19]]);
  assert.equal((await counts.applyDailySync(day,plan.ready.slice(0,1),'all')).success,false);
  assert.equal((await counts.applyDailySync(day,[plan.ready[0],plan.ready[0]],'selected')).success,false);
  assert.equal((await counts.applyDailySync('2024-04-02',plan.ready,'all')).success,false);
  assert.equal((await counts.applyDailySync(day,plan.ready.slice(0,1),'selected')).applied,1);
  assert.equal(await stock('batch-minus'),5);
  assert.equal(await stock('batch-plus'),15);
  assert.equal(await pending(),1);
  const {ready}=await planFor();
  const pair=await Promise.all([counts.applyDailySync(day,ready,'all'),counts.applyDailySync(day,ready,'all')]);
  assert.equal(pair.filter(r=>r.success).length,1);
  assert.equal(await stock('batch-plus'),19);
  assert.equal(await pending(),0);
  assert.equal(await pending('2024-04-02'),0);
  assert.equal((await planFor()).synced,3);
  assert.equal((await counts.previewStockSync('batch-plus')).preview.blockedReason.includes('eşitlendi'),true);
  const history=(await counts.getStockSyncHistory('batch-plus')).entries;
  assert.equal(history.length,1);
  assert.ok((await counts.undoStockSync((await counts.previewUndoStockSync(history[0].id)).preview)).success);
  assert.equal(await stock('batch-plus'),15);
  assert.equal(await pending(),1);
  assert.equal(await pending('2024-04-02'),1);
});

test('Toplu onayda değişmiş stok, oynanmış değer veya geçmiş yazma hatası tüm işlemi iptal eder', async (t) => {
  const day='2024-04-03';
  await batchEntry(day,'atomic-a',20);
  await batchEntry(day,'atomic-b',0);
  const preview=async()=> (await counts.previewDailySync(day)).plan.ready;
  const stale=await preview();
  await move('atomic-b','IN',2);
  assert.equal((await counts.applyDailySync(day,stale,'all')).success,false);
  const current=await preview();
  assert.equal((await counts.applyDailySync(day,[current[0],{...current[1],after:900}],'all')).success,false);
  await db`ALTER TABLE stock_reconciliations ADD CONSTRAINT batch_failure CHECK (item_id <> 'atomic-b')`;
  const errors=t.mock.method(console,'error',()=>{});
  assert.equal((await counts.applyDailySync(day,current,'all')).success,false);
  assert.match(String(errors.mock.calls[0].arguments[1]),/batch_failure/);
  assert.equal(await stock('atomic-a'),10);
  assert.equal(await stock('atomic-b'),12);
  assert.equal((await counts.getStockSyncHistory('atomic-')).entries.length,0);
  await db`ALTER TABLE stock_reconciliations DROP CONSTRAINT batch_failure`;
  assert.equal((await counts.applyDailySync(day,current,'all')).applied,2);
  assert.equal(await stock('atomic-a'),20);
  assert.equal(await stock('atomic-b'),2);
  assert.equal((await counts.getStockSyncHistory('atomic-')).entries.length,2);
});

test('Sayım farkı eşitleme anını ve alış fiyatını korur, geri alınan işlemi dışlar', async () => {
  await db`INSERT INTO members(id,username,password_hash,admin_role) VALUES ('test','rapor','test','admin')`;
  const day='2024-07-12';
  await batchEntry(day,'fark-001',15);
  await batchEntry(day,'fark-002',6);
  await db`UPDATE items SET buy_price=12.75 WHERE id LIKE 'fark-%'`;
  await move('fark-001','IN',3);
  await move('fark-001','OUT',1);
  const single = await counts.applyStockSync((await counts.previewStockSync('fark-001')).preview);
  assert.ok(single.success);
  assert.ok(!('unitCost' in single.record));
  const { plan } = await counts.previewDailySync(day);
  assert.equal((await counts.applyDailySync(day,plan.ready,'all')).applied,1);
  await db`UPDATE items SET buy_price=20 WHERE id LIKE 'fark-%'`;
  await move('fark-001','OUT',3);
  const { GET }=jiti('../app/api/sayim/gecmis/route.ts');
  const read=(params='')=>GET(new Request('http://localhost/api/sayim/gecmis?view=farklar&q=fark-&'+params));
  const response=await read('order=largest&basis=count&from='+day+'&to='+day);
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control'),/no-store/);
  const {entries,summary}=await response.json();
  assert.deepEqual(entries.map(r=>[r.before,r.after,r.amount]),[[12,17,63.75],[10,6,-51]]);
  assert.equal(entries[0].quantity,15);
  assert.deepEqual(summary,{count:2,products:2,plusCount:1,minusCount:1,plus:5,minus:-4,net:1,
    cost:{plus:63.75,minus:-51,net:12.75,estimated:0,missing:0}});
  assert.equal((await (await read('direction=minus')).json()).summary.net,-4);
  assert.equal((await read('from=2023-01-01&to=2022-01-01')).status,400);
  assert.equal((await (await read('basis=count&to=2024-07-11')).json()).summary.count,0);
  assert.ok((await counts.undoStockSync((await counts.previewUndoStockSync(single.record.id)).preview)).success);
  assert.equal((await counts.getCountDifferences('fark-')).summary.count,1);
  await db`UPDATE stock_reconciliations SET details=details-'unitCost' WHERE item_id='fark-002'`;
  const old=await counts.getCountDifferences('fark-');
  assert.equal(old.summary.cost.estimated,1);
  assert.equal(old.entries[0].amount,-80);
  await db`UPDATE items SET buy_price=0 WHERE id='fark-002'`;
  const missing=await counts.getCountDifferences('fark-');
  assert.equal(missing.summary.cost.missing,1);
  assert.equal(missing.summary.cost.net,null);
  assert.equal(await stock('fark-002'),6);
});

test('Farklar tüm sayfaları toplar, Türkiye saatini ve rapor yetkisini kullanır',async()=>{
  await db`INSERT INTO members(id,username,password_hash,admin_role) VALUES ('test','rapor','test','admin') ON CONFLICT (id) DO NOTHING`;
  await db`INSERT INTO stock_reconciliations (id,count_id,item_id,synced_at,synced_by,details)
    SELECT 'diff'||n,'diff'||n,'prod'||(n%2),'2025-10-30 21:05:00+00','Örnek Şube',
           jsonb_build_object('name','İĞNE özel','before',2,'after',3,'unitCost',3.25,'day','2025-10-01')
    FROM generate_series(1,63) n`;
  const read=(offset=0)=>counts.getCountDifferences('igne ozel',offset,{from:'2025-10-31',to:'2025-10-31'});
  const first=await read();
  assert.equal(first.summary.count,63);
  assert.equal(first.summary.products,2);
  assert.equal(first.summary.cost.net,204.75);
  assert.equal(first.hasMore,true);
  const second=await read(first.entries.length);
  assert.equal(second.summary.net,63);
  assert.equal(second.hasMore,false);
  assert.equal(new Set([...first.entries,...second.entries].map(r=>r.id)).size,63);
  await db`UPDATE members SET menu_routes='["sayim"]' WHERE id='test'`;
  const limited=await read();
  assert.equal(limited.summary.cost,null);
  assert.ok(limited.entries.every(r=>r.unitCost===null && r.amount===null));
  assert.ok((await counts.getStockSyncHistory('igne ozel')).entries.every(r=>!('unitCost' in r)));
  await db`UPDATE members SET menu_routes='["raporlar"]' WHERE id='test'`;
  assert.equal((await read()).error,'forbidden');
  await db`UPDATE members SET menu_routes='[]' WHERE id='test'`;
});

test('Yalnız ana admin yetki verir. Rol kaldırılınca açık oturumda farklar kapanır', async (t) => {
  await db`INSERT INTO members(id,username,password_hash,admin_role)
    VALUES ('primary','primary','test','owner'), ('secondary','secondary','test','admin'), ('ordinary','admin','test','member')`;
  const session = jiti('../lib/session.ts');
  let current = 'ordinary';
  t.mock.method(session, 'requireSession', async () => ({userId:current, username:'admin'}));
  const { GET } = jiti('../app/api/sayim/gecmis/route.ts');
  const report = () => GET(new Request('http://localhost/api/sayim/gecmis?view=farklar'));
  const ordinary = await report();
  assert.equal(ordinary.status,403);
  assert.match(ordinary.headers.get('cache-control'),/no-store/);
  assert.deepEqual((await ordinary.json()).entries,[]);
  assert.equal((await counts.getCountDifferences()).error,'forbidden');
  assert.equal((await counts.getStockCountDays()).success,true);
  assert.equal((await actions.setMemberAdmin('ordinary',true)).success,false);
  assert.equal((await actions.setMemberAdmin('secondary',false)).success,false);
  assert.equal((await actions.deleteMember('primary')).success,false);
  assert.equal((await actions.deleteMember('secondary')).success,false);
  assert.equal((await actions.updateMemberPassword('primary','new-password')).success,false);
  assert.equal((await actions.listMembers()).canManageAdmins,false);
  assert.equal((await actions.getBackupOverview()).error,'forbidden');
  const {POST}=jiti('../app/api/backup/route.ts');
  assert.equal((await POST(new Request('http://localhost/api/backup',{method:'POST'}))).status,403);
  current='secondary';
  assert.equal((await report()).status,200);
  assert.equal((await actions.listMembers()).canManageAdmins,false);
  assert.equal((await actions.setMemberAdmin('ordinary',true)).success,false);
  assert.equal((await actions.setMemberAdmin('primary',false)).success,false);
  current='primary';
  assert.equal((await report()).status,200);
  assert.equal((await actions.listMembers()).canManageAdmins,true);
  assert.equal((await actions.setMemberAdmin('primary',false)).success,false);
  assert.equal((await actions.deleteMember('primary')).success,false);
  assert.equal((await actions.setMemberAdmin('ordinary',true)).success,true);
  assert.equal((await actions.listMembers()).members.find(m=>m.id==='ordinary').adminRole,'admin');
  current='ordinary';
  assert.equal((await report()).status,200);
  assert.equal((await actions.setMemberAdmin('secondary',false)).success,false);
  current='primary';
  assert.equal((await actions.setMemberAdmin('ordinary',false)).success,true);
  current='ordinary';
  assert.equal((await report()).status,403);
  current='removed';
  assert.equal((await report()).status,401);
});
