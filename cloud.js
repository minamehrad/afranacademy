/* AFRAN MANAGER cloud layer: single-user login (Mina), offline-first sync with Supabase. Fill in the two values below. */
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
  if (!o) { o = document.createElement('div'); o.id = 'lg'; o.style.cssText = 'position:fixed;inset:0;z-index:99;background:var(--bg);display:flex;align-items:center;justify-content:center;padding:16px'; document.body.appendChild(o); }
  o.innerHTML = '<form class="card" style="width:100%;max-width:360px"><img src="logo-96.png" alt="" style="display:block;width:96px;height:96px;border-radius:50%;margin:4px auto 8px"><h3 style="color:var(--p);text-align:center">ورود به AFRAN MANAGER</h3><p class="muted" id="lm">' + (msg || '') + '</p><label>ایمیل<br><input id="le" type="email" style="width:100%"></label><br><label>رمز عبور<br><input id="lp" type="password" style="width:100%"></label><button class="pri" style="width:100%;margin-top:12px">ورود</button></form>';
  o.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const { error } = await sb.auth.signInWithPassword({ email:document.getElementById('le').value.trim(), password:document.getElementById('lp').value });
    if (error) document.getElementById('lm').textContent = 'ایمیل یا رمز عبور درست نیست.'; else start();
  };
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
