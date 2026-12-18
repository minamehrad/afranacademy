const test = require('node:test');
const assert = require('node:assert/strict');
const { F, D, M, mkdb, stu, cls, pay } = require('./helpers.js');
const T0 = D.m09;
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.005, (msg || '') + ' expected ' + b + ' got ' + a);

/* ---------------------------------------------------------------- ۱ */
test('1) هنرجویی که امروز اضافه شده ولی دو سال است در آکادمی است: هیچ بدهی قبل از ماه ثبت در اپ ساخته نمی‌شود', () => {
  const db = mkdb({ students: [stu('s1', T0, { start: '2024-12-01' })], classes: [cls('A', ['fixed'], 100000, ['s1'])] });
  F.syncDues(db, T0);
  const st = F.statement(db, 's1', T0);
  assert.equal(st.months.length, 1);
  assert.equal(st.months[0].month, M.m09);
  assert.equal(st.debt, 100000);
  assert.equal(db.dues.filter(r => r.month < M.m09).length, 0);
  /* یک ماه بعد فقط ۲ ماه */
  F.syncDues(db, '2027-01-20');
  assert.equal(F.statement(db, 's1', '2027-01-20').months.length, 2);
});

/* ---------------------------------------------------------------- ۲ */
test('2) پیوستن به کلاس دوم چند ماه بعد از ثبت اولیه: ماه‌های قبل از پیوستن بدهی جدید نمی‌گیرند (حتی اگر اپ در آن ماه‌ها باز نشده باشد)', () => {
  const db = mkdb({ students: [stu('s1', D.m04)], classes: [cls('A', ['fixed'], 100000, ['s1']), cls('B', ['rental'], 50000, [])] });
  F.syncDues(db, D.m04);
  /* ماه ۰۷: هنرجو به B می‌پیوندد و اپ همان روز sync می‌کند (ماه‌های ۰۵ و ۰۶ هنوز رکورد ندارند) */
  db.classes[1].students.push('s1');
  F.syncDues(db, D.m07);
  F.syncDues(db, T0);
  const by = Object.fromEntries(F.statement(db, 's1', T0).months.map(r => [r.month, r.due]));
  assert.equal(by[M.m04], 100000); assert.equal(by[M.m05], 100000); assert.equal(by[M.m06], 100000);
  assert.equal(by[M.m07], 150000); assert.equal(by[M.m08], 150000); assert.equal(by[M.m09], 150000);
  /* حتی اگر مدت‌ها بعد sync شود و mem موجود نباشد (داده‌ی قدیمی)، ماه‌های ثبت‌شده عوض نمی‌شوند */
  db.classes.forEach(c => { c.mem = {}; });
  F.syncDues(db, '2027-02-10');
  const by2 = Object.fromEntries(F.statement(db, 's1', '2027-02-10').months.map(r => [r.month, r.due]));
  assert.equal(by2[M.m05], 100000);
});

/* ---------------------------------------------------------------- ۳ */
test('3) عدم ثبت‌نام موقت: ماه‌ها در شهریه و بدهی حساب نمی‌شوند و با بازگشت دوباره حساب می‌شوند', () => {
  const db = mkdb({ students: [stu('s1', D.m04)], classes: [cls('A', ['fixed'], 100000, ['s1'])] });
  F.syncDues(db, T0);
  const before = F.statement(db, 's1', T0).debt;
  assert.equal(before, 600000);
  F.setOff(db, 's1', [M.m05, M.m06], true);
  F.syncDues(db, T0);
  const st = F.statement(db, 's1', T0);
  assert.equal(st.debt, 400000);
  assert.equal(st.months.find(r => r.month === M.m05).status, 'off');
  F.setOff(db, 's1', [M.m06], false);
  F.syncDues(db, T0);
  assert.equal(F.statement(db, 's1', T0).debt, 500000);
});

