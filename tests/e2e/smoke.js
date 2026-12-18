/* دودآزمون مرورگری: برنامهٔ واقعی با داده‌ی نمونه، رفتن به همهٔ تب‌های مالی، و ثبت پرداخت/ادغام/بازیابی.
   اجرا:  NODE_PATH=<مسیر playwright> node tests/e2e/smoke.js */
const { chromium } = require('playwright');
const path = require('path');
const url = 'file://' + path.resolve(__dirname, '../../index.html');
const seed = {
  teachers: [
    { id: 'mina', name: 'مینا فرجی', share: 's', active: true, subjects: [] },
    { id: 't2', name: 'آیدا', share: 'r', active: true, subjects: [] },
    { id: 't3', name: 'ریحانه', share: '5', active: true, subjects: [] },
    { id: 't4', name: 'حقوق‌بگیر', share: 's', active: true, subjects: [] }
  ],
  classes: [
    { id: 'cA', name: 'طراحی ۱', subject: 'طراحی', days: [1], teachers: ['mina'], fee: 1000000, students: ['s1', 's2'], active: true },
    { id: 'cB', name: 'نقاشی ۱', subject: 'نقاشی', days: [3], teachers: ['t2'], fee: 600000, students: ['s1'], active: true },
    { id: 'cC', name: 'مشارکتی', subject: 'نقاشی', days: [4], teachers: ['t3'], fee: 0, students: [], active: true },
    { id: 'cD', name: 'حقوق‌بگیر', subject: 'طراحی', days: [2], teachers: ['t4'], fee: 500000, students: ['s2'], active: true }
  ],
  students: [
    { id: 's1', first: 'سارا', last: 'احمدی', created: '2026-09-25', active: true },
    { id: 's2', first: 'نیلوفر', last: 'کریمی', created: '2026-10-25', active: true },
    { id: 's2b', first: 'نیلوفر', last: 'کریمی', created: '2026-12-01', active: true }
  ],
  pay: [
    { id: 'p1', sid: 's1', month: '1405-07', amount: 1600000, date: '2026-09-27', method: 'نقدی' },
    { id: 'p2', sid: 's2', month: '1405-08', amount: 700000, date: '2026-11-02', method: 'پوز' }
  ],
  shares: [{ id: 'sh1', teacher: 't3', month: '1405-09', amount: 2000000, date: '2026-12-10' }],
  expenses: [{ id: 'e1', category: 'اجاره', title: 'مغازه', amount: 500000, date: '2026-12-05', month: '1405-09' }],
  salaries: [{ id: 'sa1', teacher: 't4', month: '1405-08', amount: 300000, date: '2026-11-30' }]
};
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined });
  const ctx = await browser.newContext({ locale: 'fa-IR' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => { if (!/supabase is not defined/.test(e.message)) errors.push('pageerror: ' + e.message); }); /* CDN عمداً مسدود است */
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.route(/^https?:/, r => r.abort());
  await page.clock.install({ time: new Date('2026-12-17T10:00:00') });
  await page.addInitScript(s => { if (!sessionStorage.getItem('__seeded')) { localStorage.setItem('afran-manager-v3', JSON.stringify(s)); sessionStorage.setItem('__seeded', '1'); } }, seed);
  await page.goto(url);
  const text = async () => (await page.locator('#view').innerText());
  const results = [];
  const check = (name, ok, info) => { results.push({ name, ok: !!ok, info }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : '')); };
  for (const t of ['dash', 'pay', 'fin', 'rep', 'stu', 'cls', 'mgmt', 'week', 'set']) {
    await page.evaluate(t => go(t), t);
    const tx = await text();
    check('render ' + t, tx.length > 20 && !/render error/i.test(tx), tx.slice(0, 40).replace(/\n/g, ' '));
  }
  /* دفتر مالی در برنامه با موتور مرکزی */
  const rep = await page.evaluate(() => { const R = Fin.fullReport(db, [jym(today)], today); return { total: R.cash.totalCash, checks: R.checks.ok, rc: R.receivables.total, nowM: jym(today) }; });
  check('fullReport reconciles in app', rep.checks, JSON.stringify(rep));
  /* همان منبع برای پورتال و مدیر */
  const same = await page.evaluate(() => { const a = Fin.statement(db, 's1', today); return a.months.length > 0; });
  check('statement available', same);
  /* ثبت پرداخت نامعتبر در UI رد می‌شود */
  const bad = await page.evaluate(() => Fin.addTx(db, 'pay', { sid: 's1', month: jym(today), amount: -10, date: today }).ok);
  check('negative payment rejected', bad === false);
  /* ادغام s2b در s2 */
  const merged = await page.evaluate(() => { const before = db.students.length; const r = Fin.mergeStudents(db, 's2b', 's2', today); save(); return { ok: r.ok, before, after: db.students.length, debt: debt(findS('s2')) }; });
  check('merge works in app', merged.ok && merged.after === merged.before - 1, JSON.stringify(merged));
  /* پس از ذخیره، صفحه‌ی مالی دوباره رندر می‌شود */
  await page.evaluate(() => go('fin'));
  const finTxt = await text();
  check('fin view shows reconcile note', /جمع سهم‌ها با درآمد کل برابر است/.test(finTxt));
  check('fin view shows rental share', /سهم استادهای اجاره‌ای/.test(finTxt));
  /* بازیابی: فایل با مبلغ منفی رد می‌شود */
  const vb = await page.evaluate(() => Fin.validateBackup({ students: [], classes: [], pay: [{ id: 'x', sid: 'q', month: '1405-01', amount: -1, date: '2026-01-01' }] }).ok);
  check('bad backup rejected', vb === false);
  /* ---- مودال‌های بازنویسی‌شده: ثبت پرداخت/هزینه/حقوق از طریق فرم واقعی ---- */
  const submit = async (open, vals) => {
    await page.evaluate(open);
    for (const [k, v] of Object.entries(vals)) await page.evaluate(([k, v]) => { const el = document.querySelector('.modal [name="' + k + '"]'); if (el) el.value = v; }, [k, v]);
    await page.evaluate(() => document.querySelector('.modal form').requestSubmit());
    await page.waitForTimeout(150);
    return page.evaluate(() => ({ open: !!document.querySelector('.modal'), toast: (document.querySelector('.toast') || {}).textContent || '' }));
  };
  const closeModal = () => page.evaluate(() => { const m = document.querySelector('.mbg'); if (m) m.remove(); });
  const cnt = k => page.evaluate(k => db[k].length, k);
  let n0 = await cnt('pay'), r;
  r = await submit(() => payModal('s1', null, jym(today)), { amount: '' });
  check('UI payment with empty amount is rejected (modal stays open)', r.open && (await cnt('pay')) === n0, r.toast); await closeModal();
  r = await submit(() => payModal('s1', null, jym(today)), { amount: '-5' });
  check('UI cannot produce a negative payment (field keeps digits only)', (await page.evaluate(() => db.pay.every(p => p.amount > 0))), 'saved=' + (await page.evaluate(() => db.pay.map(p => p.amount).join(',')))); await closeModal();
  n0 = await cnt('pay');
  r = await submit(() => payModal('s1', null, jym(today)), { amount: '250,000' });
  check('UI payment with 250,000 is accepted', !r.open && (await cnt('pay')) === n0 + 1 && (await page.evaluate(() => db.pay[db.pay.length - 1].amount)) === 250000, r.toast);
  r = await submit(() => payModal('s1', null, jym(today)), { amount: '250000' });
  check('UI double-submit of the same payment is rejected as duplicate', r.open && (await cnt('pay')) === n0 + 1, r.toast); await closeModal();
  const hasAt = await page.evaluate(() => !!db.pay[db.pay.length - 1].at && !!db.pay[db.pay.length - 1].id);
  check('new payment has unique id and creation timestamp', hasAt);
  let e0 = await page.evaluate(() => db.expenses.length);
  r = await submit(() => expModal(), { title: 'برق', amount: '120000' });
  check('UI expense saved', !r.open && (await page.evaluate(() => db.expenses.length)) === e0 + 1);
  r = await submit(() => expModal(), { title: 'y', amount: '' });
  check('UI expense with empty amount rejected', r.open); await closeModal();
  let s0 = await page.evaluate(() => db.salaries.length);
  r = await submit(() => salModal(), { teacher: 't4', amount: '5000000' });
  check('UI salary saved', !r.open && (await page.evaluate(() => db.salaries.length)) === s0 + 1);
  /* حقوق توافقی از پروفایل استاد: فقط از ماه جاری */
  const plan = await page.evaluate(() => { const t = db.teachers.find(x => x.id === 't4'); Fin.setSalaryPlan(t, jym(today), 6000000); return Fin.agreedSalary(t, Fin.prevJ(jym(today))) + '|' + Fin.agreedSalary(t, jym(today)); });
  check('salary plan applies from current month only', plan === '0|6000000', plan);
  /* ---- خروجی‌های Excel با XLSX جعلی (کتابخانهٔ واقعی از CDN می‌آید): فقط اجرای بدون خطا و محتوای ردیف‌های مالی ---- */
  const xl = await page.evaluate(() => {
    const sheets = {}; window.XLSX = { utils: { book_new: () => ({}), aoa_to_sheet: r => r, book_append_sheet: (wb, sh, name) => { sheets[name] = sh; } }, writeFile: () => {} };
    let err = '';
    try { dlXlsx(); dlXlsxMonth(jym(today)); } catch (e) { err = String(e && e.stack || e); }
    return { err, names: Object.keys(sheets), flat: JSON.stringify(sheets).slice(0, 4000) };
  });
  check('Excel exports run without errors', !xl.err, xl.err.slice(0, 200) + ' sheets=' + xl.names.length);
  check('Excel monthly summary includes net cash result and receivables rows', /نتیجه خالص نقدی/.test(xl.flat) && /مطالبات شهریه/.test(xl.flat));
  /* ---- رکوردهای قدیمی: بدون id و با مبلغ رشته‌ای ---- */
  const legacyFill = await page.evaluate(() => { const o = fill({ students: [], classes: [], pay: [{ sid: 's1', month: '1405-07', amount: '1500', date: '2026-09-01' }], expenses: [{ date: '2026-09-01', amount: '20', title: 'x', category: 'سایر' }] }); return { id: o.pay[0].id, amt: o.pay[0].amount, eid: o.expenses[0].id, eamt: o.expenses[0].amount }; });
  check('legacy records without id / with string amounts are normalized by fill()', legacyFill.id && legacyFill.amt === 1500 && legacyFill.eid && legacyFill.eamt === 20, JSON.stringify(legacyFill));
  await page.screenshot({ path: '/tmp/fin.png', fullPage: false });
  const failed = results.filter(r => !r.ok);
  if (errors.length) console.log('PAGE ERRORS:\n' + errors.join('\n'));
  console.log(`\n${results.length - failed.length}/${results.length} passed, ${errors.length} page errors`);
  await browser.close();
  process.exit(failed.length || errors.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
