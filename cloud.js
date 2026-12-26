/* AFRAN MANAGER cloud layer: single-user login (Mina), offline-first sync with Supabase.
   + Student & Teacher portal (username + 5-digit PIN, read-only). */
const SB_URL = 'https://nqqjvnndcbsyczpvypyj.supabase.co', SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5xcWp2bm5kY2JzeWN6cHZ5cHlqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU4MDU1MjUsImV4cCI6MjExMTM4MTUyNX0.3lPlsWKQTRR3JYzfI30SOzOL3ZqSqz5CPbNHOQ0hrTE';
const sb = supabase.createClient(SB_URL, SB_KEY);
const CK = 'afran-cloud', COLS = { t:'teachers', s:'students', c:'classes', p:'pay', e:'expenses', sa:'salaries', sh:'shares', d:'dues', h:'holidays', m:'memos', w:'works' };
let ok = false, timer = null, st = SyncCore.upgradeState(null);
try { st = SyncCore.upgradeState(JSON.parse(localStorage.getItem(CK))); } catch (e) {}
const saveSt = () => localStorage.setItem(CK, JSON.stringify(st));
const setSync = t => { const s = document.getElementById('sy'); if (s) s.textContent = t; };

function toDocs(d) {
  const o = {};
  for (const [k, c] of Object.entries(COLS)) (d[c] || []).forEach(x => { o[k + ':' + x.id] = { kind:k, data:x }; });
  for (const [dt, m] of Object.entries(d.att || {})) for (const [cid, r] of Object.entries(m)) o['a:' + dt + '_' + cid] = { kind:'a', data:{ date:dt, cid, r } };
  for (const [dt, m] of Object.entries(d.cancel || {})) for (const [cid, v] of Object.entries(m)) if (v) o['x:' + dt + '_' + cid] = { kind:'x', data:{ date:dt, cid } };
  o['meta'] = { kind:'meta', data:{ subjects:d.subjects, rent:d.rent, memV:d.memV } };
  return o;
}
function applyDoc(k, d) {
  if (COLS[k]) { const a = db[COLS[k]], i = a.findIndex(x => x.id === d.id); if (i < 0) a.push(d); else a[i] = d; }
  else if (k === 'a') (db.att[d.date] = db.att[d.date] || {})[d.cid] = d.r;
  else if (k === 'x') (db.cancel[d.date] = db.cancel[d.date] || {})[d.cid] = true;
  else if (k === 'meta') { if (d.subjects) db.subjects = d.subjects; if (d.rent) db.rent = d.rent; if (d.memV) db.memV = d.memV; }
}
function dropDoc(id) {
  const k = id.split(':')[0], rest = id.slice(id.indexOf(':') + 1);
  if (COLS[k]) db[COLS[k]] = db[COLS[k]].filter(x => x.id !== rest);
  else if (k === 'a' || k === 'x') { const [dt, cid] = rest.split('_'), m = (k === 'a' ? db.att : db.cancel)[dt]; if (m) delete m[cid]; }
}
const pending = () => SyncCore.pending(st, toDocs(db));

/* ---------- همگام‌سازی: منطق خالص در sync-core.js (مکان‌نمای ترکیبی، ادغام سه‌طرفه، tombstone) ---------- */
let noPut = false, noTomb = false, lastFullCheck = 0, chain = Promise.resolve();
const missingFn = e => /PGRST20[25]|42883|42P01|does not exist|schema cache|Could not find/i.test(((e && e.code) || '') + ' ' + ((e && e.message) || ''));
const exclusive = fn => { const run = chain.then(fn, fn); chain = run.catch(() => {}); return run; };
const busyInput = () => /INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName);

/* Supabase در هر درخواست حداکثر ۱۰۰۰ ردیف می‌دهد؛ فهرست شناسه‌ها را صفحه‌به‌صفحه می‌خوانیم (فقط تور ایمنی حذف) */
async function fetchAll(query) {
  let all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await query().range(from, from + 999);
    if (error) return { error };
    all = all.concat(data);
    if (data.length < 1000) return { data:all };
  }
}