/* ---------------------------------------------------------------- ۴ */
test('4) پرداخت‌های جزئی و چندگانه برای یک ماه', () => {
  const db = mkdb({ students: [stu('s1', T0)], classes: [cls('A', ['fixed'], 100000, ['s1'])] });
  F.syncDues(db, T0);
  assert.ok(F.addTx(db, 'pay', { sid: 's1', month: M.m09, amount: 30000, date: T0, method: 'نقدی' }, 1000).ok);
  assert.equal(F.statement(db, 's1', T0).months[0].status, 'partial');
  assert.ok(F.addTx(db, 'pay', { sid: 's1', month: M.m09, amount: 30000, date: T0, method: 'نقدی' }, 20000).ok); /* مبلغ و روز یکسان ولی نه دابل‌کلیک: مجاز */
  assert.ok(F.addTx(db, 'pay', { sid: 's1', month: M.m09, amount: 40000, date: T0, method: 'پوز' }, 30000).ok);
  const st = F.statement(db, 's1', T0);
  assert.equal(st.months[0].paid, 100000);
  assert.equal(st.months[0].status, 'paid');
  assert.equal(st.debt, 0);
  assert.equal(st.months[0].payments.length, 3);
});

/* ---------------------------------------------------------------- ۵ */
test('5) تغییر شهریه: ماه‌های گذشته و پرداخت‌های قبلی ثابت می‌مانند', () => {
  const db = mkdb({ students: [stu('s1', D.m07)], classes: [cls('A', ['fixed'], 100000, ['s1'])] });
  F.syncDues(db, D.m07);
  F.addTx(db, 'pay', { sid: 's1', month: M.m07, amount: 100000, date: D.m07, method: 'نقدی', due: 100000 }, 1);
  F.syncDues(db, T0);
  const snapshot = JSON.stringify(db.dues.filter(r => r.month <= M.m08).map(r => [r.month, r.amount]));
  db.classes[0].fee = 130000; /* افزایش شهریه */
  F.syncDues(db, T0);
  assert.equal(JSON.stringify(db.dues.filter(r => r.month <= M.m08).map(r => [r.month, r.amount])), snapshot);
  const st = F.statement(db, 's1', T0);
  assert.equal(st.months.find(r => r.month === M.m07).left, 0, 'ماه تسویه‌شده بدهکار نمی‌شود');
  assert.equal(st.months.find(r => r.month === M.m09).due, 130000, 'ماه جاری با شهریه جدید');
  assert.equal(db.pay[0].amount, 100000);
});

test('5b) تعدیل، تخفیف و بخشودگی ماهانه بدون دست‌زدن به ماه‌های دیگر', () => {
  const db = mkdb({ students: [stu('s1', D.m07)], classes: [cls('A', ['fixed'], 100000, ['s1'])] });
  F.syncDues(db, T0);
  assert.ok(F.adjustDue(db, 's1', M.m08, { discount: 30000, reason: 'تخفیف' }, T0).ok);
  assert.ok(F.adjustDue(db, 's1', M.m07, { exempt: true, reason: 'بخشودگی' }, T0).ok);
  F.syncDues(db, T0);
  const by = Object.fromEntries(F.statement(db, 's1', T0).months.map(r => [r.month, r]));
  assert.equal(by[M.m07].due, 0); assert.equal(by[M.m07].status, 'exempt');
  assert.equal(by[M.m08].due, 70000);
  assert.equal(by[M.m09].due, 100000);
  assert.equal(F.adjustDue(db, 's1', M.m08, { amount: -5 }, T0).ok, false);
});

