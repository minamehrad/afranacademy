/* flow.js — سوایپ صفحه‌ها، بازگشت، و ارتباط استاد ↔ کلاس ↔ هنرجو. فقط نمایش؛ داده و محاسبات مالی تغییر نمی‌کند. */
(function(){
  const card = (t, b) => '<div class="card"><h4>' + t + '</h4>' + b + '</div>';
  const link = (act, id, text) => '<button class="lnk" data-act="' + act + '" data-id="' + esc(id) + '">' + esc(text) + '</button>';
  const clsLinks = list => list.map(c => link('open', c.id, c.name || c.subject)).join('، ') || '<span class="tag warn">بدون کلاس</span>';

  /* هنرجوهای استاد: عضو کلاس‌هایش + ثبت‌شده با نام او ولی بدون کلاسِ او */
  function teacherStudents(tid){
    const mine = db.classes.filter(c => c.teachers.includes(tid) && !clsShare(c));
    return db.students.map(s => ({ s, cls: mine.filter(c => c.students.includes(s.id)) }))
      .filter(x => x.cls.length || x.s.teacher === tid)
      .sort((a, b) => nm(a.s).localeCompare(nm(b.s), 'fa'));
  }
  const tp = V.tprof;
  V.tprof = function(){
    const h = tp(), t = curT();
    if (!t || tab !== 'tprof' || t.share === '5') return h;
    const L = teacherStudents(t.id), inCls = L.filter(x => x.cls.length);
    const rows = L.map(({ s, cls }) => {
      const d = debt(s);
      return '<div class="sub"><div class="rowb">' + link('prof', s.id, nm(s)) + '<span class="tag ' + (d > 0 ? 'bad' : 'ok') + '">' + (d > 0 ? 'بدهی کل ' + money(d) + ' ت' : 'تسویه') + '</span></div>'
        + '<div class="muted">' + (s.active ? '' : 'غیرفعال · ') + 'کلاس‌ها: ' + clsLinks(cls) + ' · شهریه ماهانه (همه کلاس‌ها): ' + money(classFeeSum(s)) + ' ت</div></div>';
    }).join('');
    const sum = 'کل ' + money(L.length) + ' · فعال در کلاس ' + money(inCls.filter(x => x.s.active).length) + ' · غیرفعال ' + money(L.filter(x => !x.s.active).length) + ' · بدون کلاس ' + money(L.length - inCls.length);
    return h + card('هنرجوهای این استاد', '<p class="muted">' + sum + '</p>' + (rows || '<p class="muted">هنرجویی نیست.</p>'));
  };
  const cd = V.cdet;
  V.cdet = function(){
    const h = cd(), c = !csub && curC();
    return c ? h + card('استاد کلاس', c.teachers.map(id => link('tprof', id, tname(id))).join('، ') || '—') : h;
  };
  const pr = V.prof;
  V.prof = function(){
    const h = pr(), s = curS();
    if (!s) return h;
    return h + card('کلاس‌ها و اساتید', classesOf(s.id).map(c => '<div class="sub">' + link('open', c.id, c.name || c.subject) + ' · استاد: ' + c.teachers.map(id => link('tprof', id, tname(id))).join('، ') + '</div>').join('') || '<p class="muted">در هیچ کلاسی نیست.</p>');
  };

  /* تاریخچهٔ صفحه‌ها */
  const snap = () => ({ tab, cc, cs, ct, csub });
  const hist = [], phist = [];
  let last = snap(), backing = false;
  const rd = render;
  render = function(){
    const now = snap();
    if (!backing && JSON.stringify(now) !== JSON.stringify(last)) { hist.push(last); history.pushState({ afran: 1 }, ''); }
    last = now; rd();
  };
  const portalOpen = () => !!document.querySelector('#lg #pNav');
  function back(){
    const m = document.querySelector('.mbg');
    if (m) return m.remove();
    if (portalOpen()) { const p = phist.pop(); if (p) showPortal(p); return; }
    const p = hist.pop(); if (!p) return;
    backing = true; cc = p.cc; cs = p.cs; ct = p.ct; csub = p.csub; go(p.tab); backing = false;
  }
  addEventListener('popstate', back);

  /* پرتال استاد */
  function showPortal(k){ portalTab = k; const o = portalOverlay(); portalShow(o); o.scrollTop = 0; }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-ptab]');
    if (b && b.dataset.ptab !== portalTab) { phist.push(portalTab); history.pushState({ afran: 1 }, ''); }
  }, true);
  function portalStudents(){
    const m = new Map();
    (portalData.classes || []).forEach(c => (c.students || []).forEach(s => {
      if (!m.has(s.id)) m.set(s.id, { s, cls: [] });
      m.get(s.id).cls.push(c);
    }));
    const x = portalX, view = !!x && x.perms.includes('view');
    const body = [...m.values()].map(({ s, cls }) => {
      const rows = view ? (x.rows || []).filter(r => r.sid === s.id).sort((a, b) => b.month.localeCompare(a.month)) : [];
      const owe = rows.reduce((n, r) => n + Math.max(0, r.due - r.paid), 0);
      return '<details class="sub"><summary><b>' + esc(s.name) + '</b> ' + (view ? '<span class="tag ' + (owe ? 'bad' : 'ok') + '">' + (owe ? 'مانده ' + money(owe) + ' ت' : 'تسویه') + '</span>' : '') + '</summary>'
        + '<div class="muted">کلاس‌ها: ' + esc(cls.map(c => c.name).join('، ')) + '</div>'
        + rows.map(r => '<div class="stu"><span>' + esc(jLabel(r.month) + ' · ' + ((cls.find(c => c.id === r.cid) || {}).name || '')) + '</span><b>شهریه ' + money(r.due) + ' · پرداخت ' + money(r.paid) + '</b></div>').join('') + '</details>';
    }).join('');
    return (view ? '' : '<p class="muted">نمایش شهریه نیاز به دسترسی «مشاهده» از طرف مدیر دارد.</p>') + (body || '<p class="muted">هنرجویی نیست.</p>');
  }
  const rp = renderPortal;
  renderPortal = function(){
    rp();
    if (portalRole !== 't') return;
    const o = portalOverlay(), el = document.createElement('div');
    el.className = 'card'; el.dataset.tab = 'stu';
    el.innerHTML = '<h4>هنرجوهای من و کلاس‌هایشان</h4>' + portalStudents();
    o.querySelector('#pBody').prepend(el);
    portalShow(o);
  };
  const st = document.createElement('style');
  st.textContent = '#lg #pBody>.card,#lg #pHome .card{border-radius:18px;box-shadow:0 4px 16px rgba(0,0,0,.08)}#lg h4{border-right:4px solid var(--p);padding-right:8px}#lg summary{cursor:pointer;padding:6px 0}';
  document.head.appendChild(st);

  /* سوایپ: کشیدن از لبهٔ راست = برگشت؛ کشیدن در بقیهٔ صفحه = صفحهٔ کناری نوار پایین */
  let p0 = null;
  const busy = el => {
    if (el.closest('input,select,textarea,[data-swipe],nav,#bb,#pNav,.mbg')) return true;
    for (; el && el !== document.body; el = el.parentElement)
      if (el.scrollWidth > el.clientWidth + 4 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
    return false;
  };
  addEventListener('touchstart', e => {
    const t = e.touches[0];
    p0 = e.touches.length === 1 && !busy(e.target) ? { x: t.clientX, y: t.clientY, t: Date.now(), edge: t.clientX > innerWidth - 32 } : null;
  }, { passive: true });
  addEventListener('touchcancel', () => { p0 = null; }, { passive: true });
  addEventListener('touchend', e => {
    if (!p0) return;
    const t = e.changedTouches[0], dx = t.clientX - p0.x, dy = t.clientY - p0.y, s = p0;
    p0 = null;
    if (Math.abs(dx) < 70 || Math.abs(dx) < 2 * Math.abs(dy) || Date.now() - s.t > 700) return;
    if (s.edge && dx < 0) return back();
    const portal = portalOpen();
    if (!portal && document.getElementById('lg')) return; /* صفحهٔ ورود */
    const attr = portal ? 'ptab' : 'tab';
    let list = [...document.querySelectorAll(portal ? '#pNav [data-ptab]' : '#bb [data-tab]')];
    const cur = portal ? portalTab : tab;
    if (!portal && !list.some(b => b.dataset.tab === cur)) list = [...document.querySelectorAll('nav [data-tab]')];
    const i = list.findIndex(b => b.dataset[attr] === cur);
    const next = i < 0 ? null : list[i + (dx > 0 ? 1 : -1)];
    if (next) next.click();
  }, { passive: true });
})();