const remote = {
  async page(cursor, limit) {
    const { data, error } = await sb.from('docs').select('*').or(SyncCore.filter(cursor)).order('updated_at', { ascending:true }).order('id', { ascending:true }).limit(limit);
    return { data, error };
  },
  get tombPage() {
    if (noTomb) return undefined;
    return async (cursor, limit) => {
      const { data, error } = await sb.from('docs_tombstones').select('id,deleted_at').or(SyncCore.filter(cursor, 'deleted_at')).order('deleted_at', { ascending:true }).order('id', { ascending:true }).limit(limit);
      if (error && missingFn(error)) { noTomb = true; return { data:[] }; } /* مهاجرت ۰۰۱ هنوز اجرا نشده: روش قدیمی (فهرست شناسه‌ها) */
      return { data, error };
    };
  },
  ids() { return fetchAll(() => sb.from('docs').select('id').order('id')); },
  async put(rows) {
    if (!noPut) {
      const { data, error } = await sb.rpc('afran_put_docs', { p_rows: rows });
      if (!error && data) return { applied: data.applied || [], conflicts: data.conflicts || [] };
      if (error && missingFn(error)) noPut = true; else return { error: (error && error.message) || 'خطای نامشخص' };
    }
    /* مهاجرت ۰۰۱ هنوز اجرا نشده: رفتار قبلی (آخرین نوشتن برنده است) */
    const { error } = await sb.from('docs').upsert(rows.map(r => ({ id:r.id, kind:r.kind, data:r.data })));
    if (error) return { error: error.message };
    const got = [], ids = rows.map(r => r.id);
    for (let i = 0; i < ids.length; i += 100) {
      const { data } = await sb.from('docs').select('id,updated_at').in('id', ids.slice(i, i + 100));
      (data || []).forEach(x => got.push({ id:x.id, updated_at:x.updated_at }));
    }
    return { applied: got, conflicts: [] };
  },
  async del(ids) { const { error } = await sb.from('docs').delete().in('id', ids); return { error: error ? error.message : null }; }
};
/* هر بار که وضعیت همگام‌سازی ذخیره می‌شود، دادهٔ محلی هم ذخیره می‌شود تا «همگام‌شده» و «ذخیره‌شده» هیچ‌وقت از هم جدا نشوند */
const persistAll = () => { try { localStorage.setItem(K, JSON.stringify(db)); } catch (e) {} saveSt(); };
const syncCtx = () => ({ st, remote, cur: () => toDocs(db), apply: (id, kind, data) => applyDoc(kind, data), drop: id => dropDoc(id), persist: persistAll, fullIdCheck: Date.now() - lastFullCheck > 6 * 3600 * 1000 });
function reportSync() {
  const n = Object.keys(st.conflicts || {}).length;
  setSync(n ? '⚠ ' + n + ' تضاد ویرایش (برای دیدن بزنید)' : '✓ همگام');
}
window.cloudConflicts = () => st.conflicts;
function showConflicts() {
  const c = st.conflicts || {}, ids = Object.keys(c);
  if (!ids.length) return;
  const why = { field: 'دو دستگاه یک فیلد را متفاوت ویرایش کردند', 'edit-vs-delete': 'روی یک دستگاه حذف و روی دستگاه دیگر ویرایش شد', 'delete-vs-edit': 'حذف محلی با ویرایش دستگاه دیگر تداخل داشت', 'id-collision': 'شناسهٔ تکراری' };
  const msg = ids.slice(0, 12).map(id => '• ' + id + ' — ' + (why[c[id].why] || c[id].why) + (c[id].fields ? ' (' + c[id].fields.join('، ') + ')' : '')).join('\n');
  if (confirm('در این موارد مقدار روی سرور (یا ویرایش جدیدتر) حفظ شد و مقدار این دستگاه فقط برای بررسی نگه داشته شده است:\n\n' + msg + (ids.length > 12 ? '\n…' : '') + '\n\nبعد از بررسی، این فهرست پاک شود؟')) { st.conflicts = {}; saveSt(); reportSync(); }
}

async function doPush() {
  if (!ok) return;
  if (!navigator.onLine) return setSync('⏳ آفلاین، ' + pending() + ' تغییر در انتظار');
  return exclusive(async () => {
    try {
      const r = await SyncCore.push(syncCtx());
      if (r.error) return setSync('⚠ ثبت نشد: ' + r.error);
      if ((r.merged || r.conflicts) && !busyInput()) { db = fill(db); persistAll(); render(); }
    } catch (e) { return setSync('⏳ در انتظار اتصال'); }
    persistAll(); reportSync();
  });
}
window.cloudPush = () => { clearTimeout(timer); timer = setTimeout(doPush, 400); };

async function doPull() {
  if (!ok || !navigator.onLine) return;
  return exclusive(async () => {
    try {
      const before = JSON.stringify(db), ctx = syncCtx(), r = await SyncCore.pull(ctx);
      if (r.error) return;
      if (ctx.fullIdCheck) lastFullCheck = Date.now();
      db = fill(db); if (syncDues()) cloudPush(); persistAll(); reportSync();
      /* فقط وقتی چیزی عوض شده و کاربر مشغول تایپ نیست صفحه دوباره ساخته می‌شود */
      if (JSON.stringify(db) !== before && !busyInput()) render();
    } catch (e) {}
  });
}

