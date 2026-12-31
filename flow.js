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
  var hist = [], phist = [];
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
  function showPortal(k){ portalTab = k; const o = portalOverlay(); portalShow(o); o.scrollTop = 0; o.querySelectorAll('#pNav [data-ptab]').forEach(b => b.classList.toggle('on', b.dataset.ptab === k)); }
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

  /* سوایپ اسلایدی: صفحه همراه انگشت می‌رود و صفحهٔ بعدی/قبلی کنارش وارد می‌شود */
  const EASE = 'cubic-bezier(.22,.8,.3,1)', MS = 230;
  const busy = el => {
    if (el.closest('input,select,textarea,[data-swipe],nav,#bb,#pNav,.mbg')) return true;
    for (; el && el !== document.body; el = el.parentElement)
      if (el.scrollWidth > el.clientWidth + 4 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
    return false;
  };
  const css = document.createElement('style');
  css.textContent = 'html.af-drag,html.af-drag body{overflow-x:clip!important}.af-slide #bb button.on .bi,.af-slide #bb button.on::after{background:transparent!important;box-shadow:none!important;border-color:transparent!important;color:var(--p)!important;transition:none!important}';
  document.head.appendChild(css);

  /* برجستگیِ تب که نرم بین دو دکمه می‌لغزد */
  function makeLens(bar, from, to){
    if (!bar || !from || !to || document.documentElement.dataset.theme === 'neon') return null;
    const ic = b => b.querySelector('.bi,.ic') || b;
    const a = ic(from).getBoundingClientRect(), b = ic(to).getBoundingClientRect(), r = bar.getBoundingClientRect(), cs0 = getComputedStyle(ic(from));
    if (!a.width || !b.width) return null;
    const l = document.createElement('i');
    const clear = cs0.backgroundImage === 'none' && cs0.backgroundColor === 'rgba(0, 0, 0, 0)';
    l.style.cssText = 'position:absolute;pointer-events:none;z-index:-1;left:' + (a.left - r.left - bar.clientLeft + bar.scrollLeft) + 'px;top:' + (a.top - r.top - bar.clientTop) + 'px;width:' + a.width + 'px;height:' + a.height + 'px;border-radius:' + cs0.borderRadius + ';box-shadow:' + cs0.boxShadow + ';background:' + (clear ? 'var(--p)' : cs0.background) + (clear ? ';opacity:.16' : '');
    if (getComputedStyle(bar).position === 'static') bar.style.position = 'relative';
    bar.appendChild(l);
    return { el: l, dx: b.left - a.left };
  }

  let g = null, moving = false;
  const view = () => portalOpen() ? document.querySelector('#lg #pBody') : document.getElementById('view');
  const apply = st => { backing = true; cc = st.cc; cs = st.cs; ct = st.ct; csub = st.csub; go(st.tab); backing = false; last = snap(); };

  function plan(edge, sign){
    const portal = portalOpen();
    if (!portal && document.getElementById('lg')) return null;
    const bar = document.querySelector(portal ? '#pNav' : '#bb'), attr = portal ? 'ptab' : 'tab';
    const btn = k => bar && [...bar.querySelectorAll('[data-' + attr + ']')].find(b => b.dataset[attr] === k);
    const grp = k => ({ cdet: 'cls', prof: 'stu', tprof: 'mgmt' })[k] || k;
    const prev = portal ? portalTab : snap();
    let next;
    if (edge) next = (portal ? phist : hist).slice(-1)[0];
    else {
      let list = [...document.querySelectorAll(portal ? '#pNav [data-ptab]' : '#bb [data-tab]')];
      if (!portal && !list.some(b => b.dataset.tab === tab)) list = [...document.querySelectorAll('nav [data-tab]')];
      const i = list.findIndex(b => b.dataset[attr] === (portal ? portalTab : tab));
      const n = i < 0 ? null : list[i + sign];
      if (n) next = portal ? n.dataset.ptab : Object.assign(snap(), { tab: n.dataset.tab, csub: null });
    }
    if (!next) return { portal, none: true };
    return { portal, edge, prev, next, bar, from: btn(portal ? prev : grp(prev.tab)), to: btn(portal ? next : grp(next.tab)) };
  }

  function begin(sign){
    const p = plan(g.edge && (g.edgeSide === sign), sign), el = view();
    if (!p || !el) { g = null; return; }
    g.p = p; g.sign = sign; g.el = el; g.w = innerWidth; g.y = scrollY;
    el.style.animation = 'none';
    document.documentElement.classList.add('af-drag');
    if (p.none) return;
    const r = el.getBoundingClientRect(), ghost = el.cloneNode(true);
    ghost.classList.remove('fx');
    g.sy = p.portal ? portalOverlay().scrollTop : scrollY;
    const st = getComputedStyle(el);
    ['display', 'gridTemplateColumns', 'columnGap', 'alignContent', 'padding'].forEach(k => ghost.style[k] = st[k]);
    Object.assign(ghost.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', margin: '0', zIndex: '1', pointerEvents: 'none', animation: 'none' });
    el.parentElement.appendChild(ghost);
    const gr = ghost.getBoundingClientRect();
    ghost.style.left = 2 * r.left - gr.left + 'px'; ghost.style.top = 2 * r.top - gr.top + 'px';
    g.ghost = ghost;
    if (p.portal) { showPortal(p.next); }
    else { apply(p.next); document.getElementById('view').classList.remove('fx'); window.scrollTo(0, 0); }
    document.documentElement.classList.add('af-slide');
    g.lens = makeLens(p.bar, p.from, p.to);
    if (!g.lens) document.documentElement.classList.remove('af-slide');
  }

  function place(x){
    const { el, ghost, sign, w, lens } = g;
    if (!ghost) { el.style.transform = 'translate3d(' + x * .18 + 'px,0,0)'; return; }
    ghost.style.transform = 'translate3d(' + x + 'px,0,0)';
    el.style.transform = 'translate3d(' + (x - sign * w) + 'px,0,0)';
    if (lens) lens.el.style.transform = 'translateX(' + lens.dx * Math.min(1, Math.abs(x) / w) + 'px)';
  }

  function finish(ok){
    const s = g; if (!s) return;
    if (!s.p) { g = null; return; }
    moving = true;
    ok = ok && !s.p.none;
    [s.el, s.ghost, s.lens && s.lens.el].forEach(n => { if (n) n.style.transition = 'transform ' + MS + 'ms ' + EASE; });
    place(ok ? s.sign * s.w : 0);
    setTimeout(() => {
      const p = s.p;
      [s.el, s.ghost].forEach(n => { if (n) { n.style.transition = ''; } });
      if (s.ghost) s.ghost.remove();
      if (s.lens) s.lens.el.remove();
      document.documentElement.classList.remove('af-slide');
      s.el.style.transform = ''; s.el.style.animation = '';
      document.documentElement.classList.remove('af-drag');
      if (s.ghost) {
        if (!ok) {
          if (p.portal) { showPortal(p.prev); portalOverlay().scrollTop = s.sy; }
          else { apply(p.prev); document.getElementById('view').classList.remove('fx'); window.scrollTo(0, s.y); }
        } else {
          const h = p.portal ? phist : hist;
          if (p.edge) h.pop(); else { h.push(p.prev); history.pushState({ afran: 1 }, ''); }
        }
      }
      g = null; moving = false;
    }, MS + 20);
  }

  addEventListener('touchstart', e => {
    if (moving) return;
    if (g) return finish(false);
    const t = e.touches[0];
    if (e.touches.length !== 1 || document.querySelector('.mbg') || busy(e.target)) return;
    const side = t.clientX > innerWidth - 28 ? -1 : t.clientX < 28 ? 1 : 0;
    g = { x: t.clientX, y0: t.clientY, t: Date.now(), edge: !!side, edgeSide: side };
    listen(e.target);
  }, { passive: true });
  /* شنونده‌ها روی خودِ عنصر لمس‌شده‌اند: با بازسازی صفحه، رویدادِ عنصرِ جداشده به window نمی‌رسد */
  const move = e => {
    if (!g || moving) return;
    const t = e.touches[0], dx = t.clientX - g.x, dy = t.clientY - g.y0;
    if (!g.p) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { g = null; return; }
      if (Math.abs(dx) < 12 || Math.abs(dx) < 1.5 * Math.abs(dy)) return;
      begin(Math.sign(dx));
      if (!g) return;
    }
    if (e.cancelable) e.preventDefault();
    g.dx = dx * g.sign > 0 ? dx : 0;
    place(g.dx);
  };
  const end = cancel => () => {
    if (!g || moving) return;
    const d = Math.abs(g.dx || 0), v = d / Math.max(1, Date.now() - g.t);
    finish(!cancel && (d > g.w * .3 || (d > 35 && v > .35)));
  };
  const done = end(false), abort = end(true);
  function listen(n){
    const off = () => { n.removeEventListener('touchmove', move); n.removeEventListener('touchend', up); n.removeEventListener('touchcancel', cancel); };
    const up = () => { off(); done(); }, cancel = () => { off(); abort(); };
    n.addEventListener('touchmove', move, { passive: false });
    n.addEventListener('touchend', up);
    n.addEventListener('touchcancel', cancel);
  }
})();
