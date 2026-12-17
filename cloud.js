/* AFRAN MANAGER cloud layer: single-user login (Mina), offline-first sync with Supabase.
   + Student & Teacher portal (username + 5-digit PIN, read-only). */
const SB_URL = 'https://nqqjvnndcbsyczpvypyj.supabase.co', SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5xcWp2bm5kY2JzeWN6cHZ5cHlqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU4MDU1MjUsImV4cCI6MjExMTM4MTUyNX0.3lPlsWKQTRR3JYzfI30SOzOL3ZqSqz5CPbNHOQ0hrTE';
const sb = supabase.createClient(SB_URL, SB_KEY);
const CK = 'afran-cloud', COLS = { t:'teachers', s:'students', c:'classes', p:'pay', e:'expenses', sa:'salaries', sh:'shares', d:'dues', h:'holidays', m:'memos', w:'works' };
let ok = false, timer = null, st = { snap:{}, last:'1970-01-01T00:00:00Z', ok:false };
try { st = Object.assign(st, JSON.parse(localStorage.getItem(CK))); } catch (e) {}
const saveSt = () => localStorage.setItem(CK, JSON.stringify(st));
const setSync = t => { const s = document.getElementById('sy'); if (s) s.textContent = t; };

function toDocs(d) {
  const o = {};
  for (const [k, c] of Object.entries(COLS)) (d[c] || []).forEach(x => { o[k + ':' + x.id] = { kind:k, data:x }; });
  for (const [dt, m] of Object.entries(d.att || {})) for (const [cid, r] of Object.entries(m)) o['a:' + dt + '_' + cid] = { kind:'a', data:{ date:dt, cid, r } };
  for (const [dt, m] of Object.entries(d.cancel || {})) for (const [cid, v] of Object.entries(m)) if (v) o['x:' + dt + '_' + cid] = { kind:'x', data:{ date:dt, cid } };
  o['meta'] = { kind:'meta', data:{ subjects:d.subjects, rent:d.rent } };
  return o;
}
function applyDoc(k, d) {
  if (COLS[k]) { const a = db[COLS[k]], i = a.findIndex(x => x.id === d.id); if (i < 0) a.push(d); else a[i] = d; }
  else if (k === 'a') (db.att[d.date] = db.att[d.date] || {})[d.cid] = d.r;
  else if (k === 'x') (db.cancel[d.date] = db.cancel[d.date] || {})[d.cid] = true;
  else if (k === 'meta') { if (d.subjects) db.subjects = d.subjects; if (d.rent) db.rent = d.rent; }
}
function dropDoc(id) {
  const k = id.split(':')[0], rest = id.slice(id.indexOf(':') + 1);
  if (COLS[k]) db[COLS[k]] = db[COLS[k]].filter(x => x.id !== rest);
  else if (k === 'a' || k === 'x') { const [dt, cid] = rest.split('_'), m = (k === 'a' ? db.att : db.cancel)[dt]; if (m) delete m[cid]; }
}
const pending = () => { const c = toDocs(db); return Object.keys(c).filter(id => JSON.stringify(c[id].data) !== st.snap[id]).length + Object.keys(st.snap).filter(id => !c[id]).length; };

async function doPush() {
  if (!ok) return;
  if (!navigator.onLine) return setSync('⏳ آفلاین، ' + pending() + ' تغییر در انتظار');
  const cur = toDocs(db), up = [], del = [];
  for (const [id, v] of Object.entries(cur)) if (JSON.stringify(v.data) !== st.snap[id]) up.push({ id, kind:v.kind, data:v.data });
  for (const id in st.snap) if (!cur[id]) del.push(id);
  try {
    if (up.length) { const { error } = await sb.from('docs').upsert(up); if (error) return setSync('⚠ ثبت نشد: ' + error.message); up.forEach(u => { st.snap[u.id] = JSON.stringify(u.data); }); }
    for (let i = 0; i < del.length; i += 100) { const part = del.slice(i, i + 100), { error } = await sb.from('docs').delete().in('id', part); if (error) { saveSt(); return setSync('⚠ حذف ثبت نشد: ' + error.message); } part.forEach(id => { delete st.snap[id]; }); }
  } catch (e) { return setSync('⏳ در انتظار اتصال'); }
  saveSt(); setSync('✓ همگام');
}
window.cloudPush = () => { clearTimeout(timer); timer = setTimeout(doPush, 400); };

/* Supabase در هر درخواست حداکثر ۱۰۰۰ ردیف می‌دهد؛ همه را صفحه‌به‌صفحه می‌خوانیم */
async function fetchAll(query) {
  let all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await query().range(from, from + 999);
    if (error) return { error };
    all = all.concat(data);
    if (data.length < 1000) return { data:all };
  }
}

