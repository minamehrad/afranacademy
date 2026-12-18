const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../sync-core.js');
const { F, D, M, mkdb, stu, cls } = require('./helpers.js');

/* سرور جعلی با همان معنای جدول docs: مرتب‌سازی (updated_at,id)، tombstone و بررسی نسخهٔ پایه */
class Server {
  constructor() { this.docs = new Map(); this.tombs = []; this.t = Date.parse('2026-12-17T10:00:00.000Z'); this.fixedTs = null; }
  ts() { return this.fixedTs || new Date(this.t += 1000).toISOString(); }
  seed(id, kind, data, ts) { this.docs.set(id, { id, kind, data: JSON.parse(JSON.stringify(data)), updated_at: ts || this.ts() }); }
  async page(c, limit) {
    const rows = [...this.docs.values()].filter(r => S.cmp({ t: r.updated_at, id: r.id }, c) > 0).sort((a, b) => S.cmp({ t: a.updated_at, id: a.id }, { t: b.updated_at, id: b.id })).slice(0, limit);
    return { data: JSON.parse(JSON.stringify(rows)) };
  }
  async tombPage(c, limit) { return { data: this.tombs.filter(r => S.cmp({ t: r.deleted_at, id: r.id }, c) > 0).sort((a, b) => S.cmp({ t: a.deleted_at, id: a.id }, { t: b.deleted_at, id: b.id })).slice(0, limit) }; }
  async put(rows) {
    const applied = [], conflicts = [];
    for (const r of rows) {
      const ex = this.docs.get(r.id);
      if (ex && r.base !== ex.updated_at && JSON.stringify(ex.data) !== JSON.stringify(r.data)) { conflicts.push(JSON.parse(JSON.stringify(ex))); continue; }
      const ts = this.ts(); this.docs.set(r.id, { id: r.id, kind: r.kind, data: JSON.parse(JSON.stringify(r.data)), updated_at: ts }); applied.push({ id: r.id, updated_at: ts });
    }
    return { applied, conflicts };
  }
  async del(ids) { ids.forEach(id => { if (this.docs.delete(id)) this.tombs.push({ id, deleted_at: this.ts() }); }); return {}; }
}
class Device {
  constructor(server, limit) { this.srv = server; this.docs = {}; this.st = S.newState(); this.limit = limit; }
  ctx() { const d = this; return { st: this.st, remote: this.srv, limit: this.limit, cur: () => this.docs, apply: (id, kind, data) => { d.docs[id] = { kind, data: JSON.parse(JSON.stringify(data)) }; }, drop: id => { delete d.docs[id]; } }; }
  pull() { return S.pull(this.ctx()); }
  push() { return S.push(this.ctx()); }
  set(id, kind, data) { this.docs[id] = { kind, data }; }
  get(id) { return this.docs[id] && this.docs[id].data; }
}

test('مکان‌نمای ترکیبی: صدها ردیف با زمان یکسان در مرز صفحه جا نمی‌افتند', async () => {
  const srv = new Server(), d = new Device(srv, 2);
  srv.fixedTs = '2026-12-17T10:00:00.000Z';
  for (let i = 0; i < 7; i++) srv.seed('p:' + i, 'p', { i }, srv.fixedTs);
  const r = await d.pull();
  assert.equal(Object.keys(d.docs).length, 7);
  assert.equal(r.error, null);
  assert.deepEqual(d.st.cursor, { t: srv.fixedTs, id: 'p:6' });
  /* پول دوباره چیز تازه‌ای نمی‌آورد */
  assert.equal((await d.pull()).applied, 0);
});

test('صفحه‌بندی ۲۵۰۰ سند با صفحهٔ ۱۰۰۰تایی کامل است', async () => {
  const srv = new Server(), d = new Device(srv, 1000);
  for (let i = 0; i < 2500; i++) srv.seed('s:' + String(i).padStart(5, '0'), 's', { i });
  await d.pull();
  assert.equal(Object.keys(d.docs).length, 2500);
});

