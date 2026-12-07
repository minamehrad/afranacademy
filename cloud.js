/* AFRAN MANAGER cloud layer: single-user login (Mina), offline-first sync with Supabase.
   + Student & Teacher portal (username = mobile number + PIN, read-only). */
const SB_URL = 'https://nqqjvnndcbsyczpvypyj.supabase.co', SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5xcWp2bm5kY2JzeWN6cHZ5cHlqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU4MDU1MjUsImV4cCI6MjExMTM4MTUyNX0.3lPlsWKQTRR3JYzfI30SOzOL3ZqSqz5CPbNHOQ0hrTE';
const sb = supabase.createClient(SB_URL, SB_KEY);
const CK = 'afran-cloud', COLS = { t:'teachers', s:'students', c:'classes', p:'pay', e:'expenses', sa:'salaries', sh:'shares', h:'holidays', m:'memos', w:'works' };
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
    if (del.length) { const { error } = await sb.from('docs').delete().in('id', del); if (!error) del.forEach(id => { delete st.snap[id]; }); }
  } catch (e) { return setSync('⏳ در انتظار اتصال'); }
  saveSt(); setSync('✓ همگام');
}
window.cloudPush = () => { clearTimeout(timer); timer = setTimeout(doPush, 400); };

async function doPull() {
  if (!ok || !navigator.onLine) return;
  try {
    const ids = await sb.from('docs').select('id'), ch = await sb.from('docs').select('*').gt('updated_at', st.last).order('updated_at');
    if (ids.error || ch.error) return;
    const cur = toDocs(db), have = new Set(ids.data.map(r => r.id));
    ch.data.forEach(r => {
      if (st.snap[r.id] !== undefined && cur[r.id] && JSON.stringify(cur[r.id].data) !== st.snap[r.id]) return;
      applyDoc(r.kind, r.data); st.snap[r.id] = JSON.stringify(r.data); st.last = r.updated_at;
    });
    Object.keys(st.snap).forEach(id => { if (!have.has(id) && cur[id] && JSON.stringify(cur[id].data) === st.snap[id]) { dropDoc(id); delete st.snap[id]; } });
    db = fill(db); localStorage.setItem(K, JSON.stringify(db)); saveSt(); render();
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
window.addEventListener('online', async () => { await doPush(); doPull(); });
window.addEventListener('offline', () => setSync('⏳ آفلاین'));
setInterval(doPull, 60000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
start();

/* ============ پورتال هنرجو و استاد (فقط‌خواندنی) ============ */
function portalLoginUI(){
  let o = document.getElementById('lg');
  if (!o) { o = document.createElement('div'); o.id = 'lg'; o.style.cssText = 'position:fixed;inset:0;z-index:99;background:var(--bg);display:flex;align-items:center;justify-content:center;padding:16px;overflow:auto'; document.body.appendChild(o); }
  let role = 's';
  o.innerHTML = '<div class="card" style="width:100%;max-width:360px"><img src="logo-96.png" alt="" style="display:block;width:80px;height:80px;border-radius:50%;margin:4px auto 8px"><h3 style="color:var(--p);text-align:center">ورود به پورتال</h3><div class="seg" style="justify-content:center;margin-bottom:8px"><button id="ptS" class="on">هنرجو</button><button id="ptT">استاد</button></div><form id="pf"><label>نام کاربری (شمارهٔ موبایل)<br><input id="pun" style="width:100%" autocomplete="username" inputmode="text"></label><br><label>رمز<br><input id="ppw" type="password" inputmode="numeric" maxlength="10" style="width:100%" autocomplete="current-password"></label><p class="muted" id="pem" style="min-height:18px;text-align:center"></p><button class="pri" style="width:100%">ورود</button></form><button id="pBack" style="width:100%;margin-top:8px;background:transparent;color:var(--muted)">‹ برگشت به ورود مدیر</button></div>';
  const setRole = r => { role = r; document.getElementById('ptS').classList.toggle('on', r==='s'); document.getElementById('ptT').classList.toggle('on', r==='t'); document.getElementById('pun').value=''; document.getElementById('ppw').value=''; document.getElementById('pem').textContent=''; document.getElementById('pun').focus(); };
  document.getElementById('ptS').onclick = () => setRole('s');
  document.getElementById('ptT').onclick = () => setRole('t');
  document.getElementById('pBack').onclick = () => { o.remove(); loginUI(); };
  document.getElementById('pf').onsubmit = async e => {
    e.preventDefault();
    const un = normUn(document.getElementById('pun').value), pin = digitsEn(document.getElementById('ppw').value).trim();
    if (!un || !pin) { document.getElementById('pem').textContent = 'نام کاربری و رمز را وارد کنید.'; return; }
    if (!navigator.onLine) { document.getElementById('pem').textContent = 'برای ورود به پورتال به اینترنت نیاز است.'; return; }
    document.getElementById('pem').textContent = 'در حال بررسی...';
    try {
      const fn = role === 's' ? 'student_portal' : 'teacher_portal';
      const { data, error } = await sb.rpc(fn, { p_un: un, p_pin: pin });
      if (error) { document.getElementById('pem').textContent = 'خطا در اتصال.'; return; }
      if (!data || !data.ok) { document.getElementById('pem').textContent = (data && data.err) ? data.err : 'ورود ناموفق.'; return; }
      renderPortal(role, data, { un:un, pin:pin });
    } catch (ex) { document.getElementById('pem').textContent = 'اتصال اینترنت لازم است.'; }
  };
  document.getElementById('pun').focus();
}

/* حضور و غیاب امروز برای استاد (کلاس‌های مشارکتیِ فقط‌پرداختی حضور و غیاب ندارند) */
function pToday(d, cred){
  const w = parseDay(today).getDay(), partner = d.share === '5';
  const list = (d.classes || []).filter(c => c.active !== 'false' && (c.days || []).includes(w) && !(c.cancel || []).includes(today) && !(partner && +c.nteach === 1));
  let h = '<div class="card"><h4>حضور و غیاب امروز · ' + esc(fmt(today)) + '</h4>';
  if (!list.length) h += '<p class="muted">امروز کلاسی برای ثبت حضور و غیاب ندارید.</p>';
  list.forEach(c => {
    const marks = (c.marks || {})[today] || {}, t = (c.times && c.times[w]) || {}, st = t.start || c.start || '', en = t.end || c.end || '', stu = c.students || [];
    h += '<div class="sub"><b>' + esc(c.subject || c.name || '-') + '</b>' + (st ? ' (' + esc(st) + (en ? ' تا ' + esc(en) : '') + ')' : '');
    stu.forEach(s => {
      const v = marks[s.id] || '';
      h += '<div class="stu"><span>' + esc(s.name || '-') + '</span><div class="seg"><button class="ok' + (v === 'p' ? ' on' : '') + '" data-pm="p" data-c="' + esc(c.id) + '" data-s="' + esc(s.id) + '">حاضر</button><button class="bad' + (v === 'a' ? ' on' : '') + '" data-pm="a" data-c="' + esc(c.id) + '" data-s="' + esc(s.id) + '">غایب</button></div></div>';
    });
    if (!stu.length) h += '<p class="muted">هنرجویی در این کلاس نیست.</p>';
    h += '</div>';
  });
  return h + '<p class="muted" id="pmMsg" style="min-height:18px;text-align:center"></p></div>';
}
function pBindMarks(o, d, cred){
  if (!cred) return;
  o.querySelectorAll('[data-pm]').forEach(btn => { btn.onclick = async () => {
    const msg = document.getElementById('pmMsg'), v = btn.classList.contains('on') ? '' : btn.dataset.pm;
    if (!navigator.onLine) { msg.textContent = 'برای ثبت به اینترنت نیاز است.'; return; }
    msg.textContent = 'در حال ثبت...';
    try {
      const { data, error } = await sb.rpc('teacher_mark', { p_un:cred.un, p_pin:cred.pin, p_date:today, p_cid:btn.dataset.c, p_sid:btn.dataset.s, p_status:v });
      if (error || !data || !data.ok) { msg.textContent = (data && data.err) ? data.err : 'ثبت نشد' + (error ? ': ' + error.message : ''); return; }
      btn.parentElement.querySelectorAll('button').forEach(b => b.classList.remove('on')); if (v) btn.classList.add('on');
      const cl = (d.classes || []).find(x => x.id === btn.dataset.c);
      if (cl) { cl.marks = cl.marks || {}; (cl.marks[today] = cl.marks[today] || {})[btn.dataset.s] = v; }
      msg.textContent = 'ثبت شد ✓';
    } catch (e) { msg.textContent = 'اتصال اینترنت لازم است.'; }
  }; });
}

/* برنامه‌ی هر روز با ساعت مخصوص همان روز */
function pSched(c){
  const ORDER = [6, 0, 1, 2, 3, 4, 5];
  return (c.days || []).slice().sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)).map(di => {
    const t = (c.times && c.times[di]) || {}, s = t.start || c.start || '', e = t.end || c.end || '';
    return DAYS[di] + (s ? ' ' + s + (e ? ' تا ' + e : '') : '');
  }).join('، ');
}

function renderPortal(role, d, cred){
  const o = document.getElementById('lg');
  let h = '<div class="card" style="width:100%;max-width:480px;max-height:90vh;overflow:auto"><div style="text-align:center;margin-bottom:6px"><img src="logo-96.png" alt="" style="width:56px;height:56px;border-radius:50%"><h3 style="color:var(--p);margin:4px 0 0">' + (role==='s' ? 'پورتال هنرجو' : 'پورتال استاد') + '</h3><p class="muted">سلام ' + esc(d.name) + (d.role ? ' · ' + esc(d.role) : '') + '</p></div>';

  if (role === 's') {
    // --- برنامه‌ی هنرجو (گروه‌بندی بر اساس روز) ---
    const cls = d.classes || [];
    const WEEK_ORDER = [6, 0, 1, 2, 3, 4, 5];
    const lines = [];
    cls.forEach(c => (c.days || []).forEach(di => { const tt = (c.times && c.times[di]) || {}; lines.push({ di:di, subject:c.subject || c.name || '-', teacher:c.teacher || '-', start:tt.start || c.start || '', end:tt.end || c.end || '', active:c.active }); }));
    lines.sort((a,b) => { const ai = WEEK_ORDER.indexOf(a.di), bi = WEEK_ORDER.indexOf(b.di); if (ai !== bi) return ai - bi; return (a.start || '').localeCompare(b.start || ''); });
    h += '<div class="card"><h4>برنامه‌ی من</h4>';
    if (!lines.length) h += '<p class="muted">هنوز در کلاسی ثبت نشده‌اید.</p>';
    lines.forEach(x => {
      h += '<div class="sub"><b>' + esc(DAYS[x.di]) + '</b> — رشته: ' + esc(x.subject) + ' — استاد: ' + esc(x.teacher) + (x.start ? ' (' + esc(x.start) + (x.end ? ' تا ' + esc(x.end) : '') + ')' : '') + (x.active === 'false' ? ' <span class="tag mut">غیرفعال</span>' : '') + '</div>';
    });
    h += '</div>';

    // --- وضعیت شهریه ---
    const net = (+d.fee || 0) - (+d.discount || 0);
    const pays = d.pays || [];
    const byMonth = {};
    pays.forEach(p => { byMonth[p.month] = (byMonth[p.month] || 0) + (+p.amount || 0); });
    h += '<div class="card"><h4>وضعیت شهریه</h4>';
    if (net) {
      h += '<p class="muted">شهریه ماهانه: ' + money(net) + ' ت</p>';
      if (d.start) {
        let m = jym(d.start), cur = jym(today), n = 0;
        while (m <= cur && n < 24) {
          const pd = byMonth[m] || 0;
          const tag = pd >= net ? '<span class="tag ok">پرداخت شد</span>' : pd > 0 ? '<span class="tag warn">ناقص (' + money(pd) + ' ت)</span>' : '<span class="tag bad">پرداخت‌نشده</span>';
          h += '<div class="stu"><span>' + esc(jLabel(m)) + '</span>' + tag + '</div>';
          m = nextJ(m); n++;
        }
      }
    } else {
      h += '<p class="muted">شهریه‌ای برای شما ثبت نشده است.</p>';
    }
    h += '</div>';

    // --- حضور و غیاب ---
    const att = d.att || [];
    h += '<div class="card"><h4>حضور و غیاب</h4>';
    if (!att.length) h += '<p class="muted">هنوز جلسه‌ای ثبت نشده.</p>';
    att.slice().sort((a,b) => (b.date||'').localeCompare(a.date||'')).slice(0, 24).forEach(a => {
      const stt = ST[a.status] || ['', 'mut'];
      h += '<div class="stu"><span>' + esc(fmt(a.date)) + ' · ' + esc(a.cls || '-') + '</span><span class="tag ' + stt[1] + '">' + stt[0] + '</span></div>';
    });
    h += '</div>';
  } else {
    // --- پورتال استاد: گروه‌بندی بر اساس رشته + کلاس‌ها + هنرجویان ---
    h += pToday(d, cred);
    const cls = d.classes || [];
    const subs = [...new Set(cls.map(c => c.subject || c.name || '-'))].sort((a,b) => (a||'').localeCompare(b||''));
    h += '<div class="card"><h4>رشته‌های من (' + subs.length + ')</h4>';
    if (!cls.length) h += '<p class="muted">کلاسی برای شما ثبت نشده.</p>';
    subs.forEach(sub => {
      const cs = cls.filter(c => (c.subject || c.name || '-') === sub);
      const allStu = [...new Set(cs.flatMap(c => (c.students || []).map(s => s.name || '-')))];
      h += '<div class="sub"><b>رشته: ' + esc(sub) + '</b> · ' + money(cs.length) + ' کلاس · ' + money(allStu.length) + ' هنرجو</div>';
      cs.forEach(c => {
        const days = (c.days || []).map(i => DAYS[i]).join('، ');
        const cst = c.students || [];
        h += '<div class="sub" style="margin-right:12px"><small><b>' + esc(pSched(c) || 'بدون روز') + '</b>' + (c.active === 'false' ? ' <span class="tag mut">غیرفعال</span>' : '') + ' · ' + money(cst.length) + ' هنرجو</small>' + (cst.length ? '<div class="muted" style="margin:3px 0 2px">' + cst.map(s => esc(s.name || '-')).join('، ') + '</div>' : '<div class="muted" style="margin:3px 0 2px">هنرجویی نیست.</div>') + '</div>';
      });
    });
    h += '</div>';
  }

  h += '<button id="pOut" style="width:100%;margin-top:12px">خروج از پورتال</button></div>';
  o.innerHTML = h;
  o.scrollTop = 0;
  if (role === 't') pBindMarks(o, d, cred);
  document.getElementById('pOut').onclick = () => { o.innerHTML = ''; portalLoginUI(); };
}
