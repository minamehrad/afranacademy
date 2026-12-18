const F = require('../finance.js');
/* تاریخ‌های ثابت: ماه شمسی ۱۴۰۵-۰۴ … ۱۴۰۵-۰۹ */
const D = { m04: '2026-06-25', m05: '2026-07-25', m06: '2026-08-25', m07: '2026-09-25', m08: '2026-10-25', m09: '2026-12-17' };
const M = { m01: '1405-01', m03: '1405-03', m04: '1405-04', m05: '1405-05', m06: '1405-06', m07: '1405-07', m08: '1405-08', m09: '1405-09' };
const mkdb = (o) => Object.assign({
  teachers: [
    { id: 'mina', name: 'مینا', share: 's' },
    { id: 'fixed', name: 'حقوق‌بگیر', share: 's' },
    { id: 'rental', name: 'اجاره‌ای', share: 'r' },
    { id: 'partner', name: 'مشارکتی', share: '5' }
  ],
  classes: [], students: [], pay: [], dues: [], expenses: [], salaries: [], shares: [], works: [], att: {}
}, o);
const stu = (id, created, o) => Object.assign({ id, first: id, last: '', created, active: true, fee: 0, discount: 0, sessions: [] }, o);
const cls = (id, teachers, fee, students, o) => Object.assign({ id, name: id, subject: id, teachers, fee, days: [1], students: students || [], mem: {} }, o);
const pay = (id, sid, month, amount, date, o) => Object.assign({ id, sid, month, amount, date: date || D.m09, method: 'نقدی' }, o);
module.exports = { F, D, M, mkdb, stu, cls, pay };