function loginUI(msg) {
  let o = document.getElementById('lg');
  if (!o) { o = document.createElement('div'); o.id = 'lg'; o.style.cssText = 'position:fixed;inset:0;z-index:99;background:var(--bg);display:flex;align-items:center;justify-content:center;padding:16px;overflow:auto'; document.body.appendChild(o); }
  o.innerHTML = '<form class="card" style="width:100%;max-width:360px"><img src="logo-96.png" alt="" style="display:block;width:96px;height:96px;border-radius:50%;margin:4px auto 8px"><h3 style="color:var(--p);text-align:center">ورود به AFRAN MANAGER</h3><p class="muted" id="lm">' + (msg || '') + '</p><label>ایمیل<br><input id="le" type="email" style="width:100%"></label><br><label>رمز عبور<br><input id="lp" type="password" style="width:100%"></label><button class="pri" style="width:100%;margin-top:12px">ورود مدیر</button></form><button id="toPortal" style="display:block;width:100%;max-width:360px;margin:8px auto 0;background:transparent;color:var(--p);border:1px solid var(--p);border-radius:12px;padding:10px">ورود هنرجو / استاد ›</button>';
  o.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const { error } = await sb.auth.signInWithPassword({ email:document.getElementById('le').value.trim(), password:document.getElementById('lp').value });
    if (error) document.getElementById('lm').textContent = 'ایمیل یا رمز عبور درست نیست.'; else start();
  };
  const tp = document.getElementById('toPortal');
  if (tp) tp.onclick = () => portalLoginUI();
}
async function start() {
  try {
    const { data: s } = await sb.auth.getSession();
    if (!s.session) return loginUI();
    st.ok = true; saveSt();
  } catch (e) { if (!st.ok) return loginUI('برای اولین ورود به اینترنت نیاز است.'); }
  ok = true; const lg = document.getElementById('lg'); if (lg) lg.remove();
  if (!document.getElementById('lo')) {
    document.querySelector('header').insertAdjacentHTML('beforeend', '<div class="bar"><small id="sy"></small><button id="lo">خروج</button></div>');
    document.getElementById('lo').onclick = logout; document.getElementById('sy').onclick = showConflicts;
  }
  setSync(navigator.onLine ? '' : '⏳ آفلاین'); render(); await doPull(); doPush();
}
async function logout() {
  if (pending() && !confirm('تغییرات همگام‌نشده وجود دارد و با خروج از بین می‌رود. ادامه می‌دهید؟')) return;
  try { await sb.auth.signOut(); } catch (e) {}
  localStorage.removeItem(K); localStorage.removeItem(CK); location.reload();
}
window.addEventListener('online', async () => { await doPull(); doPush(); });
window.addEventListener('offline', () => setSync('⏳ آفلاین'));
setInterval(doPull, 60000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
start();

/* نرمال‌سازی ورودی پورتال: ارقام فارسی/عربی → انگلیسی؛ شماره موبایل → 09xxxxxxxxx */
function portalDigits(s){ return String(s == null ? '' : s).replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))); }
function portalLoginPhone(s){
  const t = portalDigits(s).trim();
  if (!/^[\d\s\-+()]+$/.test(t)) return t;
  let d = t.replace(/\D/g, ''); if (d.length < 7) return t;
  if (d.startsWith('0098')) d = '0' + d.slice(4);
  else if (d.startsWith('98') && d.length === 12) d = '0' + d.slice(2);
  else if (d.length === 10 && d[0] === '9') d = '0' + d;
  return d;
}

/* ============ پورتال هنرجو و استاد ============ */
/* نام کاربری و رمز فقط در حافظهٔ همین صفحه می‌ماند و جایی ذخیره نمی‌شود */
let portalCreds = null, portalRole = 's', portalData = null;
let portalTeacher = { date: today, changes: {}, note: null };

function portalOverlay(){
  let o = document.getElementById('lg');
  if (!o) {
    o = document.createElement('div'); o.id = 'lg';
    o.style.cssText = 'position:fixed;inset:0;z-index:99;background:var(--bg);display:flex;align-items:center;justify-content:center;padding:16px;overflow:auto';
    document.body.appendChild(o);
  }
  return o;
}

async function portalRpc(fn, params){
  if (!navigator.onLine) return { ok:false, err:'برای ورود به پورتال به اینترنت نیاز است.' };
  try {
    const { data, error } = await sb.rpc(fn, params);
    if (error) return { ok:false, err:'خطا در اتصال: ' + (error.message || error.code || 'نامشخص') };
    if (!data || !data.ok) return { ok:false, err:(data && data.err) || 'ورود ناموفق.' };
    return { ok:true, data };
  } catch (ex) { return { ok:false, err:'خطا در اتصال: ' + ((ex && ex.message) || 'نامشخص') }; }
}

