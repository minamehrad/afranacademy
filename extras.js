/* ابزارهای مدیر: شهریه از ماهِ…، یادآوری گروهی، خلاصهٔ ماه، حساب والدین، هشدار تکراری */
(() => {
  const months = () => { const a = [jym(today)]; while (a.length < 4) a.push(nextJ(a[a.length - 1])); return a; };
  const opts = a => a.map(m => '<option value="' + m + '">' + jLabel(m) + '</option>').join('');
  const parentPays = () => db.memos.filter(m => m.type === 'parents');
  const sum = a => a.reduce((n, x) => n + (+x.amount || 0), 0);
  const close = () => document.querySelectorAll('.xbg').forEach(e => e.remove());
  function panel(title, body){
    close();
    const d = document.createElement('div'); d.className = 'mbg xbg';
    d.innerHTML = '<div class="modal"><h3>' + title + '</h3>' + body + '<button type="button" data-x="close" style="width:100%;margin-top:8px">بستن</button></div>';
    document.body.appendChild(d);
  }
  const views = {
    fee(){
      panel('شهریهٔ جدید از ماهِ…', '<label>کلاس<select id="xfc">' + db.classes.filter(c => c.active !== false).map(c => '<option value="' + c.id + '">' + esc(c.name) + ' (' + money(c.fee || 0) + (c.nextFee ? ' ← ' + money(c.nextFee.amount) + ' از ' + jLabel(c.nextFee.month) : '') + ')</option>').join('') + '</select></label><label>از ماه<select id="xfm">' + opts(months().slice(1)) + '</select></label><label>مبلغ جدید (تومان)<input id="xfa" inputmode="numeric"></label><p class="muted">برای لغو، مبلغ را خالی ثبت کنید.</p><button type="button" class="pri" data-x="saveFee">ثبت</button>');
    },
    remind(){
      const m = jym(today), rows = db.students.map(s => ({ s, left: Fin.statement(db, s.id, today).debt })).filter(r => r.left > 0);
      panel('یادآوری شهریه (' + money(rows.length) + ' نفر)', rows.map(r => {
        const tel = digitsEn(String(r.s.parent || r.s.phone || '')).replace(/\D/g, '').replace(/^0/, '98');
        const text = encodeURIComponent('سلام، مانده شهریهٔ ' + r.s.first + ' ' + (r.s.last || '') + ' مبلغ ' + money(r.left) + ' تومان است. آکادمی هنر افران');
        return '<div class="stu"><span>' + esc(r.s.first + ' ' + (r.s.last || '')) + ' · ' + money(r.left) + ' ت</span>' + (tel ? '<span><a href="https://wa.me/' + tel + '?text=' + text + '" target="_blank" rel="noopener">واتساپ</a> · <a href="sms:+' + tel + '?&body=' + text + '">پیامک</a></span>' : '<small>بدون شماره</small>') + '</div>';
      }).join('') || '<p>بدهکاری ندارید.</p>');
    },
    sum(m){
      m = m || jym(today);
      const R = Fin.cashReport(db, [m], { today }), inM = a => a.filter(x => x.date && x.date <= today && jym(x.date) === m);
      const rows = [['دریافتی نقدی', R.totalCash], ['هزینه‌ها', R.expenses], ['حقوق و پرداخت استادها', sum(db.salaries.filter(s => Fin.cashMonth(s) === m))], ['سهم والدین', R.parentsShare], ['تسویه‌شده با والدین', sum(inM(parentPays()))], ['کل بدهی شهریه (امروز)', Fin.receivables(db, today).total]];
      panel('خلاصهٔ ماه', '<select id="xsm">' + opts([jym(today), Fin.prevJ(jym(today)), Fin.prevJ(Fin.prevJ(jym(today)))]).replace('value="' + m + '"', 'value="' + m + '" selected') + '</select>' + rows.map(r => '<div class="stu"><span>' + r[0] + '</span><b>' + money(r[1]) + ' ت</b></div>').join('') + '<button type="button" class="pri" data-x="copy">کپی متن</button><textarea id="xst" rows="7" readonly>' + 'خلاصهٔ ' + jLabel(m) + '\n' + rows.map(r => r[0] + ': ' + money(r[1]) + ' تومان').join('\n') + '</textarea>');
    },
    par(){
      const share = Fin.cashReport(db, Fin.cashKeys(db, today), { today }).parentsShare, paid = sum(parentPays());
      panel('حساب والدین', [['کل سهم', share], ['تسویه‌شده', paid], ['مانده', share - paid]].map(r => '<div class="stu"><span>' + r[0] + '</span><b>' + money(r[1]) + ' ت</b></div>').join('') + '<label>مبلغ تسویه<input id="xpa" inputmode="numeric"></label><label>روش<select id="xpm"><option>کارت به کارت</option><option>نقدی</option><option>سایر</option></select></label><button type="button" class="pri" data-x="savePar">ثبت تسویه (تاریخ امروز)</button>'
        + parentPays().slice().reverse().map(p => '<div class="stu"><span>' + fmt(p.date) + ' · ' + esc(p.method) + '</span><span><b>' + money(p.amount) + ' ت</b> <button type="button" data-x="delPar" data-id="' + p.id + '">حذف</button></span></div>').join(''));
    }
  };
  const num = id => +digitsEn(document.getElementById(id).value).replace(/[^0-9]/g, '');
  const val = id => document.getElementById(id).value;
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-x]'); if (!b) return;
    const a = b.dataset.x;
    if (views[a]) return views[a]();
    if (a === 'close') return close();
    if (a === 'copy') { const t = document.getElementById('xst'); t.select(); navigator.clipboard && navigator.clipboard.writeText(t.value); return toast('کپی شد'); }
    if (a === 'saveFee') {
      const c = db.classes.find(c => c.id === val('xfc')), n = num('xfa'); if (!c) return;
      if (n) c.nextFee = { month: val('xfm'), amount: n }; else delete c.nextFee;
    } else if (a === 'savePar') {
      const n = num('xpa'); if (!n || !confirm('تسویهٔ ' + money(n) + ' تومان با والدین ثبت شود؟')) return;
      db.memos.push({ id: uid(), date: today, type: 'parents', amount: n, method: val('xpm'), text: 'تسویه با والدین: ' + money(n) + ' تومان' });
    } else if (a === 'delPar') {
      if (!confirm('این تسویه حذف شود؟')) return;
      db.memos = db.memos.filter(m => m.id !== b.dataset.id);
    } else return;
    save(); render(); close(); toast('ثبت شد ✓');
  });
  document.addEventListener('change', e => { if (e.target.id === 'xsm') views.sum(e.target.value); });

  const add = Fin.addTx;
  Fin.addTx = (d, coll, tx, ...r) => {
    if (coll === 'pay' && d.pay.some(p => p.sid === tx.sid && p.month === tx.month && +p.amount === +tx.amount)
      && !confirm('برای این هنرجو و همین ماه، مبلغ ' + money(tx.amount) + ' تومان قبلاً ثبت شده است. دوباره ثبت شود؟')) return { ok: false, error: 'duplicate' };
    return add(d, coll, tx, ...r);
  };
  /* وقتی ماهش رسید، مبلغ جدید شهریهٔ خود کلاس می‌شود (ماه‌های قبل اول ثبت و ثابت می‌شوند) */
  function promote(){
    const due = db.classes.filter(c => c.nextFee && c.nextFee.month <= jym(today));
    if (!due.length) return;
    syncDues();
    due.forEach(c => { c.fee = c.nextFee.amount; delete c.nextFee; });
    save(); render();
  }
  setInterval(promote, 60000);
  const dash = vDash0;
  vDash0 = (...a) => '<div class="card"><h4>ابزارها</h4><div class="row"><button data-x="remind">یادآوری شهریه</button><button data-x="sum">خلاصهٔ ماه</button><button data-x="par">حساب والدین</button><button data-x="fee">شهریه از ماهِ…</button></div></div>' + dash(...a);
  render(); promote();
})();
