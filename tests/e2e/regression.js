/* آزمون رگرسیون: همان داده‌ی قدیمی را یک بار با موتور اصلی (tests/fixtures/index.legacy.html) و یک بار با موتور جدید اجرا می‌کند
   و بدهی هر هنرجو و شهریهٔ هر ماه را مقایسه می‌کند؛ باید برای داده‌های موجود تغییری نکند. */
const { chromium } = require('playwright');
const path = require('path');
const legacy = 'file://' + path.resolve(__dirname, '../fixtures/index.legacy.html');
const current = 'file://' + path.resolve(__dirname, '../../index.html');
const T = '2026-12-17T10:00:00';

const teachers = [{ id: 'mina', name: 'مینا', share: 's', active: true, subjects: [] }, { id: 'a', name: 'آیدا', share: 'r', active: true, subjects: [] }, { id: 'r', name: 'ریحانه', share: '5', active: true, subjects: [] }];
const classes = [
  { id: 'c1', name: 'طراحی', subject: 'طراحی', days: [1, 3], teachers: ['mina'], fee: 800000, students: [], active: true },
  { id: 'c2', name: 'نقاشی', subject: 'نقاشی', days: [2], teachers: ['a'], fee: 600000, students: [], active: true },
  { id: 'c3', name: 'ترکیبی', subject: 'طراحی', days: [4], teachers: ['mina', 'a'], fee: 400000, students: [], active: true }
];
const mk = (i, created, cl, extra) => Object.assign({ id: 's' + i, first: 'هنرجو' + i, last: 'ن', created, active: true, fee: 0, discount: 0, sessions: [] }, extra || {});
const students = [
  mk(1, '2026-03-25', ['c1']), mk(2, '2026-06-25', ['c1', 'c2']), mk(3, '2026-09-25', ['c2']), mk(4, '2026-12-01', ['c1']),
  mk(5, '2026-05-25', ['c3'], { discount: 100000 }), mk(6, '2026-08-25', ['c1'], { sessions: [{ cid: 'c1', days: [1] }] }),
  mk(7, '2026-04-25', [], { fee: 500000 }), mk(8, '2026-07-25', ['c2', 'c3'], { active: false }), mk(9, '2026-10-25', ['c1'])
];
const attach = { s1: ['c1'], s2: ['c1', 'c2'], s3: ['c2'], s4: ['c1'], s5: ['c3'], s6: ['c1'], s7: [], s8: ['c2', 'c3'], s9: ['c1'] };
classes.forEach(c => { c.students = Object.keys(attach).filter(s => attach[s].includes(c.id)); });
const pay = [
  { id: 'p1', sid: 's1', month: '1405-01', amount: 1600000, date: '2026-04-05', method: 'نقدی', due: 1600000 },
  { id: 'p2', sid: 's1', month: '1405-05', amount: 800000, date: '2026-08-06', method: 'پوز' },
  { id: 'p3', sid: 's2', month: '1405-04', amount: 1400000, date: '2026-07-01', method: 'نقدی', due: 1400000 },
  { id: 'p4', sid: 's2', month: '1405-06', amount: 500000, date: '2026-09-02', method: 'نقدی' },
  { id: 'p5', sid: 's3', month: '1405-07', amount: 600000, date: '2026-10-02', method: 'نقدی' },
  { id: 'p6', sid: 's5', month: '1405-09', amount: 300000, date: '2026-12-02', method: 'کارت به کارت' },
  { id: 'p7', sid: 's7', month: '1405-05', amount: 500000, date: '2026-08-02', method: 'نقدی' }
];
const seed = { teachers, classes, students, pay, dues: [{ id: 's2_1405-05', sid: 's2', month: '1405-05', amount: 0, fixed: true, off: true }] };

async function load(url, db) {
  const ctx = await (await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined })).newContext({ locale: 'fa-IR' });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', e => { if (!/supabase|ServiceWorker/.test(e.message)) errs.push(e.message); });
  await page.route(/^https?:/, r => r.abort());
  await page.clock.install({ time: new Date(T) });
  await page.addInitScript(s => { if (!sessionStorage.getItem('__s')) { localStorage.setItem('afran-manager-v3', JSON.stringify(s)); sessionStorage.setItem('__s', '1'); } }, db);
  await page.goto(url); await page.waitForTimeout(500);
  return { page, errs, browser: ctx.browser() };
}
(async () => {
  const L = await load(legacy, seed);
  const legacyDb = await L.page.evaluate(() => JSON.parse(JSON.stringify(db)));      // پس از syncDues قدیمی
  const legacyOut = await L.page.evaluate(() => db.students.map(s => { const first = firstM(s), cur = jym(today), m = []; for (let j = first; j && j <= cur; j = nextJ(j)) m.push([j, dueFor(s, j), paidIn(s.id, j)]); return { id: s.id, debt: debt(s), months: m }; }));
  const N = await load(current, legacyDb);                                           // همان داده‌ی (قدیمیِ) ذخیره‌شده
  const newOut = await N.page.evaluate(() => db.students.map(s => { const st = Fin.statement(db, s.id, today); return { id: s.id, debt: st.debt, months: st.months.map(r => [r.month, r.due, r.paid]) }; }));
  let diffs = 0;
  legacyOut.forEach((a, i) => {
    const b = newOut.find(x => x.id === a.id);
    const aM = JSON.stringify(a.months.filter(r => r[1] || r[2])), bM = JSON.stringify(b.months.filter(r => r[1] || r[2]));
    const same = a.debt === b.debt && aM === bM;
    if (!same) diffs++;
    console.log((same ? 'SAME ' : 'DIFF ') + a.id + '  legacy debt=' + a.debt + '  new debt=' + b.debt + (same ? '' : '\n   legacy months: ' + aM + '\n   new months:    ' + bM));
  });
  const tot = (o) => o.reduce((x, y) => x + y.debt, 0);
  console.log('total debt legacy=' + tot(legacyOut) + ' new=' + tot(newOut));
  /* همان داده بدون ثبت‌نام‌های جدید: رکوردهای قدیمی حفظ شده؟ */
  const preserved = await N.page.evaluate(old => old.dues.every(r => { const n = db.dues.find(x => x.id === r.id); return n && n.amount === r.amount; }), legacyDb);
  console.log('legacy dues preserved unchanged: ' + preserved);
  const errs = [...L.errs, ...N.errs]; if (errs.length) console.log('PAGE ERRORS', errs);
  await L.browser.close(); await N.browser.close();
  process.exit(diffs || !preserved || errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