function portalLoginUI(){
  const o = portalOverlay();
  o.style.alignItems = 'center'; portalTab = 'home';
  let role = 's';
  o.onclick = null; o.onchange = null;
  o.innerHTML = '<div class="card" style="width:100%;max-width:360px"><img src="logo-96.png" alt="" style="display:block;width:80px;height:80px;border-radius:50%;margin:4px auto 8px"><h3 style="color:var(--p);text-align:center">ورود به پورتال</h3><div class="seg" style="justify-content:center;margin-bottom:8px"><button type="button" id="ptS">هنرجو</button><button type="button" id="ptT">استاد</button></div><form id="pf"><label>نام کاربری<br><input id="pun" style="width:100%" autocomplete="username"></label><p class="muted" id="phint" style="margin:2px 0 8px"></p><label>رمز ۶ رقمی<br><input id="ppw" type="password" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" style="width:100%" autocomplete="current-password"></label><p class="muted" id="pem" style="min-height:18px;text-align:center"></p><button class="pri" style="width:100%">ورود</button></form><button type="button" id="pBack" style="width:100%;margin-top:8px;background:transparent;color:var(--muted)">‹ برگشت به ورود مدیر</button></div>';

  const setRole = r => {
    role = r;
    document.getElementById('ptS').classList.toggle('on', r === 's');
    document.getElementById('ptT').classList.toggle('on', r === 't');
    document.getElementById('phint').textContent = r === 's' ? 'شمارهٔ موبایل ثبت‌شده (برای کودک: شمارهٔ والدین)' : 'نام کاربری تعیین‌شده برای استاد';
    document.getElementById('pun').value = '';
    document.getElementById('ppw').value = '';
    document.getElementById('pem').textContent = '';
    const pw = document.getElementById('ppw');
    if (r === 't') { ['pattern', 'maxlength', 'inputmode'].forEach(a => pw.removeAttribute(a)); }
    else { pw.setAttribute('pattern', '[0-9]{6}'); pw.setAttribute('maxlength', '6'); pw.setAttribute('inputmode', 'numeric'); }
    pw.parentElement.firstChild.textContent = r === 't' ? 'رمز عبور' : 'رمز ۶ رقمی';
  };
  document.getElementById('ptS').onclick = () => setRole('s');
  document.getElementById('ptT').onclick = () => setRole('t');
  document.getElementById('pBack').onclick = () => { o.innerHTML = ''; loginUI(); };

  document.getElementById('pf').onsubmit = async e => {
    e.preventDefault();
    const em = t => { document.getElementById('pem').textContent = t; };
    const rawUn = document.getElementById('pun').value.trim();
    const pin = portalDigits(document.getElementById('ppw').value.trim());
    const un = role === 's' ? portalLoginPhone(rawUn) : rawUn;
    if (!un || !(role === 's' ? /^[0-9]{6}$/ : /^([0-9]{6}|[!-~]{8,64})$/).test(pin)) return em('نام کاربری و رمز را درست وارد کنید.');
    em('در حال بررسی...');
    const r = await portalRpc(role === 's' ? 'student_portal' : 'teacher_portal', { p_un: un, p_pin: pin });
    if (!r.ok) return em(r.err);
    portalCreds = { un, pin };
    portalRole = role;
    portalData = r.data;
    portalTeacher = { date: today, changes: {}, note: null };
    portalX = null; portalSid = '';
    renderPortal();
    if (role === 't') loadAccess();
  };
  setRole('s');
}

/* پورتال به شکل خود اپ: هر بخش یک زبانه در نوار پایین */
let portalTab = 'home';
const PTABS = { home:['خانه','home'], cls:['کلاس‌ها','cal'], att:['حضور','art'], stu:['هنرجوها','stu'], fin:['مالی','card'] };
function portalTabOf(title){
  return /حضور/.test(title) ? 'att' : /پروفایل|هنرجوی جدید/.test(title) ? 'stu' : /شهریه|دریافتی/.test(title) ? 'fin' : 'cls';
}
function portalHome(d){
  const w = parseDay(today).getDay(), todays = (d.classes || []).filter(c => c.active !== false && (c.days || []).map(Number).includes(w));
  const kp = (l, v) => '<div class="card kp"><small>' + l + '</small><b>' + v + '</b></div>';
  let k = kp('کلاس‌های من', money((d.classes || []).length)) + kp('کلاس امروز', money(todays.length));
  if (portalRole === 's') { const f = portalFinDb(d); k += kp('بدهی شهریه', money(Fin.statement(f, f.students[0].id, today).debt) + ' ت'); }
  else k += kp('هنرجوهای من', money(new Set((d.classes || []).flatMap(c => (c.students || []).map(s => s.id))).size));
  return '<div class="grid">' + k + '</div><div class="card"><h4>امروز · ' + esc(DAYS[w]) + '</h4>' + (todays.map(c => { const t = ctm(c, w); return '<div class="stu"><span>' + esc(c.name) + '</span><b>' + esc(t.start || '') + '</b></div>'; }).join('') || '<p class="muted">امروز کلاسی ندارید.</p>') + '</div>';
}
function portalShow(o){
  const cards = [...o.querySelectorAll('#pBody > .card')];
  const tabOf = el => el.dataset.tab || portalTabOf((el.querySelector('h4') || {}).textContent || '');
  const has = new Set(['home', ...cards.map(tabOf)]);
  if (!has.has(portalTab)) portalTab = 'home';
  cards.forEach(el => { el.hidden = tabOf(el) !== portalTab; });
  o.querySelector('#pHome').hidden = portalTab !== 'home';
  o.querySelector('#pNav').innerHTML = Object.keys(PTABS).filter(k => has.has(k)).map(k => '<button type="button" data-ptab="' + k + '"' + (k === portalTab ? ' class="on"' : '') + ' style="flex:1;border:none;background:none;box-shadow:none;display:flex;flex-direction:column;align-items:center;gap:2px;font-size:11px;padding:6px 0;color:var(--' + (k === portalTab ? 'p' : 'muted') + ');font-weight:' + (k === portalTab ? 700 : 400) + '"><svg class="bi" width="22" height="22" fill="currentColor" viewBox="0 0 24 24"><use href="#b-' + PTABS[k][1] + '"/></svg><span>' + PTABS[k][0] + '</span></button>').join('');
}
function renderPortal(){
  const o = portalOverlay();
  const prev = o.scrollTop;
  const isS = portalRole === 's', d = portalData;
  o.style.alignItems = 'flex-start';
  o.innerHTML = '<div style="width:100%;max-width:520px;padding-bottom:calc(90px + env(safe-area-inset-bottom,0px));padding-top:env(safe-area-inset-top,0px)">'
    + '<div class="rowb" style="margin-bottom:8px"><div><h3 style="color:var(--p);margin:0">' + (isS ? 'پورتال هنرجو' : 'پورتال استاد') + '</h3><small class="muted">سلام ' + esc(d.name) + (d.role ? ' · ' + esc(d.role) : '') + '</small></div><button type="button" id="pOut">خروج</button></div>'
    + '<div id="pHome">' + portalHome(d) + '</div><div id="pBody">' + (isS ? studentHtml(d) : teacherHtml(d) + accessHtml()) + '</div></div>'
    + '<div id="pNav" style="position:fixed;bottom:calc(8px + env(safe-area-inset-bottom,0px));left:50%;transform:translateX(-50%);width:calc(100% - 24px);max-width:520px;display:flex;background:var(--bg);border:1px solid var(--line);border-radius:22px;padding:4px;box-shadow:0 6px 20px rgba(0,0,0,.18)"></div>';
  portalShow(o);
  o.scrollTop = prev;
  o.onclick = portalClick;
  o.onchange = portalChange;
  document.getElementById('pOut').onclick = portalLogout;
}

