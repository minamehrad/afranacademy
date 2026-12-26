/* AFRAN MANAGER — موتور مالی مرکزی (تنها منبع محاسبات مالی)
   همهٔ صفحات مدیر، گزارش‌ها و پورتال هنرجو فقط از همین فایل محاسبه می‌کنند.
   - بدون وابستگی به DOM؛ هم در مرورگر (window.Fin) و هم در Node (تست‌ها) کار می‌کند.
   - همهٔ مبالغ داخلی با «سنت» (عدد صحیح) تقسیم می‌شوند تا جمع سهم‌ها همیشه دقیقاً برابر کل باشد.
   - هیچ رکورد مالی قدیمی بازنویسی نمی‌شود؛ شهریهٔ ماه‌های گذشته در db.dues ثابت می‌ماند. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Fin = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const F = {};

  /* ============================== تاریخ ============================== */
  const pad = n => String(n).padStart(2, '0');
  const jf = new Intl.DateTimeFormat('en-u-ca-persian', { year: 'numeric', month: 'numeric', day: 'numeric' });
  const parseDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  F.isoOf = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  F.isoToday = () => F.isoOf(new Date());
  F.validDate = s => {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const d = parseDay(s);
    return !isNaN(d) && F.isoOf(d) === s;
  };
  F.validMonth = m => typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) && +m.slice(0, 4) >= 1300 && +m.slice(0, 4) <= 1600;
  F.jp = s => {
    const p = jf.formatToParts(parseDay(s)), g = t => +p.find(x => x.type === t).value;
    return { y: g('year'), m: g('month'), d: g('day') };
  };
  /* ماه شمسی (YYYY-MM) یک تاریخ میلادی ISO. ورودی نامعتبر → '' */
  F.jym = s => {
    if (!s) return '';
    if (s.length === 7) s += '-15';
    if (!F.validDate(s)) return '';
    const q = F.jp(s);
    return q.y + '-' + pad(q.m);
  };
  F.prevJ = j => { let [y, m] = j.split('-').map(Number); m--; if (!m) { m = 12; y--; } return y + '-' + pad(m); };
  F.nextJ = j => { let [y, m] = j.split('-').map(Number); m++; if (m > 12) { m = 1; y++; } return y + '-' + pad(m); };
  const MAXM = 1200; /* سقف ایمنی حلقه‌ها؛ ۱۰۰ سال، نه ۳۶ ماه */
  F.monthsBetween = (a, b) => { const o = []; for (let m = a, i = 0; m && m <= b && i < MAXM; m = F.nextJ(m), i++) o.push(m); return o; };

  /* ============================== پول (سنت) ============================== */
  const toC = x => Math.round((+x || 0) * 100);
  const fromC = c => c / 100;
  F.toC = toC; F.fromC = fromC;
  /* تقسیم total به نسبت weights؛ جمع خروجی دقیقاً برابر total است (باقی‌مانده به بزرگ‌ترین وزن‌ها) */
  F.allocate = (totalC, weights) => {
    const W = weights.reduce((a, w) => a + Math.max(0, w), 0), n = weights.length;
    if (!n) return [];
    if (W <= 0) { const base = Math.floor(totalC / n), out = weights.map(() => base); out[n - 1] += totalC - base * n; return out; }
    const out = weights.map(w => Math.floor(totalC * Math.max(0, w) / W));
    let rem = totalC - out.reduce((a, b) => a + b, 0);
    const order = weights.map((w, i) => i).sort((a, b) => weights[b] - weights[a] || a - b);
    for (let k = 0; rem > 0; k++, rem--) out[order[k % n]]++;
    return out;
  };

  /* ============================== شناسه ============================== */
  F.newId = () => {
    try { if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID().replace(/-/g, '').slice(0, 16); } catch (e) {}
    return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  };

  /* ============================== اعتبارسنجی ============================== */
  F.validAmount = n => typeof n === 'number' && isFinite(n) && n > 0 && n <= 1e12;
  const METHODS = ['نقدی', 'کارت به کارت', 'پوز', 'سایر', ''];
  /* خطاهای یک رکورد مالی؛ آرایهٔ خالی = معتبر. kind: pay | share | salary | expense */
  F.validate = (kind, r, db) => {
    const e = [];
    if (!r || typeof r !== 'object') return ['record'];
    if (!F.validAmount(r.amount)) e.push('amount');
    if (!F.validDate(r.date)) e.push('date');
    if (kind === 'pay') {
      if (!F.validMonth(r.month)) e.push('month');
      if (!r.sid) e.push('student'); else if (db && !db.students.some(s => s.id === r.sid)) e.push('student');
      if (r.method != null && !METHODS.includes(r.method)) e.push('method');
    }
    if (kind === 'share' || kind === 'salary') {
      if (!F.validMonth(r.month)) e.push('month');
      if (!r.teacher) e.push('teacher'); else if (db && !db.teachers.some(t => t.id === r.teacher)) e.push('teacher');
    }
    if (kind === 'share' && r.method != null && !METHODS.includes(r.method)) e.push('method');
    if (kind === 'expense' && !(r.category || r.title)) e.push('description');
    return e;
  };
  const sameTx = (a, b) => a.sid === b.sid && a.teacher === b.teacher && a.month === b.month && a.amount === b.amount && a.date === b.date && (a.method || '') === (b.method || '') && (a.note || '') === (b.note || '') && (a.title || '') === (b.title || '') && (a.category || '') === (b.category || '');
  const COLL = { pay: 'pay', share: 'shares', salary: 'salaries', expense: 'expenses' };
  /* افزودن تراکنش با اعتبارسنجی و جلوگیری از ثبت دوباره (دابل‌کلیک: همان رکورد در ۱۰ ثانیهٔ اخیر) */
  F.addTx = (db, kind, input, nowMs) => {
    const err = F.validate(kind, input, db);
    if (err.length) return { ok: false, error: err.join(',') };
    if (kind === 'share' && modelOfTeacher(db, input.teacher) !== 'partner') return { ok: false, error: 'notPartner' };
    const arr = db[COLL[kind]], now = nowMs || Date.now();
    if (arr.some(x => sameTx(x, input) && x.at && now - Date.parse(x.at) < 10000)) return { ok: false, error: 'duplicate' };
    const tx = Object.assign({}, input, { id: input.id || F.newId(), at: new Date(now).toISOString() });
    if (arr.some(x => x.id === tx.id)) return { ok: false, error: 'id' };
    arr.push(tx);
    return { ok: true, tx };
  };
  /* ویرایش بدون پاک‌شدن تاریخچه: مقدار قبلی در hist نگه داشته می‌شود */
  F.editTx = (db, kind, id, patch, nowMs) => {
    const tx = db[COLL[kind]].find(x => x.id === id);
    if (!tx) return { ok: false, error: 'missing' };
    const next = Object.assign({}, tx, patch);
    const err = F.validate(kind, next, db);
    if (err.length) return { ok: false, error: err.join(',') };
    const before = {}; Object.keys(patch).forEach(k => { before[k] = tx[k]; });
    tx.hist = (tx.hist || []).concat([{ at: new Date(nowMs || Date.now()).toISOString(), before }]);
    Object.assign(tx, patch);
    return { ok: true, tx };
  };
  /* ابطال دریافتی مشارکتی: رکورد حذف نمی‌شود، از همهٔ جمع‌ها بیرون می‌رود و در تاریخچه می‌ماند */
  F.voidTx = (db, kind, id, reason, nowMs) => {
    if (kind !== 'share') return { ok: false, error: 'kind' };
    const tx = db.shares.find(x => x.id === id);
    if (!tx) return { ok: false, error: 'missing' };
    if (tx.void) return { ok: false, error: 'already' };
    const at = new Date(nowMs || Date.now()).toISOString();
    tx.void = { at, reason: String(reason || '') };
    tx.hist = (tx.hist || []).concat([{ at, action: 'void', reason: String(reason || ''), before: {} }]);
    return { ok: true, tx };
  };
  F.restoreTx = (db, kind, id, nowMs) => {
    if (kind !== 'share') return { ok: false, error: 'kind' };
    const tx = db.shares.find(x => x.id === id);
    if (!tx || !tx.void) return { ok: false, error: 'missing' };
    delete tx.void;
    tx.hist = (tx.hist || []).concat([{ at: new Date(nowMs || Date.now()).toISOString(), action: 'restore', before: {} }]);
    return { ok: true, tx };
  };
  /* رکوردهای تکراری احتمالی در گذشته (فقط گزارش؛ چیزی حذف نمی‌شود) */
  F.findDuplicates = db => {
    const out = [];
    Object.keys(COLL).forEach(kind => {
      const seen = new Map();
      db[COLL[kind]].forEach(x => { if (x.void) return; const k = [x.sid || x.teacher || '', x.month, x.amount, x.date, x.method || '', x.title || '', x.category || ''].join('|'); (seen.get(k) || seen.set(k, []).get(k)).push(x.id); });
      seen.forEach(ids => { if (ids.length > 1) out.push({ kind, ids }); });
    });
    return out;
  };

  /* ============================== ایندکس موقت (فقط برای محاسبات فقط‌خواندنی) ==============================
     هر ورودی عمومی که فقط می‌خواند، یک‌بار ایندکس می‌سازد؛ بدون آن هر جست‌وجو خطی می‌شد و برای صدها هنرجو کند بود.
     ایندکس بعد از پایان همان فراخوانی دور انداخته می‌شود، پس هرگز کهنه نمی‌ماند. */
  let IX = null;
  const buildIx = db => {
    const dues = new Map(), duesBySid = new Map(), paysBySid = new Map(), paid = new Map(), cls = new Map(), stu = new Map();
    db.dues.forEach(r => { dues.set(r.id, r); (duesBySid.get(r.sid) || duesBySid.set(r.sid, []).get(r.sid)).push(r); });
    db.pay.forEach(p => { (paysBySid.get(p.sid) || paysBySid.set(p.sid, []).get(p.sid)).push(p); if (isFinite(p.amount)) { const k = p.sid + '_' + p.month; paid.set(k, (paid.get(k) || 0) + p.amount); } });
    db.classes.forEach(c => cls.set(c.id, c)); db.students.forEach(x => stu.set(x.id, x));
    return { db, dues, duesBySid, paysBySid, paid, cls, stu };
  };
  const withIx = (db, fn) => { if (IX && IX.db === db) return fn(); IX = buildIx(db); try { return fn(); } finally { IX = null; } };
  const ixOk = db => IX && IX.db === db;
  const classOf = (db, id) => ixOk(db) ? IX.cls.get(id) : db.classes.find(x => x.id === id);
  const studentOf = (db, id) => ixOk(db) ? IX.stu.get(id) : db.students.find(x => x.id === id);

  /* ============================== کمک‌های هنرجو/کلاس ============================== */
  const studentMap = db => new Map(db.students.map(s => [s.id, s]));
  F.billFrom = (s, today) => F.jym(s.created || today);
  const modelOfTeacher = (db, tid) => {
    if (tid === 'mina') return 'mgr';
    const t = db.teachers.find(x => x.id === tid);
    return !t ? 'fixed' : t.share === '5' ? 'partner' : t.share === 'r' ? 'rental' : 'fixed';
  };
  F.modelOf = modelOfTeacher;
  F.partnerClass = (db, c) => (c.teachers || []).length > 0 && c.teachers.every(t => modelOfTeacher(db, t) === 'partner');
  F.classDays = (s, c) => {
    const cd = c.days || [], sess = (s.sessions || []).find(x => x.cid === c.id);
    const sd = sess ? [...new Set(sess.days || [])].filter(d => cd.includes(d)) : [];
    return sd.length ? sd : cd;
  };
  F.dayMult = (s, c) => Math.max(1, F.classDays(s, c).length);

  /* پنجره‌های عضویت هنرجو در کلاس: c.mem[sid] = [{from:'ماه', to:'ماه یا خالی'}]
     عضو قدیمی بدون mem از ماه ورود به اپ (created) حساب می‌شود، نه عقب‌تر. */
  const windows = (c, s, today) => {
    const w = c.mem && c.mem[s.id], inList = (c.students || []).includes(s.id);
    if (Array.isArray(w) && w.length) return w.filter(x => x.to || inList);
    return inList ? [{ from: F.billFrom(s, today), to: '' }] : [];
  };
  F.inClassOn = (c, s, m, today) => windows(c, s, today).some(w => m >= w.from && (!w.to || m <= w.to));
  /* هماهنگ‌سازی mem با c.students (هر جای برنامه که هنرجو اضافه/کم شود) */
  F.syncMembership = (db, today) => {
    const cur = F.jym(today); let changed = false;
    const sm = studentMap(db);
    /* db.memV: نشانهٔ «عضویت‌ها قبلاً مهاجرت شده‌اند». اگر نباشد (داده‌ی قدیمی/پشتیبان قدیمی) عضوهای فعلی از ماه ورود به اپ حساب می‌شوند؛
       بعد از آن هر هنرجویی که تازه به کلاسی اضافه شود از همین ماه حساب می‌شود، نه عقب‌تر. */
    const legacy = !db.memV;
    db.classes.forEach(c => {
      c.students = c.students || [];
      if (F.partnerClass(db, c)) return; /* استاد مشارکتی هنرجو ندارد؛ هیچ پنجرهٔ عضویتی ساخته نمی‌شود */
      c.mem = c.mem || {};
      c.students.forEach(sid => {
        const s = sm.get(sid); if (!s) return;
        const w = c.mem[sid], bf = F.billFrom(s, today);
        if (!Array.isArray(w) || !w.length) { c.mem[sid] = [{ from: legacy ? bf : (cur < bf ? bf : cur), to: '' }]; changed = true; }
        else if (w[w.length - 1].to) { w.push({ from: cur, to: '' }); changed = true; } /* بازگشت به کلاس */
      });
      Object.keys(c.mem).forEach(sid => {
        const w = c.mem[sid];
        if (!Array.isArray(w) || !w.length) { delete c.mem[sid]; changed = true; return; }
        if (!c.students.includes(sid)) {
          const last = w[w.length - 1];
          if (!last.to) { last.to = F.prevJ(cur); changed = true; }
        }
      });
    });
    if (!db.memV) { db.memV = 1; changed = true; }
    return changed;
  };

  /* شهریهٔ ماه m هنرجو بر اساس عضویت‌های همان ماه: خطوط [{cid, amount}] به سنت */
  F.feeLines = (db, s, m, today) => {
    let lines = [];
    db.classes.forEach(c => {
      if (!F.inClassOn(c, s, m, today) || F.partnerClass(db, c)) return;
      const fee = c.nextFee && m >= c.nextFee.month ? c.nextFee.amount : c.fee;
      const a = toC((fee || 0) * F.dayMult(s, c));
      if (a > 0) lines.push({ cid: c.id, c: a });
    });
    let gross = lines.reduce((a, l) => a + l.c, 0);
    if (!gross && (s.fee || 0) > 0) { lines = [{ cid: '', c: toC(s.fee) }]; gross = lines[0].c; }
    const net = Math.max(0, gross - toC(s.discount || 0));
    const parts = F.allocate(net, lines.map(l => l.c));
    return { gross: fromC(gross), net: fromC(net), lines: lines.map((l, i) => ({ cid: l.cid, amount: fromC(parts[i]) })).filter(l => l.amount > 0) };
  };
  const scaleLines = (lines, total) => {
    if (!lines || !lines.length) return total > 0 ? [{ cid: '', amount: total }] : [];
    const parts = F.allocate(toC(total), lines.map(l => toC(l.amount)));
    return lines.map((l, i) => ({ cid: l.cid, amount: fromC(parts[i]) })).filter(l => l.amount > 0);
  };

  /* ============================== شهریهٔ ماهانه ============================== */
  F.dueKey = (sid, m) => sid + '_' + m;
  const dueRec = (db, sid, m) => ixOk(db) ? IX.dues.get(F.dueKey(sid, m)) : db.dues.find(x => x.id === F.dueKey(sid, m));
  const paysOf = (db, sid) => ixOk(db) ? (IX.paysBySid.get(sid) || []) : db.pay.filter(p => p.sid === sid);
  F.paidIn = (db, sid, m) => ixOk(db) ? (IX.paid.get(sid + '_' + m) || 0) : db.pay.reduce((a, p) => a + (p.sid === sid && p.month === m && isFinite(p.amount) ? p.amount : 0), 0);
  F.firstM = (db, s, today) => {
    let f = F.billFrom(s, today);
    (ixOk(db) ? (IX.duesBySid.get(s.id) || []) : db.dues).forEach(r => { if (r.sid === s.id && r.fixed && !r.off && r.month < f) f = r.month; });
    return f;
  };
  /* شهریهٔ «زندهٔ» ماه: ماه‌های گذشته/تسویه‌شده با مبلغ زمان پرداخت (p.due) ثابت می‌مانند */
  F.liveDue = (db, s, m, today) => {
    const n = F.feeLines(db, s, m, today).net, cur = F.jym(today);
    const ps = paysOf(db, s.id).filter(p => p.month === m && p.due > 0);
    if (!ps.length) return n;
    /* مبلغ شهریه در زمان آخرین پرداخت (نه کمترین مقدار)؛ وگرنه بعد از تغییر شهریه، تسویه «اضافه‌پرداخت» نشان داده می‌شد */
    const d = ps.reduce((a, p) => String(p.at || '') >= String(a.at || '') ? p : a).due;
    return (m < cur || F.paidIn(db, s.id, m) >= d) ? d : n;
  };
  F.dueFor = (db, s, m, today) => {
    const r = dueRec(db, s.id, m), cur = F.jym(today);
    if (m < F.billFrom(s, today)) return r && r.fixed ? r.amount : 0; /* هرگز بدهی قبل از ورود به اپ */
    if (r && (r.fixed || m < cur)) return r.amount;
    if (!s.active && m === cur) return r ? r.amount : 0;
    return F.liveDue(db, s, m, today);
  };
  /* خطوط (کلاس‌ها) شهریهٔ ثبت‌شدهٔ یک ماه؛ برای تقسیم پرداخت بین استادها */
  F.dueLines = (db, s, m, today) => {
    const r = dueRec(db, s.id, m), amount = F.dueFor(db, s, m, today);
    if (r && r.lines && r.lines.length) return scaleLines(r.lines, amount);
    const base = F.feeLines(db, s, m, today).lines;
    return base.length ? scaleLines(base, amount) : (amount > 0 ? [{ cid: '', amount }] : []);
  };
  /* ثبت/به‌روزرسانی db.dues؛ برای هر ماه از created تا ماه جاری رکورد (حتی صفر) ثبت می‌شود
     تا اگر هنرجو بعداً به کلاسی بپیوندد، ماه‌های گذشته‌اش دوباره محاسبه نشود. */
  F.syncDues = (db, today) => {
    let changed = F.syncMembership(db, today);
    const cur = F.jym(today), sm = studentMap(db), n0 = db.dues.length;
    db.dues = db.dues.filter(r => { const s = sm.get(r.sid); return !s || r.fixed || r.month >= F.billFrom(s, today); });
    if (db.dues.length !== n0) changed = true;
    const recs = new Map(db.dues.map(r => [r.id, r]));
    db.students.forEach(s => {
      for (let m = F.billFrom(s, today), i = 0; m <= cur && i < MAXM; m = F.nextJ(m), i++) {
        const id = F.dueKey(s.id, m), r = recs.get(id);
        if (r && (r.fixed || m < cur || !s.active)) continue;
        const v = s.active ? F.liveDue(db, s, m, today) : 0;
        const lines = v > 0 ? scaleLines(F.feeLines(db, s, m, today).lines, v) : [];
        if (r) { if (r.amount !== v || JSON.stringify(r.lines || []) !== JSON.stringify(lines)) { r.amount = v; r.lines = lines; changed = true; } }
        else { const nr = { id, sid: s.id, month: m, amount: v, lines }; db.dues.push(nr); recs.set(id, nr); changed = true; }
      }
    });
    return changed;
  };
  F.setOff = (db, sid, months, off) => {
    months.forEach(m => {
      const key = F.dueKey(sid, m);
      if (off) { let r = db.dues.find(x => x.id === key); if (!r) db.dues.push(r = { id: key, sid, month: m }); r.amount = 0; r.lines = []; r.fixed = true; r.off = true; delete r.exempt; }
      else db.dues = db.dues.filter(x => !(x.id === key && x.off));
    });
  };
  F.offRec = (db, sid, m) => { const r = dueRec(db, sid, m); return r && r.off ? r : undefined; };
  /* تعدیل دستی یک ماه: {amount}=مبلغ دقیق · {discount}=کسر از مبلغ محاسبه‌شده · {exempt:true}=بخشودگی · {auto:true}=برگشت به خودکار */
  /* ویرایش یک ماه با شرایط همان ماه: کلاس‌ها و شهریهٔ امروز روی ماه گذشته اعمال نمی‌شود */
  F.editMonth = (db, sid, m, amount, today) => {
    const key = F.dueKey(sid, m), old = db.dues.find(r => r.id === key), past = m < F.jym(today);
    if (amount === '' && past && old && !old.off && !old.exempt) return; /* خالی = ماه گذشته دست نمی‌خورد */
    db.dues = db.dues.filter(r => r.id !== key);
    if (amount === '') return;
    F.adjustDue(db, sid, m, { amount: +amount }, today);
    const r = db.dues.find(x => x.id === key);
    if (r && past && old && old.lines && old.lines.length) r.lines = old.lines.map(l => Object.assign({}, l));
  };
  F.adjustDue = (db, sid, m, o, today) => {
    const s = db.students.find(x => x.id === sid); if (!s) return { ok: false, error: 'student' };
    if (!F.validMonth(m)) return { ok: false, error: 'month' };
    const key = F.dueKey(sid, m);
    if (o.auto) { db.dues = db.dues.filter(r => !(r.id === key && !r.off)); return { ok: true }; }
    const base = F.feeLines(db, s, m, today);
    let amount;
    if (o.exempt) amount = 0;
    else if (o.discount != null) { if (!(+o.discount >= 0)) return { ok: false, error: 'amount' }; amount = Math.max(0, fromC(toC(base.net) - toC(o.discount))); }
    else { if (!(+o.amount >= 0) || !isFinite(+o.amount)) return { ok: false, error: 'amount' }; amount = +o.amount; }
    let r = db.dues.find(x => x.id === key);
    if (!r) db.dues.push(r = { id: key, sid, month: m });
    r.amount = amount; r.fixed = true; r.lines = scaleLines(base.lines, amount);
    if (o.exempt) r.exempt = true; else delete r.exempt;
    if (o.reason) r.reason = String(o.reason);
    return { ok: true, amount };
  };

  /* ============================== صورت‌حساب هنرجو (مدیر و پورتال، همین تابع) ============================== */
  F.statement = (db, sid, today) => withIx(db, () => {
    const s = studentOf(db, sid);
    const out = { sid, months: [], totalDue: 0, totalPaid: 0, debt: 0, credit: 0, orphanPayments: [] };
    if (!s) return out;
    const cur = F.jym(today), first = F.firstM(db, s, today);
    const pays = paysOf(db, sid);
    const monthsSet = new Set(F.monthsBetween(first, cur));
    pays.forEach(p => { if (p.month > cur) monthsSet.add(p.month); }); /* پیش‌پرداخت ماه‌های آینده */
    pays.forEach(p => { if (p.month < first) out.orphanPayments.push(p); });
    [...monthsSet].sort().forEach(m => {
      const off = !!F.offRec(db, sid, m), r = dueRec(db, sid, m);
      const due = m > cur ? 0 : F.dueFor(db, s, m, today), paid = F.paidIn(db, sid, m);
      const left = Math.max(0, due - paid), bal = due - paid;
      const status = off ? 'off' : (r && r.exempt) ? 'exempt' : (!due && !paid) ? 'none' : !due ? 'prepaid' : paid >= due ? 'paid' : paid > 0 ? 'partial' : 'unpaid';
      out.months.push({ month: m, due, paid, left, balance: bal, status, off, payments: pays.filter(p => p.month === m).sort((a, b) => String(a.date).localeCompare(String(b.date))) });
      out.totalDue += due; out.totalPaid += paid; out.debt += left; if (bal < 0) out.credit += -bal;
    });
    out.totalPaid += out.orphanPayments.reduce((a, p) => a + (p.amount || 0), 0);
    return out;
  });
  F.debt = (db, s, today) => F.statement(db, s.id, today).debt;

  /* ============================== تقسیم پرداخت بین استادها ============================== */
  const teachersOfClass = (db, c) => (c.teachers || []).filter(t => modelOfTeacher(db, t) !== 'partner');
  /* پرداختی که برای یک کلاس مشخص ثبت شده (p.cid) فقط به همان کلاس می‌رسد؛ بقیه به نسبت ماندهٔ هر کلاس */
  const openLines = (db, sid, m, lines) => {
    const tagged = paysOf(db, sid).filter(p => p.month === m && p.cid);
    if (!tagged.length) return lines;
    const out = lines.map(l => ({ cid: l.cid, amount: Math.max(0, l.amount - tagged.reduce((a, p) => a + (p.cid === l.cid ? p.amount : 0), 0)) })).filter(l => l.amount > 0);
    return out.length ? out : lines;
  };
  /* هر پرداخت به نسبت ارزش واقعی شهریهٔ کلاس‌ها در همان ماه تقسیم می‌شود؛ شهریهٔ کامل هرگز برای چند استاد شمرده نمی‌شود.
     خروجی: [{tid, cid, c}] به سنت؛ tid='' یعنی درآمد خود آموزشگاه (بدون استاد). جمع c = مبلغ پرداخت. */
  F.allocatePayment = (db, p, today) => {
    const k = p.split;
    if (k && k.sid === p.sid && k.month === p.month && k.cid === (p.cid || '') && k.parts && k.parts.length) {
      if (k.total === toC(p.amount)) return k.parts;
      const v = F.allocate(toC(p.amount), k.parts.map(x => x.c)); /* اصلاح مبلغ: همان نسبت‌های زمان ثبت */
      return k.parts.map((x, i) => Object.assign({}, x, { c: v[i] }));
    }
    const total = toC(p.amount), s = studentOf(db, p.sid);
    if (!s) return [{ tid: '', cid: '', c: total, why: 'no-student' }];
    let lines = F.dueLines(db, s, p.month, today);
    if (!lines.length) lines = F.feeLines(db, s, p.month, today).lines; /* ماه بدون شهریه: به نسبت کلاس‌های همان ماه */
    if (!lines.length) { /* بدون هیچ کلاس‌دارِ فعال → کلاس‌های عضو */
      const cl = db.classes.filter(c => F.inClassOn(c, s, p.month, today) && !F.partnerClass(db, c));
      if (cl.length) lines = cl.map(c => ({ cid: c.id, amount: 1 }));
      else if (db.classes.some(c => F.inClassOn(c, s, p.month, today) && F.partnerClass(db, c))) return [{ tid: '', cid: '', c: total, partner: true }];
    }
    if (p.cid && classOf(db, p.cid)) lines = [{ cid: p.cid, amount: 1 }];
    else lines = openLines(db, p.sid, p.month, lines);
    if (!lines.length) return [{ tid: '', cid: '', c: total }];
    const parts = F.allocate(total, lines.map(l => toC(l.amount)));
    const out = [];
    lines.forEach((l, i) => {
      const c = classOf(db, l.cid), ts = c ? teachersOfClass(db, c) : [];
      if (!ts.length) { out.push({ tid: '', cid: l.cid, c: parts[i] }); return; }
      F.allocate(parts[i], ts.map(() => 1)).forEach((v, k) => out.push({ tid: ts[k], cid: l.cid, c: v }));
    });
    return out;
  };

  /* سهم‌ها و نوع همکاری روی خود رکورد ثبت می‌شود تا تغییر قرارداد، گذشته را عوض نکند */
  F.freeze = (db, today) => withIx(db, () => {
    let n = 0;
    db.pay.forEach(p => {
      const k = p.split;
      if (!F.validAmount(p.amount) || (k && k.sid === p.sid && k.month === p.month && k.cid === (p.cid || '') && k.total === toC(p.amount))) return;
      const parts = F.allocatePayment(db, p, today).map(a => Object.assign({}, a, a.tid ? { m: modelOfTeacher(db, a.tid) } : {}));
      if (!parts.every(a => a.tid || a.partner)) return; /* هنوز کلاس/استاد ندارد */
      p.split = { sid: p.sid, month: p.month, cid: p.cid || '', total: toC(p.amount), parts }; n++;
    });
    db.salaries.forEach(s => { if (!s.model && s.teacher) { s.model = modelOfTeacher(db, s.teacher); n++; } });
    return n;
  });

  /* ============================== دفتر کل یکپارچه ============================== */
  /* دفتر کل یک نمای نرمال‌شده از همان مجموعه‌های موجود است (pay/shares/salaries/expenses) نه یک ذخیرهٔ دوم. */
  F.cashMonth = x => F.jym(x.date) || (F.validMonth(x.month) ? x.month : '');
  F.ledger = db => {
    const L = [];
    db.pay.forEach(p => L.push({ id: p.id, type: 'tuition_payment', amount: p.amount, date: p.date, studentId: p.sid, teacherId: '', classId: '', tuitionMonth: p.month, method: p.method || '', description: p.note || '', src: 'pay' }));
    db.shares.forEach(s => L.push({ id: s.id, type: 'partner_receipt', amount: s.amount, date: s.date, studentId: '', teacherId: s.teacher, classId: '', tuitionMonth: s.month, method: s.method || '', description: s.note || '', src: 'shares', void: !!s.void }));
    db.salaries.forEach(s => L.push({ id: s.id, type: 'salary_payment', amount: s.amount, date: s.date, studentId: '', teacherId: s.teacher, classId: '', tuitionMonth: s.month, method: '', description: s.note || '', src: 'salaries' }));
    db.expenses.forEach(e => L.push({ id: e.id, type: 'expense', amount: e.amount, date: e.date, studentId: '', teacherId: '', classId: '', tuitionMonth: '', method: '', description: [e.category, e.title, e.note].filter(Boolean).join(' · '), src: 'expenses' }));
    return L;
  };

  /* ============================== گزارش نقدی ============================== */
  const keySets = new WeakMap();
  const inKeys = (keys, x) => { let ks = keySets.get(keys); if (!ks) keySets.set(keys, ks = new Set(keys)); return ks.has(F.cashMonth(x)); };
  F.cashReport = (db, keys, o) => withIx(db, () => {
    o = o || {}; const today = o.today, tf = o.teacher || 'all', subj = o.subject || '';
    const R = { keys, tuitionCash: 0, partnerCash: 0, totalCash: 0, parentsShare: 0, minaShare: 0, rentalTeacherShare: 0, retained: 0, unallocated: 0,
      salaryExpense: 0, teacherPayouts: 0, expenses: 0, netCashResult: 0, byTeacher: {}, bySubject: {}, warnings: [], excludedPartnerTuition: 0 };
    const T = id => R.byTeacher[id] || (R.byTeacher[id] = { model: modelOfTeacher(db, id), tuition: 0, partner: 0, teacherShare: 0, parentsShare: 0, minaShare: 0, retained: 0, salaryPaid: 0 });
    const cents = { tuition: 0, partner: 0, parents: 0, mina: 0, rental: 0, retained: 0, unalloc: 0, exclP: 0 };
    db.pay.forEach(p => {
      if (!F.validAmount(p.amount)) { R.warnings.push({ type: 'bad-payment', id: p.id }); return; }
      if (!F.validDate(p.date)) R.warnings.push({ type: 'no-date', id: p.id });
      if (!inKeys(keys, p)) return;
      F.allocatePayment(db, p, today).forEach(a => {
        const c = classOf(db, a.cid);
        if (subj && (!c || c.subject !== subj)) return;
        if (tf !== 'all' && a.tid !== tf) return;
        if (a.partner) { cents.exclP += a.c; return; } /* شهریهٔ کلاس مشارکتی در دفتر آموزشگاه شمرده نمی‌شود؛ فقط «دریافتی مشارکت» */
        cents.tuition += a.c;
        if (!a.tid) { cents.retained += a.c; cents.unalloc += a.c; return; }
        const m = a.m || modelOfTeacher(db, a.tid), t = T(a.tid); t.tuition += a.c;
        if (m === 'mgr') { const h = Math.floor(a.c / 2); t.parentsShare += h; t.minaShare += a.c - h; cents.parents += h; cents.mina += a.c - h; }
        else if (m === 'rental') { const h = Math.floor(a.c / 2); t.parentsShare += h; t.teacherShare += a.c - h; cents.parents += h; cents.rental += a.c - h; }
        else { t.retained += a.c; cents.retained += a.c; }
      });
    });
    if (!subj) db.shares.forEach(s => {
      if (s.void) return;
      if (!F.validAmount(s.amount)) { R.warnings.push({ type: 'bad-share', id: s.id }); return; }
      if (!inKeys(keys, s) || (tf !== 'all' && s.teacher !== tf)) return;
      const c = toC(s.amount), h = Math.floor(c / 2), t = T(s.teacher);
      t.partner += c; t.parentsShare += h; t.minaShare += c - h;
      cents.partner += c; cents.parents += h; cents.mina += c - h;
    });
    /* هزینه‌ها و حقوق بر اساس تاریخ واقعی پرداخت */
    let expC = 0, salC = 0, payC = 0;
    if (tf === 'all' && !subj) {
      db.expenses.forEach(e => { if (F.validAmount(e.amount) && inKeys(keys, e)) expC += toC(e.amount); });
      db.salaries.forEach(s => {
        if (!F.validAmount(s.amount) || !inKeys(keys, s)) return;
        const m = s.model || modelOfTeacher(db, s.teacher), c = toC(s.amount); T(s.teacher).salaryPaid += c;
        if (m === 'fixed') salC += c; else payC += c; /* اجاره‌ای/مینا/مشارکتی: تسویهٔ سهم، نه هزینهٔ دوم */
      });
    } else if (tf !== 'all' && !subj) {
      db.salaries.forEach(s => { if (s.teacher === tf && F.validAmount(s.amount) && inKeys(keys, s)) { T(tf).salaryPaid += toC(s.amount); if (modelOfTeacher(db, tf) === 'fixed') salC += toC(s.amount); else payC += toC(s.amount); } });
    }
    R.tuitionCash = fromC(cents.tuition); R.partnerCash = fromC(cents.partner); R.totalCash = fromC(cents.tuition + cents.partner);
    R.parentsShare = fromC(cents.parents); R.minaShare = fromC(cents.mina); R.rentalTeacherShare = fromC(cents.rental);
    R.retained = fromC(cents.retained); R.unallocated = fromC(cents.unalloc); R.excludedPartnerTuition = fromC(cents.exclP);
    R.salaryExpense = fromC(salC); R.teacherPayouts = fromC(payC); R.expenses = fromC(expC);
    R.netCashResult = fromC(cents.mina + cents.retained - salC - expC);
    Object.values(R.byTeacher).forEach(t => ['tuition', 'partner', 'teacherShare', 'parentsShare', 'minaShare', 'retained', 'salaryPaid'].forEach(k => { t[k] = fromC(t[k]); }));
    R.identity = cents.tuition + cents.partner === cents.parents + cents.mina + cents.rental + cents.retained;
    if (cents.exclP) R.warnings.push({ type: 'partner-tuition-excluded', amount: R.excludedPartnerTuition });
    return R;
  });
  /* درآمد نقدی (تاریخ دریافت) یک استاد/رشته؛ برای کارت‌های گزارش و داشبورد */
  F.cashIncome = (db, keys, tf, subj, today) => F.cashReport(db, keys, { teacher: tf || 'all', subject: subj || '', today }).tuitionCash;

  /* گزارش مستقل هر استاد مشارکتی. همهٔ مبالغ از همان db.shares می‌آید (هیچ منبع دومی نیست)؛
     تقسیم ۵۰-۵۰ فقط تخصیص داخلی همان مبلغ دریافتی است: مینا = باقی‌مانده، والدین = نیمهٔ پایین‌گرد (سنت‌دقیق). */
  F.partnerReport = (db, tid, keys, today) => {
    const ks = new Set(keys || []), items = [];
    db.shares.forEach(s => {
      if (s.teacher !== tid) return;
      const c = F.validAmount(s.amount) ? toC(s.amount) : 0, h = Math.floor(c / 2);
      items.push({ id: s.id, month: s.month, date: s.date, cashMonth: F.cashMonth(s), amountC: c, parentsC: h, minaC: c - h, method: s.method || '', note: s.note || '', voided: !!s.void, void: s.void || null, hist: s.hist || [] });
    });
    items.sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.id).localeCompare(String(a.id)));
    const live = items.filter(i => !i.voided);
    const sum = arr => { const o = { totalC: 0, minaC: 0, parentsC: 0, count: arr.length }; arr.forEach(i => { o.totalC += i.amountC; o.minaC += i.minaC; o.parentsC += i.parentsC; }); return { total: fromC(o.totalC), mina: fromC(o.minaC), parents: fromC(o.parentsC), count: o.count }; };
    const group = (arr, keyOf) => { const m = new Map(); arr.forEach(i => { const k = keyOf(i); (m.get(k) || m.set(k, []).get(k)).push(i); }); return [...m.keys()].sort().map(k => Object.assign({ month: k }, sum(m.get(k)))); };
    const cur = today ? F.jym(today) : '';
    return {
      teacher: tid,
      periodCash: sum(live.filter(i => ks.has(i.cashMonth))),      /* بر اساس تاریخ واقعی دریافت */
      periodFiscal: sum(live.filter(i => ks.has(i.month))),        /* بر اساس ماه مالی */
      cumulative: sum(live.filter(i => !cur || i.cashMonth <= cur)),
      byFiscalMonth: group(live, i => i.month),
      byCashMonth: group(live, i => i.cashMonth),
      firstDate: live.length ? live.map(i => i.date).sort()[0] : '',
      items: items.map(i => ({ id: i.id, month: i.month, date: i.date, amount: fromC(i.amountC), mina: fromC(i.minaC), parents: fromC(i.parentsC), method: i.method, note: i.note, voided: i.voided, void: i.void, hist: i.hist }))
    };
  };

  /* موجودی نقدی تا امروز + سهم والدین که هنوز تسویه‌اش ثبت نشده */
  F.cashBalance = (all, today) => {
    /* موجودی واقعی: تراکنشی که تاریخش هنوز نرسیده شمرده نمی‌شود */
    const upTo = a => a.filter(x => !x.date || x.date <= today);
    const db = Object.assign({}, all, { pay: upTo(all.pay), shares: upTo(all.shares), salaries: upTo(all.salaries), expenses: upTo(all.expenses) });
    const set = new Set(F.cashKeys(db, today));
    const R = F.cashReport(db, [...set], { today });
    let out = 0; db.salaries.forEach(s => { if (F.validAmount(s.amount) && set.has(F.cashMonth(s))) out += toC(s.amount); });
    let pp = 0; (db.memos || []).forEach(x => { if (x.type === 'parents' && x.date <= today) pp += toC(x.amount); });
    const bal = toC(R.totalCash) - toC(R.expenses) - out - pp;
    return { balance: fromC(bal), cashIn: R.totalCash, expenses: R.expenses, salariesPaid: fromC(out), parentsShareAccrued: R.parentsShare, parentsPaid: fromC(pp), balanceAfterParents: fromC(bal + pp - toC(R.parentsShare)), report: R };
  };

  /* ============================== مطالبات شهریه ============================== */
  /* هر ماه‌ِ بدهکار به نسبت کلاس‌ها بین استادها تقسیم می‌شود؛ بدهی یک هنرجو هرگز کامل برای چند استاد شمرده نمی‌شود */
  F.receivableRows = (db, today) => withIx(db, () => {
    const rows = [], cur = F.jym(today);
    db.students.forEach(s => {
      F.statement(db, s.id, today).months.forEach(r => {
        if (r.month > cur || r.left <= 0) return;
        const left = toC(r.left), lines = openLines(db, s.id, r.month, F.dueLines(db, s, r.month, today)), base = lines.length ? lines : [{ cid: '', amount: 1 }];
        const parts = F.allocate(left, base.map(l => toC(l.amount)));
        const status = r.paid > 0 ? 'partial' : 'unpaid';
        base.forEach((l, i) => {
          const c = classOf(db, l.cid), ts = c ? teachersOfClass(db, c) : [];
          if (!ts.length) { rows.push({ sid: s.id, month: r.month, tid: '', cid: l.cid, c: parts[i], status }); return; }
          F.allocate(parts[i], ts.map(() => 1)).forEach((v, k) => rows.push({ sid: s.id, month: r.month, tid: ts[k], cid: l.cid, c: v, status }));
        });
      });
    });
    return rows;
  });
  F.receivables = (db, today) => {
    const out = { total: 0, byTeacher: {}, byStudent: [], unallocated: 0 }, bt = {}, bs = {}; let tot = 0, un = 0;
    F.receivableRows(db, today).forEach(r => { tot += r.c; bs[r.sid] = (bs[r.sid] || 0) + r.c; if (!r.tid) un += r.c; else bt[r.tid] = (bt[r.tid] || 0) + r.c; });
    out.total = fromC(tot); out.unallocated = fromC(un);
    Object.keys(bt).forEach(k => { out.byTeacher[k] = fromC(bt[k]); });
    Object.keys(bs).forEach(k => out.byStudent.push({ sid: k, amount: fromC(bs[k]) }));
    return out;
  };
  /* مانده‌ی شهریه برای بازه‌ی keys، فیلتر استاد/رشته: {owe, partial, unpaidM} */
  F.owedIn = (db, keys, tf, subj, today) => {
    const o = { owe: 0, partial: 0, unpaidM: 0 }, seen = new Set(), ks = new Set(keys); let c = 0;
    withIx(db, () => F.receivableRows(db, today)).forEach(r => {
      if (!ks.has(r.month)) return;
      if (tf && tf !== 'all' && r.tid !== tf) return;
      if (subj) { const cl = classOf(db, r.cid); if (!cl || cl.subject !== subj) return; }
      c += r.c;
      const k = r.sid + '|' + r.month;
      if (!seen.has(k)) { seen.add(k); if (r.status === 'partial') o.partial++; else o.unpaidM++; }
    });
    o.owe = fromC(c);
    return o;
  };
  /* همه‌ی ماه‌های نقدیِ ثبت‌شده تا ماه جاری (برای «مجموع درآمد») */
  F.cashKeys = (db, today) => {
    const set = new Set(), cur = F.jym(today);
    [...db.pay, ...db.shares.filter(x => !x.void), ...db.salaries, ...db.expenses].forEach(x => { const k = F.cashMonth(x); if (k && k <= cur) set.add(k); });
    return [...set].sort();
  };

  /* ============================== حقوق استاد (حقوق‌بگیر) ============================== */
  F.agreedSalary = (t, m) => { const pl = (t.salaryPlan || []).filter(x => x.from <= m).sort((a, b) => a.from.localeCompare(b.from)); return pl.length ? +pl[pl.length - 1].amount || 0 : 0; };
  /* قرارداد حقوق جدید از یک ماه به بعد؛ ماه‌های قبل بدون تغییر می‌مانند */
  F.setSalaryPlan = (t, from, amount) => {
    if (!F.validMonth(from) || !(+amount >= 0) || !isFinite(+amount)) return { ok: false, error: 'input' };
    t.salaryPlan = (t.salaryPlan || []).filter(x => x.from !== from).concat([{ from, amount: +amount }]).sort((a, b) => a.from.localeCompare(b.from));
    return { ok: true };
  };
  F.salaryStatus = (db, tid, today) => {
    const t = db.teachers.find(x => x.id === tid), cur = F.jym(today);
    const out = { teacher: tid, model: modelOfTeacher(db, tid), months: [], agreed: 0, payable: 0, paid: 0, outstanding: 0 };
    if (!t) return out;
    const recs = db.salaries.filter(s => s.teacher === tid && F.validAmount(s.amount));
    const starts = [...(t.salaryPlan || []).map(x => x.from), ...recs.map(s => s.month)].filter(Boolean).sort();
    if (!starts.length) return out;
    const last = [cur, ...recs.map(s => s.month)].sort().pop();
    F.monthsBetween(starts[0], last).forEach(m => {
      const agreed = out.model === 'fixed' ? F.agreedSalary(t, m) : 0, ov = (t.salaryOv || {})[m];
      const payable = m > cur ? 0 : (ov != null ? +ov : agreed);
      const paid = recs.filter(s => s.month === m).reduce((a, s) => a + s.amount, 0);
      out.months.push({ month: m, agreed, payable, paid, balance: payable - paid });
      out.agreed += agreed; out.payable += payable; out.paid += paid;
    });
    out.outstanding = out.payable - out.paid;
    return out;
  };
  F.salaryReport = (db, keys, today) => {
    const out = { obligations: 0, paidForMonths: 0, paidCash: 0, outstandingNow: 0, byTeacher: {} };
    db.teachers.forEach(t => {
      if (modelOfTeacher(db, t.id) !== 'fixed') return;
      const st = F.salaryStatus(db, t.id, today);
      const ob = st.months.filter(r => keys.includes(r.month)), pf = ob.reduce((a, r) => a + r.paid, 0);
      const cash = db.salaries.filter(s => s.teacher === t.id && F.validAmount(s.amount) && keys.includes(F.cashMonth(s))).reduce((a, s) => a + s.amount, 0);
      out.byTeacher[t.id] = { payable: ob.reduce((a, r) => a + r.payable, 0), agreed: ob.reduce((a, r) => a + r.agreed, 0), paidForMonths: pf, paidCash: cash, outstanding: st.outstanding };
      out.obligations += out.byTeacher[t.id].payable; out.paidForMonths += pf; out.paidCash += cash; out.outstandingNow += st.outstanding;
    });
    return out;
  };

  /* ============================== گزارش کامل (همهٔ بخش‌ها از یک خروجی) ============================== */
  F.fullReport = (db, keys, today) => withIx(db, () => {
    const cash = F.cashReport(db, keys, { today }), sal = F.salaryReport(db, keys, today), rec = F.receivables(db, today), bal = F.cashBalance(db, today);
    const teacherRevenue = {};
    Object.keys(cash.byTeacher).forEach(id => { teacherRevenue[id] = cash.byTeacher[id].tuition + cash.byTeacher[id].partner; });
    const checks = F.reconcile(cash);
    return { cash, salaries: sal, receivables: rec, balance: bal, teacherRevenue, checks };
  });
  /* بررسی تطابق: جمع سهم‌ها = جمع دریافتی؛ جمع استادها = جمع کل */
  F.reconcile = R => {
    const eps = 0.005, diffs = [];
    const sumShares = R.parentsShare + R.minaShare + R.rentalTeacherShare + R.retained;
    if (Math.abs(sumShares - R.totalCash) > eps) diffs.push({ k: 'shares-vs-cash', a: sumShares, b: R.totalCash });
    const tt = Object.values(R.byTeacher).reduce((a, t) => a + t.tuition + t.partner, 0) + R.unallocated;
    if (Math.abs(tt - R.totalCash) > eps) diffs.push({ k: 'teachers-vs-cash', a: tt, b: R.totalCash });
    const net = R.minaShare + R.retained - R.salaryExpense - R.expenses;
    if (Math.abs(net - R.netCashResult) > eps) diffs.push({ k: 'net', a: net, b: R.netCashResult });
    return { ok: !diffs.length && R.identity !== false, diffs };
  };

  /* ============================== ادغام هنرجو ============================== */
  /* پرداخت‌ها، حضور و شهریه‌ها منتقل می‌شوند؛ ماه مشترک دوبار بدهی نمی‌سازد؛ پیش از created جدید بدهی ساخته نمی‌شود */
  F.mergeStudents = (db, fromId, toId, today) => {
    const f = db.students.find(s => s.id === fromId), t = db.students.find(s => s.id === toId);
    if (!f || !t || f === t) return { ok: false, error: 'student' };
    F.syncDues(db, today); /* قبل از ادغام، رکوردهای هر دو حساب کامل و ثابت شوند */
    db.pay.forEach(p => { if (p.sid === fromId) p.sid = toId; });
    db.works = db.works || []; db.works.forEach(w => { if (w.sid === fromId) w.sid = toId; });
    const earliest = (f.created && (!t.created || f.created < t.created)) ? f.created : t.created;
    const moved = db.dues.filter(r => r.sid === fromId);
    moved.forEach(r => {
      const key = F.dueKey(toId, r.month), ex = db.dues.find(x => x.id === key);
      const nr = Object.assign({}, r, { id: key, sid: toId });
      if (!ex) db.dues.push(nr);
      else if (r.off && !ex.off) { /* هر دو حساب یک نفرند: عدم ثبت‌نام در یکی، یعنی آن ماه شهریه نیست */ Object.assign(ex, nr); }
      else if (!ex.off && ((r.fixed && !ex.fixed) || (r.fixed === ex.fixed && r.amount > ex.amount))) Object.assign(ex, nr); /* یک نفر = یک شهریه؛ دستی بر خودکار مقدم است، وگرنه بزرگ‌تر */
    });
    db.dues = db.dues.filter(r => r.sid !== fromId);
    db.classes.forEach(c => {
      const wf = c.mem && c.mem[fromId];
      if (c.students.includes(fromId)) { c.students = c.students.filter(x => x !== fromId); if (!c.students.includes(toId)) c.students.push(toId); }
      if (wf) {
        c.mem = c.mem || {};
        const wt = (c.mem[toId] || []).concat(wf).sort((a, b) => a.from.localeCompare(b.from));
        c.mem[toId] = wt; delete c.mem[fromId];
      }
    });
    Object.values(db.att || {}).forEach(m => Object.values(m).forEach(r => { if (r[fromId] && !r[toId]) r[toId] = r[fromId]; delete r[fromId]; }));
    if (earliest) t.created = earliest;
    t.mergedFrom = (t.mergedFrom || []).concat([{ id: fromId, name: ((f.first || '') + ' ' + (f.last || '')).trim(), at: new Date().toISOString(), created: f.created || '' }]);
    db.students = db.students.filter(x => x !== f);
    return { ok: true };
  };

  /* ============================== یکپارچگی داده ============================== */
  F.checkDb = (db, today) => {
    const errors = [], warnings = [], ids = new Map();
    ['pay', 'shares', 'salaries', 'expenses'].forEach(k => (db[k] || []).forEach(x => {
      const kind = k === 'pay' ? 'pay' : k === 'shares' ? 'share' : k === 'salaries' ? 'salary' : 'expense';
      if (!x.id) errors.push({ k, why: 'no-id' }); else if (ids.has(x.id)) errors.push({ k, id: x.id, why: 'dup-id', with: ids.get(x.id) }); else ids.set(x.id, k);
      F.validate(kind, x, null).forEach(e => errors.push({ k, id: x.id, why: e }));
    }));
    const sids = new Set(db.students.map(s => s.id));
    (db.pay || []).forEach(p => { if (p.sid && !sids.has(p.sid)) warnings.push({ k: 'pay', id: p.id, why: 'orphan-student' }); });
    (db.dues || []).forEach(r => { if (!(r.amount >= 0) || !isFinite(r.amount)) errors.push({ k: 'dues', id: r.id, why: 'amount' }); if (!F.validMonth(r.month)) errors.push({ k: 'dues', id: r.id, why: 'month' }); });
    F.findDuplicates(db).forEach(d => warnings.push({ k: d.kind, why: 'possible-duplicate', ids: d.ids }));
    (db.classes || []).forEach(c => { if ((c.students || []).length && F.partnerClass(db, c)) warnings.push({ k: 'class', id: c.id, why: 'partner-class-has-students' }); });
    return { ok: !errors.length, errors, warnings };
  };
  /* پیش از بازیابی فایل پشتیبان */
  F.validateBackup = o => {
    const errors = [];
    if (!o || typeof o !== 'object') return { ok: false, errors: ['not-object'] };
    ['students', 'classes'].forEach(k => { if (!Array.isArray(o[k])) errors.push('missing:' + k); });
    ['pay', 'dues', 'expenses', 'salaries', 'shares', 'teachers'].forEach(k => { if (o[k] != null && !Array.isArray(o[k])) errors.push('type:' + k); });
    if (errors.length) return { ok: false, errors };
    const probe = Object.assign({ pay: [], dues: [], expenses: [], salaries: [], shares: [], teachers: [], works: [] }, o);
    const c = F.checkDb(probe, F.isoToday());
    return { ok: !c.errors.length, errors: c.errors.map(e => e.k + ':' + e.why + (e.id ? ':' + e.id : '')), warnings: c.warnings.length };
  };

  return F;
});