async function doPull() {
  if (!ok || !navigator.onLine) return;
  try {
    /* دریافت کامل با ترتیب پایدار؛ cursor صرفاً updated_at ممکن است رکوردهای هم‌زمان
       با timestamp یکسان را برای همیشه جا بیندازد. برای دیتاست فعلی آموزشگاه این روش
       مطمئن‌تر است و fetchAll صفحه‌بندی ۱۰۰۰تایی را انجام می‌دهد. */
    const before = JSON.stringify(db), ids = await fetchAll(() => sb.from('docs').select('id').order('id')), ch = await fetchAll(() => sb.from('docs').select('*').order('updated_at').order('id'));
    if (ids.error || ch.error) return;
    const cur = toDocs(db), have = new Set(ids.data.map(r => r.id));
    ch.data.forEach(r => {
      if (st.snap[r.id] !== undefined && !cur[r.id]) return; /* در این دستگاه حذف شده و هنوز فرستاده نشده */
      if (st.snap[r.id] !== undefined && cur[r.id] && JSON.stringify(cur[r.id].data) !== st.snap[r.id]) return;
      applyDoc(r.kind, r.data); st.snap[r.id] = JSON.stringify(r.data); st.last = r.updated_at;
    });
    /* فهرست کاملاً خالی یعنی مشکل دسترسی/نشست؛ در این حالت چیزی از دستگاه پاک نمی‌شود */
    if (have.size || Object.keys(st.snap).length <= 3) Object.keys(st.snap).forEach(id => { if (!have.has(id) && cur[id] && JSON.stringify(cur[id].data) === st.snap[id]) { dropDoc(id); delete st.snap[id]; } });
    db = fill(db); if (syncDues()) cloudPush(); localStorage.setItem(K, JSON.stringify(db)); saveSt();
    /* فقط وقتی چیزی عوض شده و کاربر مشغول تایپ نیست صفحه دوباره ساخته می‌شود */
    if (JSON.stringify(db) !== before && !/INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName)) render();
  } catch (e) {}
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
    document.getElementById('lo').onclick = logout;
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
    if (!un || !/^[0-9]{6}$/.test(pin)) return em('نام کاربری و رمز ۶ رقمی را وارد کنید.');
    em('در حال بررسی...');
    const r = await portalRpc(role === 's' ? 'student_portal' : 'teacher_portal', { p_un: un, p_pin: pin });
    if (!r.ok) return em(r.err);
    portalCreds = { un, pin };
    portalRole = role;
    portalData = r.data;
    portalTeacher = { date: today, changes: {}, note: null };
    renderPortal();
  };
  setRole('s');
}

function renderPortal(){
  const o = portalOverlay();
  const prev = o.firstElementChild ? o.firstElementChild.scrollTop : 0;
  const isS = portalRole === 's', d = portalData;
  o.innerHTML = '<div class="card" style="width:100%;max-width:520px;max-height:90vh;overflow:auto">'
    + '<div style="text-align:center;margin-bottom:6px"><img src="logo-96.png" alt="" style="width:56px;height:56px;border-radius:50%"><h3 style="color:var(--p);margin:4px 0 0">' + (isS ? 'پورتال هنرجو' : 'پورتال استاد') + '</h3><p class="muted">سلام ' + esc(d.name) + (d.role ? ' · ' + esc(d.role) : '') + '</p></div>'
    + (isS ? studentHtml(d) : teacherHtml(d))
    + '<button type="button" id="pOut" style="width:100%;margin-top:12px">خروج از پورتال</button></div>';
  if (o.firstElementChild) o.firstElementChild.scrollTop = prev;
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

  const paid = {}, dues = {};
  (d.dues || []).forEach(x => { dues[x.month] = +x.amount || 0; });
  (d.pays || []).forEach(p => { paid[p.month] = (paid[p.month] || 0) + (+p.amount || 0); });
  h += '<div class="card"><h4>وضعیت شهریه</h4>';
  if (!(d.dues || []).some(x => +x.amount > 0) && !(d.pays || []).length) h += '<p class="muted">شهریه‌ای برای شما ثبت نشده است.</p>';
  else {
    let debt = 0, rows = '';
    const cur = jym(today);
    const firstDue = d.created ? jym(d.created) : ((d.dues || []).map(x => x.month).filter(Boolean).sort()[0] || cur);
    for (let m = firstDue, n = 0; m && m <= cur && n < 600; m = nextJ(m), n++) {
      /* فقط بدهی ثبت‌شده‌ی مدیر معتبر است؛ نبودن رکورد به‌معنای بدهی خودکار نیست. */
      const pd = paid[m] || 0, due = m in dues ? dues[m] : 0, left = Math.max(0, due - pd);
      if (!due && !pd) continue;
      debt += left;
      const tag = left === 0 ? '<span class="tag ok">پرداخت شد</span>'
        : pd > 0 ? '<span class="tag warn">ناقص · مانده ' + money(left) + ' ت</span>'
        : '<span class="tag bad">پرداخت‌نشده</span>';
      rows += '<div class="stu"><span>' + esc(jLabel(m)) + '</span>' + tag + '</div>';
    }
    h += '<div class="sub"><b>' + (debt ? 'بدهی: ' + money(debt) + ' ت' : 'تسویه‌شده ✓') + '</b>'
      + '<span class="muted"> · شهریه این ماه ' + money(cur in dues ? dues[cur] : 0) + ' ت</span></div>' + rows;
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

  h += '<div class="card"><div class="rowb"><h4 style="margin:0">حضور و غیاب</h4>'
    + '<input type="date" id="pDate" value="' + esc(portalTeacher.date) + '"></div>'
    + '<p class="muted">روز جلسه را انتخاب کنید، وضعیت هنرجوها را بزنید و ثبت کنید.</p>'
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
  const t = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
  if (!t) return;
  if (t.dataset.act === 'att') {
    const cid = t.dataset.cid;
    portalTeacher.changes[cid] = Object.assign({}, portalTeacher.changes[cid] || {}, { [t.dataset.sid]: t.dataset.v || '' });
    renderPortal();
  } else if (t.dataset.act === 'saveAtt') {
    saveAtt(t.dataset.cid);
  }
}

async function portalChange(e){
  const t = e.target;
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
