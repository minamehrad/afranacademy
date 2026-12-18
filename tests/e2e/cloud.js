/* تست مرورگری مسیر ابری: cloud.js واقعی + Supabase جعلی با همان معنای مهاجرت‌های SQL
   (مکان‌نمای ترکیبی، afran_put_docs با کنترل نسخه، tombstone) + پورتال هنرجو/استاد.
   اجرا:  NODE_PATH=/opt/npm-tools/node_modules CHROME_BIN=<chrome> node tests/e2e/cloud.js */
const { chromium } = require('playwright');
const path = require('path');
const url = 'file://' + path.resolve(__dirname, '../../index.html');

const FAKE = `
(() => {
  const srv = window.__srv = { docs: new Map(), tombs: [], t: Date.parse('2026-12-17T09:00:00Z'), tombTable: true, putRpc: true, calls: [], fixedTs: null, portal: null };
  const tick = () => srv.fixedTs || new Date(srv.t += 1000).toISOString();
  srv.seed = (id, kind, data, ts) => srv.docs.set(id, { id, kind, data: JSON.parse(JSON.stringify(data)), updated_at: ts || tick() });
  srv.remove = (id, withTomb) => { if (srv.docs.delete(id) && withTomb) srv.tombs.push({ id, deleted_at: tick() }); };
  const parseOr = s => { const m = /^(\\w+)\\.gt\\.(.+?),and\\(\\1\\.eq\\.(.+?),id\\.gt\\.(.*)\\)$/.exec(s); if (!m) throw new Error('bad or: ' + s); return { col: m[1], t: m[2], id: m[4] }; };
  const after = (row, col, c) => row[col] > c.t || (row[col] === c.t && row.id > c.id);
  class Q {
    constructor(t) { this.t = t; this.mode = 'select'; }
    select(c) { this.cols = c; return this; } or(s) { this.orS = s; return this; } in(c, v) { this.inV = v; return this; }
    order(c) { (this.ord = this.ord || []).push(c); return this; } limit(n) { this.lim = n; return this; } range(a, b) { this.rng = [a, b]; return this; }
    delete() { this.mode = 'delete'; return this; } upsert(r) { this.mode = 'upsert'; this.rows = r; return this; }
    then(res, rej) { return this.exec().then(res, rej); }
    async exec() {
      srv.calls.push(this.t + ':' + this.mode);
      if (this.t === 'docs_tombstones') {
        if (!srv.tombTable) return { error: { code: '42P01', message: 'relation "docs_tombstones" does not exist' } };
        const c = parseOr(this.orS); let rows = srv.tombs.filter(r => after(r, 'deleted_at', c)).sort((a, b) => a.deleted_at < b.deleted_at ? -1 : a.deleted_at > b.deleted_at ? 1 : a.id < b.id ? -1 : 1);
        return { data: rows.slice(0, this.lim || 1000), error: null };
      }
      if (this.mode === 'delete') { (this.inV || []).forEach(id => srv.remove(id, srv.tombTable)); return { error: null }; }
      if (this.mode === 'upsert') { this.rows.forEach(r => srv.docs.set(r.id, { id: r.id, kind: r.kind, data: JSON.parse(JSON.stringify(r.data)), updated_at: tick() })); return { error: null }; }
      let rows = [...srv.docs.values()];
      if (this.orS) { const c = parseOr(this.orS); rows = rows.filter(r => after(r, c.col, c)); }
      if (this.inV) rows = rows.filter(r => this.inV.includes(r.id));
      rows.sort((a, b) => this.ord && this.ord[0] === 'id' ? (a.id < b.id ? -1 : 1) : (a.updated_at < b.updated_at ? -1 : a.updated_at > b.updated_at ? 1 : a.id < b.id ? -1 : 1));
      if (this.rng) rows = rows.slice(this.rng[0], this.rng[1] + 1); else if (this.lim) rows = rows.slice(0, this.lim);
      rows = rows.map(r => this.cols === 'id' ? { id: r.id } : this.cols === 'id,updated_at' ? { id: r.id, updated_at: r.updated_at } : JSON.parse(JSON.stringify(r)));
      return { data: rows, error: null };
    }
  }
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }), signInWithPassword: async () => ({ error: null }), signOut: async () => ({}) },
    from: t => new Q(t),
    rpc: async (fn, args) => {
      srv.calls.push('rpc:' + fn);
      if (fn === 'afran_put_docs') {
        if (!srv.putRpc) return { error: { code: 'PGRST202', message: 'Could not find the function public.afran_put_docs' } };
        const applied = [], conflicts = [];
        for (const r of args.p_rows) {
          const ex = srv.docs.get(r.id), base = r.base || null;
          if (ex && JSON.stringify(ex.data) === JSON.stringify(r.data)) applied.push({ id: ex.id, updated_at: ex.updated_at });
          else if (ex && (base === null || ex.updated_at !== base)) conflicts.push(JSON.parse(JSON.stringify(ex)));
          else { const ts = tick(); srv.docs.set(r.id, { id: r.id, kind: r.kind, data: JSON.parse(JSON.stringify(r.data)), updated_at: ts }); applied.push({ id: r.id, updated_at: ts }); }
        }
        return { data: { applied, conflicts }, error: null };
      }
      return { data: srv.portal, error: null };
    }
  };
  window.supabase = { createClient: () => client };
})();`;