function portalLogout(){
  portalCreds = null; portalData = null;
  portalTeacher = { date: today, changes: {}, note: null };
  portalLoginUI();
}

/* ---------- پورتال هنرجو ---------- */
function studentHtml(d){
  const cls = d.classes || [];
  const sched = [];
  cls.forEach(c => (c.days || []).forEach(di => {
    const t = ctm(c, di);
    sched.push({ di: +di, c, start: t.start, end: t.end });
  }));
  sched.sort((a, b) => (WEEKO.indexOf(a.di) - WEEKO.indexOf(b.di)) || a.start.localeCompare(b.start));

  let h = '<div class="card"><h4>کلاس‌های من (' + cls.length + ')</h4>';
  if (!cls.length) h += '<p class="muted">هنوز در کلاسی ثبت نشده‌اید.</p>';
  cls.forEach(c => {
    h += '<div class="sub"><b>' + esc(c.name) + '</b>'
      + '<div class="muted">رشته: ' + esc(c.subject || '-') + ' · استاد: ' + esc(c.teacher || '-') + '</div>'
      + (c.active === false ? '<span class="tag mut">غیرفعال</span>' : '') + '</div>';
  });
  h += '</div>';

  h += '<div class="card"><h4>روزهای کلاس</h4>';
  if (!sched.length) h += '<p class="muted">روز و ساعت کلاسی ثبت نشده است.</p>';
  sched.forEach(x => {
    h += '<div class="sub"><b>' + esc(DAYS[x.di]) + '</b>'
      + (x.start ? ' · ' + esc(x.start) + (x.end ? ' تا ' + esc(x.end) : '') : '')
      + ' — ' + esc(x.c.name) + ' · استاد: ' + esc(x.c.teacher || '-') + '</div>';
  });
  h += '</div>';

  /* همان موتور مالی مدیر (Fin.statement) روی داده‌ی همین هنرجو؛ هیچ محدودیت ۳۶ ماهه‌ای نیست */
  const fdb = portalFinDb(d), stm = Fin.statement(fdb, fdb.students[0].id, today);
  h += '<div class="card"><h4>وضعیت شهریه</h4>';
  if (!stm.totalDue && !stm.totalPaid) h += '<p class="muted">شهریه‌ای برای شما ثبت نشده است.</p>';
  else {
    const tagOf = r => r.status === 'off' ? '<span class="tag mut">بدون ثبت‌نام</span>'
      : r.status === 'exempt' ? '<span class="tag ok">بخشوده</span>'
      : r.status === 'prepaid' ? '<span class="tag ok">پیش‌پرداخت</span>'
      : r.status === 'paid' ? '<span class="tag ok">پرداخت شد</span>'
      : r.status === 'partial' ? '<span class="tag warn">ناقص · مانده ' + money(r.left) + ' ت</span>'
      : '<span class="tag bad">پرداخت‌نشده</span>';
    const payLine = p => '<div class="muted">· ' + esc(fmt(p.date)) + ' — ' + money(p.amount) + ' ت' + (p.method ? ' (' + esc(p.method) + ')' : '') + '</div>';
    let rows = '';
    stm.months.slice().reverse().forEach(r => {
      if (r.status === 'none') return;
      const bal = r.balance >= 0 ? 'مانده ' + money(r.balance) + ' ت' : 'اضافه‌پرداخت ' + money(-r.balance) + ' ت';
      rows += '<div class="stu"><span>' + esc(jLabel(r.month)) + '<div class="muted">شهریه ' + money(r.due) + ' ت · پرداخت ' + money(r.paid) + ' ت · ' + bal + '</div>' + r.payments.map(payLine).join('') + '</span>' + tagOf(r) + '</div>';
    });
    if (stm.orphanPayments.length) rows += '<div class="stu"><span>پرداخت‌های ثبت‌شده برای ماه‌های پیش از شروع حساب' + stm.orphanPayments.map(payLine).join('') + '</span></div>';
    const cur = stm.months.find(x => x.month === jym(today));
    h += '<div class="sub"><b>' + (stm.debt ? 'بدهی: ' + money(stm.debt) + ' ت' : 'تسویه‌شده ✓') + '</b>'
      + '<span class="muted"> · شهریه این ماه ' + money(cur ? cur.due : 0) + ' ت' + (stm.credit ? ' · اضافه‌پرداخت ' + money(stm.credit) + ' ت' : '') + '</span></div>' + rows;
  }
  h += '</div>';

  const att = (d.att || []).filter(a => a.status).slice().sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 30);
  h += '<div class="card"><h4>حضور و غیاب</h4>';
  if (!att.length) h += '<p class="muted">هنوز جلسه‌ای ثبت نشده است.</p>';
  att.forEach(a => {
    const st = ST[a.status] || ['—', 'mut'];
    h += '<div class="stu"><span>' + esc(fmt(a.date)) + ' · ' + esc(a.cls || '-') + '</span><span class="tag ' + st[1] + '">' + st[0] + '</span></div>';
  });
  h += '</div>';
  return h;
}