/* ---------------------------------------------------------------- ۶ */
test('6) دو استاد در شهریه یک هنرجو: هر پرداخت به نسبت ارزش کلاس‌ها تقسیم می‌شود و کامل برای چند استاد شمرده نمی‌شود', () => {
  const db = mkdb({ students: [stu('s1', T0)], classes: [cls('A', ['fixed'], 100000, ['s1']), cls('B', ['rental'], 300000, ['s1'])] });
  F.syncDues(db, T0);
  F.addTx(db, 'pay', { sid: 's1', month: M.m09, amount: 400000, date: T0, method: 'نقدی' }, 1);
  const R = F.cashReport(db, [M.m09], { today: T0 });
  near(R.byTeacher.fixed.tuition, 100000); near(R.byTeacher.rental.tuition, 300000);
  near(R.tuitionCash, 400000);
  assert.ok(F.reconcile(R).ok);
  /* فیلتر هر استاد */
  near(F.cashIncome(db, [M.m09], 'fixed', '', T0), 100000);
  near(F.cashIncome(db, [M.m09], 'rental', '', T0), 300000);
  /* کلاس با دو استاد: نصف‌نصف */
  const db2 = mkdb({ students: [stu('s1', T0)], classes: [cls('A', ['fixed', 'rental'], 200000, ['s1'])] });
  F.syncDues(db2, T0);
  F.addTx(db2, 'pay', { sid: 's1', month: M.m09, amount: 200000, date: T0 }, 1);
  const R2 = F.cashReport(db2, [M.m09], { today: T0 });
  near(R2.byTeacher.fixed.tuition, 100000); near(R2.byTeacher.rental.tuition, 100000);
  /* مطالبات هم تقسیم می‌شوند */
  const db3 = mkdb({ students: [stu('s1', T0)], classes: [cls('A', ['fixed'], 100000, ['s1']), cls('B', ['rental'], 300000, ['s1'])] });
  F.syncDues(db3, T0);
  const rc = F.receivables(db3, T0);
  near(rc.total, 400000); near(rc.byTeacher.fixed, 100000); near(rc.byTeacher.rental, 300000);
});

/* ---------------------------------------------------------------- ۷ */
test('7) استاد حقوق‌بگیر با پرداخت ناقص حقوق: توافقی، قابل‌پرداخت، پرداخت‌شده و مانده', () => {
  const db = mkdb({ students: [stu('s1', T0)], classes: [cls('A', ['fixed'], 1000000, ['s1'])] });
  F.setSalaryPlan(db.teachers[1], M.m07, 5000000);
  F.setSalaryPlan(db.teachers[1], M.m09, 6000000); /* افزایش حقوق از ماه ۰۹، ماه‌های قبل ثابت */
  F.addTx(db, 'salary', { teacher: 'fixed', month: M.m07, amount: 5000000, date: D.m07 }, 1);
  F.addTx(db, 'salary', { teacher: 'fixed', month: M.m08, amount: 2000000, date: D.m08 }, 2);
  const st = F.salaryStatus(db, 'fixed', T0);
  assert.deepEqual(st.months.map(r => r.agreed), [5000000, 5000000, 6000000]);
  assert.equal(st.payable, 16000000); assert.equal(st.paid, 7000000); assert.equal(st.outstanding, 9000000);
  assert.equal(st.months[1].balance, 3000000);
  /* درآمد کلاس برای آکادمی می‌ماند؛ حقوق پرداخت‌شده هزینه است (به تاریخ واقعی) */
  F.syncDues(db, T0);
  F.addTx(db, 'pay', { sid: 's1', month: M.m09, amount: 1000000, date: T0 }, 3);
  const R = F.cashReport(db, [M.m08], { today: T0 });
  near(R.salaryExpense, 2000000);
  const R9 = F.cashReport(db, [M.m09], { today: T0 });
  near(R9.retained, 1000000); near(R9.netCashResult, 1000000);
  const SR = F.salaryReport(db, [M.m07, M.m08, M.m09], T0);
  near(SR.obligations, 16000000); near(SR.outstandingNow, 9000000);
});