const seed = {
  teachers: [{ id: 'mina', name: 'مینا فرجی', share: 's', active: true, subjects: [] }, { id: 't2', name: 'آیدا', share: 'r', active: true, subjects: [] }],
  classes: [{ id: 'cA', name: 'طراحی ۱', subject: 'طراحی', days: [1], teachers: ['mina'], fee: 1000000, students: ['s1'], active: true }],
  students: [{ id: 's1', first: 'سارا', last: 'احمدی', created: '2026-09-25', active: true }],
  pay: [{ id: 'p1', sid: 's1', month: '1405-07', amount: 1000000, date: '2026-09-27', method: 'نقدی', note: '' }, { id: 'p2', sid: 's1', month: '1405-08', amount: 400000, date: '2026-11-02', method: 'پوز', note: '' }]
};

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined });
  const results = []; const errors = [];
  const check = (n, ok, info) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (info ? ' — ' + info : '')); };
  async function open(localDb) {
    const ctx = await browser.newContext({ locale: 'fa-IR' }), page = await ctx.newPage();
    page.on('pageerror', e => { if (!/ServiceWorker/.test(e.message)) errors.push(e.message); });
    page.on('dialog', d => d.accept());
    await page.route(/^https?:/, r => r.abort());
    await page.addInitScript(FAKE);
    if (localDb) await page.addInitScript(s => { if (!sessionStorage.getItem('__s')) { localStorage.setItem('afran-manager-v3', JSON.stringify(s)); sessionStorage.setItem('__s', '1'); } }, localDb);
    return { page, ctx };
  }
  /* همهٔ تست‌ها یک «سرور» می‌خواهند؛ هر صفحه سرور خودش را دارد، پس سرور را از طریق window.__srv همان صفحه می‌سازیم */

  /* --- S1: صفحه‌بندی ۲۳۰۰ سند + مکان‌نما --- */
  {
    const { page } = await open(null);
    await page.addInitScript(() => { const s = window.__srv; for (let i = 0; i < 2300; i++) s.seed('p:' + String(i).padStart(5, '0'), 'p', { id: String(i).padStart(5, '0'), sid: 'x', month: '1405-09', amount: 1000, date: '2026-12-01' }, i < 1500 ? '2026-12-17T09:30:00.000Z' : undefined); });
    await page.goto(url); await page.waitForTimeout(800);
    await page.evaluate(() => doPull()); 
    const r = await page.evaluate(() => ({ n: db.pay.length, cur: st.cursor }));
    check('S1 pull of 2300 docs (1500 share one timestamp) is complete', r.n === 2300, JSON.stringify(r));
    await page.evaluate(() => doPull());
    const again = await page.evaluate(() => ({ n: db.pay.length, calls: window.__srv.calls.filter(c => c === 'docs:select').length }));
    check('S1 second pull keeps count', again.n === 2300);
  }

  /* --- S2: push با RPC، ادغام و تضاد --- */
  {
    const { page } = await open(seed);
    await page.goto(url); await page.waitForTimeout(800);
    await page.evaluate(() => doPush());
    let r = await page.evaluate(() => ({ docs: window.__srv.docs.size, rpc: window.__srv.calls.includes('rpc:afran_put_docs'), pending: pending() }));
    check('S2 initial push goes through afran_put_docs', r.rpc && r.pending === 0, JSON.stringify(r));
    /* دستگاه دیگر note را روی سرور عوض می‌کند، این دستگاه amount را */
    await page.evaluate(() => { const s = window.__srv, d = s.docs.get('p:p2'); s.docs.set('p:p2', Object.assign({}, d, { data: Object.assign({}, d.data, { note: 'کارت بانک' }), updated_at: new Date(s.t += 1000).toISOString() })); });
    await page.evaluate(() => { db.pay.find(p => p.id === 'p2').amount = 450000; });
    await page.evaluate(() => doPush());
    r = await page.evaluate(() => ({ local: db.pay.find(p => p.id === 'p2'), srv: window.__srv.docs.get('p:p2').data, conf: Object.keys(st.conflicts).length }));
    check('S2 different fields merge: both edits survive on server and locally', r.srv.amount === 450000 && r.srv.note === 'کارت بانک' && r.local.note === 'کارت بانک' && r.conf === 0, JSON.stringify(r.srv));
    /* هر دو یک فیلد را متفاوت ویرایش می‌کنند */
    await page.evaluate(() => { const s = window.__srv, d = s.docs.get('p:p2'); s.docs.set('p:p2', Object.assign({}, d, { data: Object.assign({}, d.data, { amount: 500000 }), updated_at: new Date(s.t += 1000).toISOString() })); });
    await page.evaluate(() => { db.pay.find(p => p.id === 'p2').amount = 470000; });
    await page.evaluate(() => doPush());
    r = await page.evaluate(() => ({ srv: window.__srv.docs.get('p:p2').data.amount, loc: db.pay.find(p => p.id === 'p2').amount, conf: Object.keys(st.conflicts), badge: (document.getElementById('sy') || {}).textContent }));
    check('S2 same-field conflict: server wins, conflict recorded & shown', r.srv === 500000 && r.loc === 500000 && r.conf.length === 1 && /تضاد/.test(r.badge || ''), JSON.stringify(r));
  }

  /* --- S3: حذف با tombstone و بدون آن --- */
  {
    const { page } = await open(seed);
    await page.goto(url); await page.waitForTimeout(800);
    await page.evaluate(() => doPush());
    await page.evaluate(() => { window.__srv.remove('p:p2', true); });
    await page.evaluate(() => doPull());
    let r = await page.evaluate(() => db.pay.map(p => p.id));
    check('S3 tombstone deletion reaches this device', JSON.stringify(r) === '["p1"]', JSON.stringify(r));
    /* سرور بدون جدول tombstone (مهاجرت اجرا نشده) → تور ایمنی فهرست شناسه‌ها */
    await page.evaluate(() => { window.__srv.tombTable = false; });
    await page.evaluate(() => { db.pay.push({ id: 'p3', sid: 's1', month: '1405-09', amount: 5, date: '2026-12-10', method: 'نقدی', note: '' }); return doPush(); });
    await page.evaluate(() => { window.__srv.remove('p:p3', false); });
    await page.evaluate(() => doPull());
    r = await page.evaluate(() => db.pay.map(p => p.id));
    check('S3 fallback (no tombstone table) still propagates deletion', JSON.stringify(r) === '["p1"]', JSON.stringify(r));
  }

  /* --- S4: بدون RPC (مهاجرت اجرا نشده) رفتار قبلی کار می‌کند --- */
  {
    const { page } = await open(seed);
    await page.addInitScript(() => { window.__srv.putRpc = false; });
    await page.goto(url); await page.waitForTimeout(800);
    await page.evaluate(() => doPush());
    const r = await page.evaluate(() => ({ n: window.__srv.docs.size, pend: pending(), has: window.__srv.docs.has('p:p1') }));
    check('S4 legacy upsert fallback when migration 001 is missing', r.has && r.pend === 0, JSON.stringify(r));
  }

  /* --- S5: پورتال هنرجو با همان موتور مالی؛ بیش از ۳۶ ماه --- */
  {
    const { page } = await open(seed);
    await page.goto(url); await page.waitForTimeout(800);
    const out = await page.evaluate(() => {
      const created = '2021-03-25';              // ~ ۵ سال پیش
      const mdb = { students: [{ id: 'sp', created, active: true, fee: 0, discount: 0, sessions: [] }], classes: [{ id: 'cc', subject: 'طراحی', fee: 100000, days: [1], teachers: ['mina'], students: ['sp'], mem: {} }], teachers: [{ id: 'mina', share: 's' }], dues: [], pay: [], shares: [], salaries: [], expenses: [], works: [], att: {} };
      Fin.syncDues(mdb, today);
      const months = Fin.statement(mdb, 'sp', today).months.map(m => m.month);
      mdb.pay.push({ id: 'pp1', sid: 'sp', month: months[0], amount: 100000, date: created, method: 'نقدی' });
      const mgr = Fin.statement(mdb, 'sp', today);
      portalRole = 's';
      portalData = { ok: true, id: 'sp', name: 'تست', fee: '0', discount: '0', created, active: true, sessions: [], teachers: [{ id: 'mina', share: 's' }],
        classes: [{ id: 'cc', name: 'کلاس', subject: 'طراحی', teacher: 'مینا', teachers: ['mina'], fee: 100000, days: [1], mem: { sp: [{ from: months[0], to: '' }] }, active: true, students: ['sp'] }],
        pays: mdb.pay.map(p => ({ id: p.id, month: p.month, amount: p.amount, date: p.date, method: p.method, due: p.due })),
        dues: mdb.dues, att: [] };
      renderPortal();
      const txt = document.getElementById('lg').innerText;
      return { n: months.length, mgrDebt: mgr.debt, hasOldest: txt.includes(jLabel(months[0])), debtShown: /بدهی:\s*([\d٬٫,٠-٩۰-۹]+)/.exec(txt), money: money(mgr.debt) };
    });
    check('S5 student portal shows >36 months', out.n > 60 && out.hasOldest, 'months=' + out.n);
    check('S5 portal debt equals manager engine debt', out.debtShown && out.debtShown[1] === out.money, (out.debtShown || [])[1] + ' vs ' + out.money);
  }

  /* --- S6: پورتال استاد: روز بدون کلاس / آینده --- */
  {
    const { page } = await open(seed);
    await page.goto(url); await page.waitForTimeout(800);
    const out = await page.evaluate(() => {
      portalRole = 't';
      portalData = { ok: true, name: 'آیدا', today, classes: [{ id: 'cA', name: 'کلاس', subject: 'طراحی', days: [1], active: true, students: [{ id: 's1', name: 'سارا' }] }], att: [] };
      const dd = parseDay(today); while (dd.getDay() !== 2) dd.setDate(dd.getDate() - 1);   // آخرین سه‌شنبه؛ کلاس فقط دوشنبه است
      portalTeacher = { date: toIso(dd), changes: {}, note: null };   // روز دلخواه؛ بررسی با روز هفتهٔ همان تاریخ
      renderPortal();
      const a = document.getElementById('lg').innerText;
      const w = portalDateWindow();
      const inp = document.getElementById('pDate');
      const t0 = parseDay(today); t0.setDate(t0.getDate() - 45);
      return { txt: a, min: inp.min, max: inp.max, w, today, expMin: toIso(t0) };
    });
    check('S6 class not held on that weekday is blocked in UI', /در این روز هفته کلاسی ندارد/.test(out.txt), out.txt.slice(0, 80).replace(/\n/g, ' '));
    check('S6 date input limited to [today-45, today]', out.max === out.today && out.min === out.expMin, out.min + '..' + out.max);
  }

  await browser.close();
  const ok = results.every(Boolean);
  if (errors.length) console.log('PAGE ERRORS:\n' + [...new Set(errors)].join('\n'));
  console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
  process.exit(ok && !errors.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(2); });