/* ---------- پورتال استاد ---------- */
function teacherHtml(d){
  const cls = d.classes || [];
  let h = '<div class="card"><h4>کلاس‌های من (' + cls.length + ')</h4>';
  if (!cls.length) h += '<p class="muted">کلاسی برای شما ثبت نشده است.</p>';
  cls.forEach(c => {
    const days = (c.days || []).map(i => DAYS[i]);
    const times = (c.days || []).map(i => { const t = ctm(c, i); return DAYS[i] + (t.start ? ' ' + t.start + (t.end ? ' تا ' + t.end : '') : ''); });
    const names = (c.students || []).map(s => esc(s.name) + (s.group ? ' <span class="muted">(' + esc(s.group) + ')</span>' : '')).join('، ');
    h += '<div class="sub"><b>' + esc(c.name) + '</b> <span class="muted">· رشته: ' + esc(c.subject || '-') + '</span>'
      + (c.active === false ? ' <span class="tag mut">غیرفعال</span>' : '')
      + '<div class="muted">روزها: ' + esc(days.join('، ') || 'بدون روز') + (times.length ? ' · ' + esc(times.join(' · ')) : '') + '</div>'
      + '<div class="muted">هنرجوها (' + (c.students || []).length + '): ' + (names || 'هنرجویی نیست') + '</div></div>';
  });
  h += '</div>';

  const win = portalDateWindow();
  h += '<div class="card"><div class="rowb"><h4 style="margin:0">حضور و غیاب</h4>'
    + '<input type="date" id="pDate" value="' + esc(portalTeacher.date) + '" min="' + win.min + '" max="' + win.max + '"></div>'
    + '<p class="muted">روز جلسه را انتخاب کنید (از ۴۵ روز قبل تا امروز، فقط در روزهای برگزاری کلاس)، وضعیت هنرجوها را بزنید و ثبت کنید.</p>'
    + cls.map(attClassHtml).join('') + '</div>';
  return h;
}

function portalSaved(cid){
  const rec = (portalData.att || []).find(x => x.date === portalTeacher.date && x.cid === cid);
  return (rec && rec.r) || {};
}
function portalStatusFor(cid){
  return Object.assign({}, portalSaved(cid), portalTeacher.changes[cid] || {});
}

function attClassHtml(c){
  const r = portalStatusFor(c.id), students = c.students || [];
  const win = portalDateWindow(), dow = parseDay(portalTeacher.date).getDay();
  const blocked = c.active === false ? 'کلاس غیرفعال است'
    : (portalTeacher.date > win.max || portalTeacher.date < win.min) ? 'این تاریخ خارج از بازهٔ مجاز است'
    : !(c.days || []).map(Number).includes(dow) ? 'در این روز هفته کلاسی ندارد' : '';
  if (blocked) return '<div style="margin-top:10px;padding-top:8px;border-top:1px solid var(--line)"><b>' + esc(c.name) + '</b> <span class="muted">· ' + blocked + '</span></div>';
  const note = portalTeacher.note && portalTeacher.note.cid === c.id ? portalTeacher.note.text : '';
  let h = '<div style="margin-top:10px;padding-top:8px;border-top:1px solid var(--line)"><b>' + esc(c.name) + '</b>';
  if (!students.length) return h + ' <span class="muted">· هنرجویی نیست</span></div>';
  const opts = [['p', 'حاضر'], ['a', 'غایب'], ['l', 'تأخیر'], ['e', 'موجه'], ['', '—']];
  students.forEach(s => {
    const v = r[s.id] || '';
    h += '<div class="stu"><span>' + esc(s.name) + '</span><span class="seg">'
      + opts.map(([k, l]) => '<button type="button" data-act="att" data-cid="' + esc(c.id) + '" data-sid="' + esc(s.id) + '" data-v="' + k + '"' + (v === k ? ' class="on"' : '') + '>' + l + '</button>').join('')
      + '</span></div>';
  });
  h += '<div class="row"><button type="button" class="pri" data-act="saveAtt" data-cid="' + esc(c.id) + '">ثبت حضور و غیاب</button>'
    + (note ? '<small class="muted">' + esc(note) + '</small>' : '') + '</div></div>';
  return h;
}