/* ---------------------------------------------------------------- ۸ */
test('8) استاد اجاره‌ای ۵۰/۵۰: سهم استاد دوباره کم نمی‌شود', () => {
  const mk = () => { const db = mkdb({ students: [stu('s1', T0)], classes: [cls('R', ['rental'], 200000, ['s1'])] }); F.syncDues(db, T0); F.addTx(db, 'pay', { sid: 's1', month: M.m09, amount: 200000, date: T0 }, 1); return db; };
  const db = mk(), R = F.cashReport(db, [M.m09], { today: T0 });
  near(R.rentalTeacherShare, 100000); near(R.parentsShare, 100000); near(R.minaShare, 0);
  near(R.netCashResult, 0, 'هیچ سهمی برای مینا از کلاس اجاره‌ای نیست');
  /* ثبت «پرداخت به استاد اجاره‌ای» تسویهٔ همان سهم است، نه هزینهٔ دوم */
  const db2 = mk(); F.addTx(db2, 'salary', { teacher: 'rental', month: M.m09, amount: 100000, date: T0 }, 2);
  const R2 = F.cashReport(db2, [M.m09], { today: T0 });
  near(R2.netCashResult, R.netCashResult); near(R2.teacherPayouts, 100000); near(R2.salaryExpense, 0);
  /* مینا: ۵۰٪ والدین، ۵۰٪ مینا */
  const db3 = mkdb({ students: [stu('s1', T0)], classes: [cls('M', ['mina'], 200000, ['s1'])] }); F.syncDues(db3, T0); F.addTx(db3, 'pay', { sid: 's1', month: M.m09, amount: 200000, date: T0 }, 1);
  const R3 = F.cashReport(db3, [M.m09], { today: T0 });
  near(R3.parentsShare, 100000); near(R3.minaShare, 100000); assert.ok(F.reconcile(R3).ok);
});

/* ---------------------------------------------------------------- ۹ */
test('9) استاد مشارکتی ۵۰/۵۰: مبلغ دریافتی بین مینا و والدین نصف می‌شود و درآمد مستقل دومی نیست', () => {
  const db = mkdb({ students: [stu('s1', T0)], classes: [cls('P', ['partner'], 0, ['s1'])] });
  F.syncDues(db, T0);
  assert.ok(F.addTx(db, 'share', { teacher: 'partner', month: M.m09, amount: 4000000, date: T0 }, 1).ok);
  const R = F.cashReport(db, [M.m09], { today: T0 });
  near(R.partnerCash, 4000000); near(R.minaShare, 2000000); near(R.parentsShare, 2000000); near(R.totalCash, 4000000);
  near(R.byTeacher.partner.minaShare, 2000000);
  assert.ok(F.reconcile(R).ok);
  /* شهریهٔ کلاس مشارکتی اگر هم ثبت شده باشد، در درآمد آموزشگاه شمرده نمی‌شود (جلوگیری از دوبار شمارش) و هشدار می‌دهد */
  const db2 = mkdb({ students: [stu('s1', T0)], classes: [cls('P', ['partner'], 500000, ['s1'])] });
  F.syncDues(db2, T0);
  assert.equal(F.statement(db2, 's1', T0).debt, 0, 'شهریهٔ کلاس مشارکتی به هنرجو بدهی نمی‌سازد');
  db2.pay.push(pay('legacy', 's1', M.m09, 500000, T0));
  const R2 = F.cashReport(db2, [M.m09], { today: T0 });
  near(R2.totalCash, 0); assert.ok(R2.warnings.some(w => w.type === 'partner-tuition-excluded'));
});