test('ردیفی که دیرتر commit شده ولی زمان قدیمی‌تر دارد (تراکنش طولانی) از دست نمی‌رود؛ منطق قدیمی (فقط زمان) آن را از دست می‌داد', async () => {
  const srv = new Server(), d = new Device(srv, 100);
  srv.seed('a', 'p', { v: 1 }, '2026-12-17T10:00:10.000Z');
  await d.pull();
  /* ردیف b با زمان ۲ ثانیه قبل‌تر از مکان‌نما بعداً دیده می‌شود */
  srv.seed('b', 'p', { v: 2 }, '2026-12-17T10:00:08.000Z');
  await d.pull();
  assert.deepEqual(d.get('b'), { v: 2 });
  /* مقایسه با منطق قدیمی: gt(updated_at, last) */
  let last = '2026-12-17T10:00:10.000Z';
  const oldRows = [...srv.docs.values()].filter(r => r.updated_at > last);
  assert.equal(oldRows.length, 0, 'منطق قدیمی ردیف b را هرگز نمی‌دید');
});

test('11) دو دستگاه هم‌زمان: پرداخت‌های جدید هر دو حفظ می‌شود و مجموع مالی می‌خواند', async () => {
  const srv = new Server(), A = new Device(srv), B = new Device(srv);
  const db = mkdb({ students: [stu('s1', D.m07)], classes: [cls('C', ['fixed'], 100000, ['s1'])] });
  F.syncDues(db, D.m09);
  A.set('s:s1', 's', db.students[0]); A.set('c:C', 'c', db.classes[0]);
  await A.push(); await B.pull();
  /* هر دو آفلاین پرداخت ثبت می‌کنند */
  const pa = { id: 'pa', sid: 's1', month: M.m07, amount: 40000, date: D.m07, method: 'نقدی' }, pb = { id: 'pb', sid: 's1', month: M.m07, amount: 60000, date: D.m07, method: 'پوز' };
  A.set('p:pa', 'p', pa); B.set('p:pb', 'p', pb);
  await A.push(); await B.push(); await A.pull(); await B.pull(); await A.push();
  assert.deepEqual(Object.keys(A.docs).sort(), Object.keys(B.docs).sort());
  assert.ok(A.docs['p:pa'] && A.docs['p:pb'] && B.docs['p:pa'] && B.docs['p:pb']);
  const merged = mkdb({ students: [A.get('s:s1')], classes: [A.get('c:C')], pay: [A.get('p:pa'), A.get('p:pb')] });
  assert.equal(F.paidIn(merged, 's1', M.m07), 100000);
  assert.equal(F.statement(merged, 's1', D.m09).months.find(r => r.month === M.m07).left, 0);
});

test('11b) ویرایش هم‌زمان یک رکورد: فیلدهای متفاوت ادغام می‌شوند، فیلد مشترک تضاد ثبت می‌شود و هیچ‌چیز بی‌صدا گم نمی‌شود', async () => {
  const srv = new Server(), A = new Device(srv), B = new Device(srv);
  A.set('p:x', 'p', { id: 'x', sid: 's1', month: M.m07, amount: 1000, date: D.m07, note: '' });
  await A.push(); await B.pull();
  A.docs['p:x'].data = Object.assign({}, A.get('p:x'), { amount: 1500 });
  B.docs['p:x'].data = Object.assign({}, B.get('p:x'), { note: 'کارت' });
  await A.push(); await B.pull(); await B.push(); await A.pull();
  assert.equal(A.get('p:x').amount, 1500); assert.equal(A.get('p:x').note, 'کارت');
  assert.deepEqual(A.get('p:x'), B.get('p:x'));
  /* تضاد واقعی روی یک فیلد */
  A.docs['p:x'].data = Object.assign({}, A.get('p:x'), { amount: 2000 });
  B.docs['p:x'].data = Object.assign({}, B.get('p:x'), { amount: 3000 });
  await A.push(); await B.push();
  assert.equal(B.get('p:x').amount, 2000, 'مقدار سرور می‌ماند');
  assert.ok(B.st.conflicts['p:x'] && B.st.conflicts['p:x'].local.amount === 3000, 'مقدار محلی برای بررسی ثبت شد');
});

test('عضویت هم‌زمان هنرجوها در یک کلاس (آرایه) ادغام مجموعه‌ای می‌شود', async () => {
  const srv = new Server(), A = new Device(srv), B = new Device(srv);
  A.set('c:C', 'c', { id: 'C', students: ['s0'] }); await A.push(); await B.pull();
  A.docs['c:C'].data = { id: 'C', students: ['s0', 's1'] }; B.docs['c:C'].data = { id: 'C', students: ['s0', 's2'] };
  await A.push(); await B.push(); await A.pull();
  assert.deepEqual(A.get('c:C').students.sort(), ['s0', 's1', 's2']);
  assert.deepEqual(B.get('c:C').students.sort(), ['s0', 's1', 's2']);
});

