const test = require('node:test'), assert = require('node:assert'), F = require('../finance.js');
const t = '2026-12-25';
const mk = () => ({ students:[{id:'a',active:true,created:t}], classes:[{id:'c',students:['a'],teachers:['1'],fee:100001,days:[3]}], teachers:[{id:'1',share:'r'},{id:'2'}], pay:[{id:'p',sid:'a',month:F.jym(t),amount:100001,date:t}], dues:[], shares:[], salaries:[], expenses:[] });
const rep = db => F.cashReport(db, [F.jym(t)], { today: t });
test('contract or class teacher change keeps past shares', () => {
  const db = mk(); F.freeze(db, t); const before = rep(db);
  db.teachers[0].share = ''; db.classes[0].teachers = ['2'];
  const after = rep(db);
  assert.equal(after.parentsShare, before.parentsShare); assert.equal(after.rentalTeacherShare, before.rentalTeacherShare);
  assert.ok(after.identity);
});
test('future payment is not in today balance', () => {
  const db = mk(); db.pay[0].date = '2026-12-29';
  assert.equal(F.cashBalance(db, t).balance, 0);
});
test('fee increase and month edit keep past month terms', () => {
  const db = mk(), s = db.students[0]; db.pay = []; s.created = '2026-11-25';
  const old = F.jym('2026-11-25'), cur = F.jym(t);
  F.syncDues(db, '2026-11-25'); db.classes[0].fee = 200000; F.syncDues(db, t);
  assert.equal(F.dueFor(db, s, old, t), 100001); assert.equal(F.dueFor(db, s, cur, t), 200000);
  F.editMonth(db, 'a', old, '', t); assert.equal(F.dueFor(db, s, old, t), 100001);
  db.classes[0].students = []; F.editMonth(db, 'a', old, 90000, t);
  assert.equal(F.dueLines(db, s, old, t)[0].cid, 'c');
});