/* ---------------------------------------------------------------- ۱۰ */
test('10) پرداخت در ماهی متفاوت از ماه شهریه: گزارش نقدی با تاریخ دریافت، بدهی با ماه شهریه', () => {
  const db = mkdb({ students: [stu('s1', D.m07)], classes: [cls('A', ['fixed'], 100000, ['s1'])] });
  F.syncDues(db, T0);
  /* شهریهٔ ماه ۰۷ در ماه ۰۹ دریافت شد */
  assert.ok(F.addTx(db, 'pay', { sid: 's1', month: M.m07, amount: 100000, date: T0, method: 'نقدی' }, 1).ok);
  const rep9 = F.cashReport(db, [M.m09], { today: T0 }), rep7 = F.cashReport(db, [M.m07], { today: T0 });
  near(rep9.tuitionCash, 100000); near(rep7.tuitionCash, 0);
  const st = F.statement(db, 's1', T0);
  assert.equal(st.months.find(r => r.month === M.m07).left, 0);
  assert.equal(st.months.find(r => r.month === M.m08).left, 100000);
  /* پیش‌پرداخت ماه آینده */
  assert.ok(F.addTx(db, 'pay', { sid: 's1', month: '1405-10', amount: 100000, date: T0 }, 99999).ok);
  assert.equal(F.statement(db, 's1', T0).months.find(r => r.month === '1405-10').status, 'prepaid');
});

/* ---------------------------------------------------------------- ۱۱ و ۱۲ و موارد دیگر در فایل‌های دیگر/ادامه */
test('12) ادغام هنرجوی تکراری: بدهی ناخواسته ساخته نمی‌شود و ماه مشترک دوبار شمرده نمی‌شود', () => {
  const db = mkdb({
    students: [stu('a', D.m04), stu('b', D.m07)],
    classes: [cls('A', ['fixed'], 100000, ['a', 'b'])]
  });
  F.syncDues(db, D.m04); F.syncDues(db, T0);
  F.addTx(db, 'pay', { sid: 'a', month: M.m04, amount: 100000, date: D.m04 }, 1);
  F.addTx(db, 'pay', { sid: 'b', month: M.m07, amount: 100000, date: D.m07 }, 2);
  const debtA = F.debt(db, db.students[0], T0), debtB = F.debt(db, db.students[1], T0);
  /* مطلوب بعد از ادغام: هر ماه یک شهریه (بزرگ‌تر از دو حساب) منهای مجموع پرداخت‌های هر دو */
  const sa = F.statement(db, 'a', T0), sb = F.statement(db, 'b', T0), mm = new Set([...sa.months, ...sb.months].map(r => r.month));
  let expected = 0;
  mm.forEach(m => { const ra = sa.months.find(r => r.month === m) || { due: 0, paid: 0 }, rb = sb.months.find(r => r.month === m) || { due: 0, paid: 0 }; expected += Math.max(0, Math.max(ra.due, rb.due) - (ra.paid + rb.paid)); });
  const totalPaidBefore = db.pay.reduce((x, p) => x + p.amount, 0);
  assert.ok(F.mergeStudents(db, 'b', 'a', T0).ok);
  F.syncDues(db, T0);
  assert.equal(db.students.length, 1);
  assert.equal(db.pay.every(p => p.sid === 'a'), true);
  assert.equal(db.pay.reduce((x, p) => x + p.amount, 0), totalPaidBefore, 'هیچ پرداختی گم نشد');
  const st = F.statement(db, 'a', T0), debtAfter = st.debt;
  assert.ok(debtAfter <= debtA + debtB, 'بدهی بعد از ادغام بیشتر از جمع قبل نشد');
  assert.equal(debtAfter, expected);
  assert.equal(expected, 400000);
  assert.equal(db.dues.filter(r => r.sid === 'a' && r.month < M.m04).length, 0, 'قبل از اولین ثبت‌نام بدهی نیست');
  assert.equal(new Set(db.dues.map(r => r.id)).size, db.dues.length);
  assert.equal(db.students[0].mergedFrom.length, 1);
  /* ادغام معکوس: هنرجوی تازه‌تر نگه داشته شود، created به قدیمی‌ترین می‌رود اما رکوردهای قدیم همراه می‌آیند */
  const db2 = mkdb({ students: [stu('a', D.m04), stu('b', D.m07)], classes: [cls('A', ['fixed'], 100000, ['a', 'b'])] });
  F.syncDues(db2, D.m04); F.syncDues(db2, T0);
  const total2 = F.debt(db2, db2.students[0], T0) + F.debt(db2, db2.students[1], T0);
  F.mergeStudents(db2, 'a', 'b', T0); F.syncDues(db2, T0);
  assert.ok(F.debt(db2, db2.students[0], T0) <= total2);
});