test('حضور و غیاب هم‌زمان استاد (پورتال) و مدیر برای هنرجوهای مختلف هر دو می‌ماند', async () => {
  const srv = new Server(), A = new Device(srv), B = new Device(srv);
  A.set('a:d_C', 'a', { date: 'd', cid: 'C', r: { s1: 'p' } }); await A.push(); await B.pull();
  A.docs['a:d_C'].data = { date: 'd', cid: 'C', r: { s1: 'p', s2: 'a' } };
  /* استاد از پورتال s3 را روی سرور ثبت می‌کند */
  const ex = srv.docs.get('a:d_C'); srv.docs.set('a:d_C', Object.assign({}, ex, { data: { date: 'd', cid: 'C', r: { s1: 'p', s3: 'l' } }, updated_at: srv.ts() }));
  await A.push();
  assert.deepEqual(A.get('a:d_C').r, { s1: 'p', s2: 'a', s3: 'l' });
  assert.deepEqual(srv.docs.get('a:d_C').data.r, { s1: 'p', s2: 'a', s3: 'l' });
});

test('حذف: دستگاه بدون تغییر حذف را می‌گیرد؛ دستگاهی که همان سند را ویرایش کرده، ویرایشش حفظ و ثبت تضاد می‌شود', async () => {
  const srv = new Server(), A = new Device(srv), B = new Device(srv), C = new Device(srv);
  A.set('p:1', 'p', { id: '1', amount: 100 }); A.set('p:2', 'p', { id: '2', amount: 200 });
  await A.push(); await B.pull(); await C.pull();
  delete A.docs['p:1']; delete A.docs['p:2'];
  B.docs['p:2'].data = { id: '2', amount: 250 }; /* B سند ۲ را ویرایش کرده، هنوز نفرستاده */
  await A.push();
  await B.pull(); await C.pull();
  assert.equal(B.docs['p:1'], undefined); assert.equal(C.docs['p:1'], undefined);
  assert.equal(C.docs['p:2'], undefined);
  assert.deepEqual(B.get('p:2'), { id: '2', amount: 250 }, 'ویرایش محلی حذف نشد');
  assert.equal(B.st.conflicts['p:2'].why, 'edit-vs-delete');
  await B.push();
  assert.deepEqual(srv.docs.get('p:2').data, { id: '2', amount: 250 }, 'سند دوباره ساخته شد');
});

test('حذف ناقص محلی (ارسال‌نشده) روی تغییر تازهٔ سرور غلبه نمی‌کند', async () => {
  const srv = new Server(), A = new Device(srv), B = new Device(srv);
  A.set('p:1', 'p', { id: '1', amount: 100 }); await A.push(); await B.pull();
  delete B.docs['p:1'];                                   /* B حذف کرد ولی هنوز آنلاین نشده */
  A.docs['p:1'].data = { id: '1', amount: 111 }; await A.push();
  await B.pull();
  assert.deepEqual(B.get('p:1'), { id: '1', amount: 111 });
  assert.equal(B.st.conflicts['p:1'].why, 'delete-vs-edit');
});

test('فهرست خالی ids (مشکل نشست) باعث پاک‌شدن داده‌ی دستگاه نمی‌شود (حالت بدون tombstone)', async () => {
  const srv = new Server(), A = new Device(srv);
  for (let i = 0; i < 6; i++) A.set('p:' + i, 'p', { i });
  await A.push();
  const remote = { page: async () => ({ data: [] }), ids: async () => ({ data: [] }) };
  const ctx = A.ctx(); ctx.remote = remote;
  await S.pull(ctx);
  assert.equal(Object.keys(A.docs).length, 6);
});

test('filter: عبارت PostgREST برای مکان‌نمای ترکیبی', () => {
  assert.equal(S.filter({ t: '2026-12-17T10:00:00.000Z', id: 'p:6' }), 'updated_at.gt.2026-12-17T10:00:00.000Z,and(updated_at.eq.2026-12-17T10:00:00.000Z,id.gt.p:6)');
  assert.equal(S.filter({ t: 'x', id: 'a,b)(' }).includes('id.gt.ab'), true);
});

test('وضعیت قدیمی (فقط st.last) به مکان‌نمای ترکیبی ارتقا می‌یابد', () => {
  const st = S.upgradeState({ snap: { a: '1' }, last: '2026-12-17T10:00:00Z' });
  assert.deepEqual(st.cursor, { t: '2026-12-17T10:00:00Z', id: '' });
  assert.deepEqual(st.tcursor, S.EPOCH);
});