function portalClick(e){
  const nav = e.target && e.target.closest ? e.target.closest('[data-ptab]') : null;
  if (nav) { portalTab = nav.dataset.ptab; const o = portalOverlay(); portalShow(o); o.scrollTop = 0; return; }
  const t = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
  if (!t) return;
  if (t.dataset.act === 'att') {
    const cid = t.dataset.cid;
    portalTeacher.changes[cid] = Object.assign({}, portalTeacher.changes[cid] || {}, { [t.dataset.sid]: t.dataset.v || '' });
    renderPortal();
  } else if (t.dataset.act === 'tAdd') {
    sendAccess('addS', { cid: val('xc'), first: val('xf'), last: val('xl'), phone: portalLoginPhone(val('xp')), days: checkedDays('xd') });
  } else if (t.dataset.act === 'tDay') {
    const [sid, cid] = val('xg').split('|');
    if (sid && confirm('روزهای این هنرجو در کلاس شما تغییر کند؟')) sendAccess('sched', { sid, cid, days: checkedDays('xn') });
  } else if (t.dataset.act === 'tPay') {
    const [sid, cid] = val('xs').split('|');
    const p = { sid, cid, month: val('xm'), amount: portalDigits(val('xa')).replace(/[,٬\s]/g, ''), method: val('xw') };
    const before = ((portalX && portalX.rows) || []).find(r => r.sid === sid && r.cid === cid && r.month === p.month);
    const warn = before && before.paid > 0 ? 'برای این ماه قبلاً ' + money(before.paid) + ' تومان ثبت شده است.\n' : '';
    if (sid && confirm(warn + 'ثبت ' + money(+p.amount) + ' تومان (' + p.method + ')؟')) sendAccess('pay', p);
  } else if (t.dataset.act === 'saveAtt') {
    saveAtt(t.dataset.cid);
  }
}

async function portalChange(e){
  const t = e.target;
  if (t && t.id === 'xc') { document.getElementById('xdw').innerHTML = classDayBoxes(t.value); return; }
  if (t && t.id === 'xv') { portalSid = t.value; return renderPortal(); }
  if (!t || t.id !== 'pDate' || !t.value) return;
  portalTeacher = { date: t.value, changes: {}, note: null };
  const r = await portalRpc('teacher_portal', { p_un: portalCreds.un, p_pin: portalCreds.pin });
  if (r.ok) portalData = r.data;
  renderPortal();
}

async function saveAtt(cid){
  const c = (portalData.classes || []).find(x => x.id === cid);
  if (!c) return;
  const members = new Set((c.students || []).map(s => s.id));
  const p_r = {};
  Object.entries(portalTeacher.changes[cid] || {}).forEach(([sid, v]) => { if (members.has(sid)) p_r[sid] = v; });
  const note = text => { portalTeacher.note = { cid, text }; renderPortal(); portalTeacher.note = null; };
  if (!Object.keys(p_r).length) return note('تغییری برای ثبت نیست.');

  const date = portalTeacher.date;
  const res = await portalRpc('teacher_set_attendance', { p_un: portalCreds.un, p_pin: portalCreds.pin, p_cid: cid, p_date: date, p_r });
  if (!res.ok) return note(res.err);

  const merged = Object.assign({}, portalSaved(cid), p_r), clean = {};
  Object.keys(merged).forEach(k => { if (merged[k]) clean[k] = merged[k]; });
  const rec = (portalData.att = portalData.att || []).find(x => x.date === date && x.cid === cid);
  if (rec) rec.r = clean; else portalData.att.push({ date, cid, r: clean });
  delete portalTeacher.changes[cid];
  note('ثبت شد ✓');
}


/* ---------- کمک‌های پورتال: ساخت دادهٔ کوچک برای همان موتور مالی ---------- */
function portalIsoForMonth(m) {
  const d = parseDay(today);
  for (let i = 0; i < 6000; i++) { if (jym(toIso(d)) === m) return toIso(d); d.setDate(d.getDate() - 10); }
  return today;
}
function portalFinDb(d) {
  const sid = d.id || '_me', dues0 = d.dues || [];
  const firstDue = dues0.map(x => x.month).filter(Boolean).sort()[0];
  const created = d.created || (firstDue ? portalIsoForMonth(firstDue) : today); /* سرور قدیمی created نمی‌داد */
  const stu = { id: sid, created, active: d.active !== false, fee: +d.fee || 0, discount: +d.discount || 0, sessions: d.sessions || [] };
  const classes = (d.classes || []).map(c => ({ id: c.id, name: c.name, subject: c.subject, fee: +c.fee || 0, days: c.days || [], teachers: c.teachers || [], students: [sid], mem: c.mem && Array.isArray(c.mem[sid]) ? { [sid]: c.mem[sid] } : {}, active: c.active !== false }));
  const dues = dues0.map(x => Object.assign({}, x, { id: x.id || (sid + '_' + x.month), sid, amount: +x.amount || 0 }));
  const pay = (d.pays || []).map((p, i) => ({ id: p.id || ('p' + i), sid, month: p.month, amount: +p.amount || 0, date: p.date, method: p.method, due: +p.due || 0 }));
  return { students: [stu], classes, teachers: (d.teachers || []).map(t => ({ id: t.id, share: t.share })), dues, pay, shares: [], salaries: [], expenses: [], works: [], att: {} };
}
function portalDateWindow() {
  const mx = (portalData && portalData.today) || today, d = parseDay(mx);
  d.setDate(d.getDate() - 45);
  return { min: toIso(d), max: mx };
}