/* ---------------------------------------------------------------- اعتبارسنجی و دفتر کل */
test('اعتبارسنجی: مبلغ منفی/صفر/غیرعددی، تاریخ/ماه نامعتبر، هنرجوی ناموجود و ثبت دوباره', () => {
  const db = mkdb({ students: [stu('s1', T0)] });
  const base = { sid: 's1', month: M.m09, amount: 1000, date: T0 };
  assert.equal(F.addTx(db, 'pay', Object.assign({}, base, { amount: -5 }), 1).ok, false);
  assert.equal(F.addTx(db, 'pay', Object.assign({}, base, { amount: 0 }), 1).ok, false);
  assert.equal(F.addTx(db, 'pay', Object.assign({}, base, { amount: NaN }), 1).ok, false);
  assert.equal(F.addTx(db, 'pay', Object.assign({}, base, { amount: '1000' }), 1).ok, false);
  assert.equal(F.addTx(db, 'pay', Object.assign({}, base, { date: '2026-02-31' }), 1).ok, false);
  assert.equal(F.addTx(db, 'pay', Object.assign({}, base, { month: '1405-13' }), 1).ok, false);
  assert.equal(F.addTx(db, 'pay', Object.assign({}, base, { sid: 'nobody' }), 1).ok, false);
  assert.ok(F.addTx(db, 'pay', base, 1000).ok);
  assert.equal(F.addTx(db, 'pay', base, 1500).error, 'duplicate'); /* دابل‌کلیک در ۱۰ ثانیه */
  assert.equal(F.addTx(db, 'pay', Object.assign({}, base, { id: db.pay[0].id }), 99999).error, 'id');
  assert.equal(F.addTx(db, 'expense', { date: T0, amount: -1, title: 'x' }, 1).ok, false);
  assert.equal(db.pay.length, 1);
});

test('ویرایش پرداخت: مقدار قبلی در hist می‌ماند و رکورد دوباره‌نویسی بی‌ردپا نمی‌شود', () => {
  const db = mkdb({ students: [stu('s1', T0)] });
  const r = F.addTx(db, 'pay', { sid: 's1', month: M.m09, amount: 1000, date: T0 }, 1);
  assert.ok(F.editTx(db, 'pay', r.tx.id, { amount: 1500 }, 5).ok);
  assert.equal(db.pay[0].amount, 1500); assert.equal(db.pay[0].hist[0].before.amount, 1000);
  assert.equal(F.editTx(db, 'pay', r.tx.id, { amount: -1 }, 6).ok, false);
  assert.equal(db.pay[0].amount, 1500);
});

test('دفتر کل: هر تراکنش شناسهٔ یکتا، نوع، مبلغ، تاریخ واقعی، شخص، ماه شهریه، روش و توضیح دارد', () => {
  const db = mkdb({ students: [stu('s1', T0)] });
  F.addTx(db, 'pay', { sid: 's1', month: M.m08, amount: 10, date: T0, method: 'پوز', note: 'ن' }, 1);
  F.addTx(db, 'share', { teacher: 'partner', month: M.m09, amount: 20, date: T0 }, 1);
  F.addTx(db, 'salary', { teacher: 'fixed', month: M.m09, amount: 30, date: T0 }, 1);
  F.addTx(db, 'expense', { date: T0, amount: 40, category: 'اجاره', title: 'مغازه' }, 1);
  const L = F.ledger(db);
  assert.equal(L.length, 4); assert.equal(new Set(L.map(x => x.id)).size, 4);
  assert.deepEqual(L.map(x => x.type), ['tuition_payment', 'partner_receipt', 'salary_payment', 'expense']);
  assert.equal(L[0].tuitionMonth, M.m08); assert.equal(L[0].studentId, 's1'); assert.equal(L[0].method, 'پوز');
  assert.equal(F.checkDb(db, T0).ok, true);
});

test('گزارش‌ها دوبار نمی‌شمارند و جمع همه‌چیز با هم می‌خواند (کل نقد = سهم‌ها)', () => {
  const db = mkdb({
    students: [stu('s1', T0), stu('s2', T0), stu('s3', T0)],
    classes: [cls('A', ['mina'], 100000, ['s1', 's2']), cls('B', ['rental'], 90000, ['s2', 's3']), cls('C', ['fixed'], 70001, ['s1', 's3'])]
  });
  F.syncDues(db, T0);
  F.addTx(db, 'pay', { sid: 's1', month: M.m09, amount: 170001, date: T0 }, 1);
  F.addTx(db, 'pay', { sid: 's2', month: M.m09, amount: 100000, date: T0 }, 1); /* ناقص */
  F.addTx(db, 'pay', { sid: 's3', month: M.m09, amount: 160001, date: T0 }, 1);
  F.addTx(db, 'share', { teacher: 'partner', month: M.m09, amount: 333333, date: T0 }, 1);
  F.addTx(db, 'expense', { date: T0, amount: 50000, category: 'x', title: 'y' }, 1);
  F.addTx(db, 'salary', { teacher: 'fixed', month: M.m09, amount: 20000, date: T0 }, 1);
  const full = F.fullReport(db, [M.m09], T0), R = full.cash;
  assert.ok(full.checks.ok, JSON.stringify(full.checks));
  near(R.totalCash, 170001 + 100000 + 160001 + 333333);
  near(R.parentsShare + R.minaShare + R.rentalTeacherShare + R.retained, R.totalCash);
  near(Object.values(R.byTeacher).reduce((a, t) => a + t.tuition + t.partner, 0) + R.unallocated, R.totalCash);
  near(R.netCashResult, R.minaShare + R.retained - 20000 - 50000);
  const sumT = full.teacherRevenue; near(Object.values(sumT).reduce((a, b) => a + b, 0), R.totalCash);
  const bal = full.balance; near(bal.balance, R.totalCash - 50000 - 20000);
  near(full.receivables.total, F.receivables(db, T0).total);
  /* ماه‌های دیگر خالی */
  near(F.cashReport(db, [M.m08], { today: T0 }).totalCash, 0);
});

test('محدودیت ۳۶ ماه برداشته شده: صورت‌حساب بیش از ۶۰ ماه کامل است', () => {
  const db = mkdb({ students: [stu('s1', '2021-03-25')], classes: [cls('A', ['fixed'], 1000, ['s1'])] });
  F.syncDues(db, T0);
  const st = F.statement(db, 's1', T0);
  assert.ok(st.months.length > 60, 'months=' + st.months.length);
  assert.equal(st.months[0].month, F.jym('2021-03-25'));
  assert.equal(st.debt, 1000 * st.months.length);
});

test('تقسیم دقیق: جمع سهم‌ها همیشه برابر کل (باقی‌مانده سنت)', () => {
  for (const total of [1, 99, 100, 100001, 333333]) for (const w of [[1, 1, 1], [3, 7], [100000, 300000, 1]]) assert.equal(F.allocate(total * 100, w).reduce((a, b) => a + b, 0), total * 100);
});

test('هنرجو چند روز در هفته می‌آید: شهریه به ازای هر روز (رفتار موجود حفظ شد)', () => {
  const db = mkdb({ students: [stu('s1', T0, { sessions: [{ cid: 'A', days: [1, 2] }] })], classes: [cls('A', ['fixed'], 100000, ['s1'], { days: [1, 2, 3] })] });
  F.syncDues(db, T0);
  assert.equal(F.statement(db, 's1', T0).months[0].due, 200000);
});