/* ---------- دسترسی‌های بیشتر استاد (مجوزها در سرور بررسی می‌شوند) ---------- */
let portalX = null, portalSid = '';
const val = id => (document.getElementById(id) || {}).value || '';
async function loadAccess(){
  const r = await portalRpc('teacher_access', { p_un: portalCreds.un, p_pin: portalCreds.pin, p: { month: jym(today) } });
  if (r.ok && portalCreds) { portalX = r.data; renderPortal(); }
}
async function sendAccess(action, p){
  const r = await portalRpc('teacher_access', { p_un: portalCreds.un, p_pin: portalCreds.pin, p_action: action, p });
  alert(r.ok ? 'ثبت شد ✓' : r.err);
  if (!r.ok) return;
  const t = await portalRpc('teacher_portal', { p_un: portalCreds.un, p_pin: portalCreds.pin });
  if (t.ok) portalData = t.data;
  loadAccess();
}
const dayBoxes = k => '<div class="days">' + WEEKO.map(i => '<label class="chip"><input type="checkbox" name="' + k + '" value="' + i + '">' + DAYS[i] + '</label>').join('') + '</div>';
/* فقط روزهایی که همین کلاس در اپ برگزار می‌شود */
const classDayBoxes = cid => { const days = (((portalData.classes || []).find(c => c.id === cid) || {}).days || []).map(Number); return '<div class="days">' + WEEKO.filter(i => days.includes(i)).map(i => '<label class="chip"><input type="checkbox" name="xd" value="' + i + '">' + DAYS[i] + '</label>').join('') + '</div>'; };
const checkedDays = k => [...document.querySelectorAll('input[name=' + k + ']:checked')].map(i => +i.value);
function accessHtml(){
  const x = portalX; if (!x || !x.perms.length) return '';
  const has = k => x.perms.includes(k), card = (t, b) => '<div class="card"><h4>' + t + '</h4>' + b + '</div>';
  const cls = (portalData.classes || []).filter(c => c.active !== false), list = x.students || [];
  const opt = (v, l) => '<option value="' + esc(v) + '">' + esc(l) + '</option>';
  const pairs = list.flatMap(s => cls.filter(c => (c.students || []).some(q => q.id === s.id)).map(c => ({ v: s.id + '|' + c.id, l: s.name + ' — ' + c.name, d: ((s.sessions || []).find(q => q.cid === c.id) || {}).days || c.days || [] })));
  const months = []; for (let m = jym(today), i = 0; i < 6; i++, m = Fin.prevJ(m)) months.push(m);
  const sum = (a, k) => a.reduce((n, p) => n + (+p[k || 'amount'] || 0), 0);
  const byMonth = a => months.map(m => '<div class="stu"><span>' + esc(jLabel(m)) + '</span><b>' + money(sum(a.filter(p => jym(p.date) === m))) + ' ت</b></div>').join('');
  let h = '';
  if (has('addS')) h += card('هنرجوی جدید در کلاس من', '<select id="xc">' + cls.map(c => opt(c.id, c.name)).join('') + '</select><input id="xf" placeholder="نام"><input id="xl" placeholder="نام خانوادگی"><input id="xp" inputmode="tel" placeholder="موبایل (اختیاری)">' + '<div id="xdw">' + classDayBoxes((cls[0] || {}).id) + '</div><button type="button" class="pri" data-act="tAdd">افزودن</button>');
  if (has('sched')) h += card('تغییر روز هنرجو', '<select id="xg">' + pairs.map(p => opt(p.v, p.l + ' (' + p.d.map(i => DAYS[i]).join('، ') + ')')).join('') + '</select>' + dayBoxes('xn') + '<button type="button" class="pri" data-act="tDay">ثبت روزهای جدید</button>');
  if (has('pay')) h += card('ثبت شهریهٔ کلاس من', '<select id="xs">' + pairs.map(p => opt(p.v, p.l)).join('') + '</select><select id="xm">' + months.map(m => opt(m, jLabel(m))).join('') + '</select><input id="xa" inputmode="numeric" placeholder="مبلغ (تومان)"><select id="xw"><option>کارت به کارت</option><option>نقدی</option><option>پوز</option><option>سایر</option></select><button type="button" class="pri" data-act="tPay">ثبت پرداخت</button>');
  if (has('view')) {
    const s = list.find(q => q.id === portalSid);
    let b = '<select id="xv"><option value="">انتخاب هنرجو</option>' + list.map(q => '<option value="' + esc(q.id) + '"' + (q.id === portalSid ? ' selected' : '') + '>' + esc(q.name) + '</option>').join('') + '</select>';
    if (s) {
      const rows = (x.rows || []).filter(r => r.sid === s.id);
      b += '<p>تماس: ' + esc(s.phone || '-') + '<br><b>ماندهٔ شهریهٔ کلاس من: ' + money(rows.reduce((n, r) => n + Math.max(0, r.due - r.paid), 0)) + ' ت</b></p>'
        + rows.sort((a, c) => c.month.localeCompare(a.month)).map(r => '<div class="stu"><span>' + esc(jLabel(r.month)) + '</span><b>شهریه ' + money(r.due) + ' · پرداخت ' + money(r.paid) + '</b></div>').join('');
    }
    h += card('پروفایل هنرجو', b);
  }
  if (has('report')) h += card('گزارش دریافتی کلاس‌های من', byMonth(x.pays));
  if (has('mine')) h += card('دریافتی خودم', byMonth(x.mine));
  return h;
}