test('پشتیبان: فایل خراب یا با مبلغ منفی رد می‌شود', () => {
  assert.equal(F.validateBackup(null).ok, false);
  assert.equal(F.validateBackup({ students: [], classes: [] }).ok, true);
  assert.equal(F.validateBackup({ students: [], classes: [], pay: [{ id: 'p', sid: 'x', month: '1405-01', amount: -5, date: '2026-01-01' }] }).ok, false);
  assert.equal(F.validateBackup({ students: {}, classes: [] }).ok, false);
});

/* ---------------------------------------------------------------- عضویت کلاس: شروع/پایان مستقل */
test('2b) هنرجوی بدون کلاس در ماه‌های اول، بعداً عضو کلاس شود: ماه‌های قبل از عضویت بدهی نمی‌گیرند', () => {
  const db = mkdb({ students: [stu('s1', D.m05)], classes: [cls('A', ['fixed'], 100000, [])] });
  F.syncDues(db, D.m05); F.syncDues(db, D.m07);          /* ماه‌های ۰۵ تا ۰۷ بدون کلاس */
  db.classes[0].students.push('s1');                      /* ماه ۰۷ عضو کلاس می‌شود */
  F.syncDues(db, D.m07); F.syncDues(db, T0);
  const by = Object.fromEntries(F.statement(db, 's1', T0).months.map(r => [r.month, r.due]));
  assert.equal(by[M.m05], 0); assert.equal(by[M.m06], 0);
  assert.equal(by[M.m07], 100000); assert.equal(by[M.m08], 100000); assert.equal(by[M.m09], 100000);
});

test('2c) ترک کلاس و بازگشت: پایان و شروع جدید ثبت می‌شود و ماه‌های گذشته تغییر نمی‌کنند', () => {
  const db = mkdb({ students: [stu('s1', D.m04)], classes: [cls('A', ['fixed'], 100000, ['s1'])] });
  F.syncDues(db, D.m04); F.syncDues(db, D.m06);
  db.classes[0].students = [];                            /* ماه ۰۶: کلاس را ترک می‌کند */
  F.syncDues(db, D.m07);
  assert.deepEqual(db.classes[0].mem.s1, [{ from: M.m04, to: M.m06 }].map(w => ({ from: w.from, to: F.prevJ(M.m07) })));
  db.classes[0].students = ['s1'];                        /* ماه ۰۸: برمی‌گردد */
  F.syncDues(db, D.m08); F.syncDues(db, T0);
  const by = Object.fromEntries(F.statement(db, 's1', T0).months.map(r => [r.month, r.due]));
  assert.equal(by[M.m04], 100000); assert.equal(by[M.m05], 100000); assert.equal(by[M.m06], 100000);
  assert.equal(by[M.m07], 0, 'ماه ترک کلاس');
  assert.equal(by[M.m08], 100000); assert.equal(by[M.m09], 100000);
  assert.equal(db.classes[0].mem.s1.length, 2);
});

test('پیمایش ایمن: بدهی قبل از created حتی با تعدیل دستی قدیمی ساخته نمی‌شود و رکورد دستی حفظ می‌شود', () => {
  const db = mkdb({ students: [stu('s1', T0)], classes: [cls('A', ['fixed'], 100000, ['s1'])], dues: [
    { id: 's1_' + M.m05, sid: 's1', month: M.m05, amount: 0, fixed: true, off: true },
    { id: 's1_' + M.m06, sid: 's1', month: M.m06, amount: 70000, fixed: true },
    { id: 's1_' + M.m07, sid: 's1', month: M.m07, amount: 90000 }   /* خودکار قدیمی قبل از created */
  ] });
  F.syncDues(db, T0);
  assert.ok(db.dues.find(r => r.id === 's1_' + M.m06), 'رکورد دستی حفظ شد');
  assert.equal(db.dues.find(r => r.id === 's1_' + M.m07), undefined, 'رکورد خودکار قبل از created حذف شد');
  const st = F.statement(db, 's1', T0);
  assert.equal(st.months.find(r => r.month === M.m09).due, 100000);
});
