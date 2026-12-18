/* AFRAN MANAGER — هستهٔ همگام‌سازی (منطق خالص، بدون Supabase/DOM؛ قابل تست در Node)
   cloud.js فقط یک «remote» می‌سازد که این توابع را به Supabase وصل می‌کند.
   - مکان‌نمای ترکیبی (updated_at, id) با صفحه‌بندی keyset؛ نه فقط زمان.
   - هم‌پوشانی کوتاه زمانی تا تراکنش‌هایی که دیرتر commit می‌شوند از دست نروند.
   - ادغام سه‌طرفه (base/local/remote) به‌جای «آخرین نوشتن برنده است».
   - حذف‌ها با tombstone؛ حذف روی یک دستگاه هرگز تغییر تازهٔ دستگاه دیگر را بی‌صدا پاک نمی‌کند. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SyncCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const S = {};
  S.EPOCH = { t: '1970-01-01T00:00:00.000Z', id: '' };
  S.OVERLAP_MS = 5000;
  S.PAGE = 1000;

  S.cmp = (a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  /* شرط PostgREST برای «بعد از (t,id)»: updated_at > t  یا  (updated_at = t و id > id) */
  S.filter = (c, col) => { col = col || 'updated_at'; return col + '.gt.' + c.t + ',and(' + col + '.eq.' + c.t + ',id.gt.' + String(c.id).replace(/[,()]/g, '') + ')'; };
  S.overlapStart = c => { const ms = Date.parse(c.t); return isNaN(ms) || ms <= S.OVERLAP_MS ? S.EPOCH : { t: new Date(ms - S.OVERLAP_MS).toISOString(), id: '' }; };
  S.newState = () => ({ snap: {}, ver: {}, cursor: S.EPOCH, tcursor: S.EPOCH, conflicts: {} });
  /* سازگاری با وضعیت قدیمی (فقط st.last) */
  S.upgradeState = st => {
    const inc = st || {}, hadCursor = !!(inc.cursor && inc.cursor.t), hadT = !!(inc.tcursor && inc.tcursor.t);
    st = Object.assign(S.newState(), inc);
    if (!hadCursor) st.cursor = inc.last && inc.last !== '1970-01-01T00:00:00Z' ? { t: inc.last, id: '' } : S.EPOCH;
    if (!hadT) st.tcursor = S.EPOCH;
    st.snap = st.snap || {}; st.ver = st.ver || {}; st.conflicts = st.conflicts || {};
    return st;
  };

  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  /* ادغام سه‌طرفه. خروجی: {data, conflicts:[مسیر]}. در تضاد واقعی مقدار remote می‌ماند و مسیر گزارش می‌شود. */
  S.merge3 = (base, local, remote, path) => {
    path = path || '';
    if (eq(local, remote)) return { data: remote, conflicts: [] };
    if (eq(base, local)) return { data: remote, conflicts: [] };
    if (eq(base, remote)) return { data: local, conflicts: [] };
    if (isObj(local) && isObj(remote)) {
      const b = isObj(base) ? base : {}, out = {}, cf = [];
      new Set([...Object.keys(local), ...Object.keys(remote), ...Object.keys(b)]).forEach(k => {
        const r = S.merge3(b[k], local[k], remote[k], path + '/' + k);
        if (r.data !== undefined) out[k] = r.data;
        cf.push(...r.conflicts);
      });
      return { data: out, conflicts: cf };
    }
    if (Array.isArray(local) && Array.isArray(remote) && (Array.isArray(base) || base === undefined) && [...local, ...remote, ...(base || [])].every(x => x === null || typeof x !== 'object')) {
      const b = base || [], added = [...local.filter(x => !b.includes(x)), ...remote.filter(x => !b.includes(x))];
      const gone = new Set([...b.filter(x => !local.includes(x)), ...b.filter(x => !remote.includes(x))]);
      return { data: [...new Set([...b, ...added])].filter(x => !gone.has(x)), conflicts: [] };
    }
    return { data: remote, conflicts: [path || '/'] };
  };

  /* ---------------------------------------------------------------------------------------------
     pull — ctx: { st, remote, cur(): {id:{kind,data}}, apply(id,kind,data), drop(id), persist() }
     remote.page(cursor, limit) → {data:[{id,kind,data,updated_at}], error}   (ردیف‌های «بعد از» مکان‌نما، مرتب‌شده)
     remote.tombPage(cursor, limit) → {data:[{id,deleted_at}], error}  (اختیاری)
     remote.ids() → {data:[{id}], error}   (فقط اگر tombPage نباشد)
  --------------------------------------------------------------------------------------------- */
  S.pull = async ctx => {
    const { st, remote } = ctx, limit = ctx.limit || S.PAGE, out = { applied: 0, merged: 0, conflicts: 0, deleted: 0, error: null };
    let cursor = S.overlapStart(st.cursor);
    for (let guard = 0; guard < 100000; guard++) {
      const { data, error } = await remote.page(cursor, limit);
      if (error) { out.error = error; return out; }
      const cur = ctx.cur();
      for (const r of data) {
        const sameVer = st.ver[r.id] === r.updated_at;
        const c = cur[r.id], snap = st.snap[r.id], rj = JSON.stringify(r.data);
        if (sameVer && snap === rj) { /* قبلاً دریافت شده */ }
        else if (snap === undefined) {
          if (c && r.id !== 'meta' && JSON.stringify(c.data) !== rj) { st.conflicts[r.id] = { at: r.updated_at, why: 'id-collision', local: c.data }; out.conflicts++; }
          ctx.apply(r.id, r.kind, r.data); st.snap[r.id] = rj; out.applied++;
        } else if (!c) { /* روی این دستگاه حذف شده و هنوز فرستاده نشده؛ ولی روی سرور تغییر کرده → تغییر سرور حفظ می‌شود */
          if (snap !== rj) { st.conflicts[r.id] = { at: r.updated_at, why: 'delete-vs-edit', local: null }; out.conflicts++; ctx.apply(r.id, r.kind, r.data); st.snap[r.id] = rj; out.applied++; }
        } else if (JSON.stringify(c.data) === snap) { /* تغییر محلی ندارد */
          if (snap !== rj) { ctx.apply(r.id, r.kind, r.data); out.applied++; }
          st.snap[r.id] = rj;
        } else { /* هر دو طرف تغییر کرده‌اند */
          const m = S.merge3(JSON.parse(snap), c.data, r.data);
          ctx.apply(r.id, r.kind, m.data); st.snap[r.id] = rj; out.merged++;
          if (m.conflicts.length) { st.conflicts[r.id] = { at: r.updated_at, why: 'field', fields: m.conflicts, local: c.data }; out.conflicts++; }
        }
        st.ver[r.id] = r.updated_at;
        cursor = { t: r.updated_at, id: r.id }; /* ترتیب سرور؛ ترتیب رشته‌ای JS ممکن است با collation دیتابیس فرق کند */
      }
      if (ctx.persist) ctx.persist();
      if (data.length < limit) break;
    }
    if (cursor.t > st.cursor.t || (cursor.t === st.cursor.t && S.cmp(cursor, st.cursor) > 0)) st.cursor = cursor; /* هرگز عقب نمی‌رود */
    /* حذف‌ها */
    if (remote.tombPage) {
      let tc = st.tcursor, tmax = st.tcursor;
      for (let guard = 0; guard < 100000; guard++) {
        const { data, error } = await remote.tombPage(tc, limit);
        if (error) { out.error = error; return out; }
        const cur = ctx.cur();
        for (const r of data) {
          const c = cur[r.id], snap = st.snap[r.id];
          if (snap !== undefined && !(st.ver[r.id] && st.ver[r.id] > r.deleted_at)) {
            if (!c) { delete st.snap[r.id]; delete st.ver[r.id]; }
            else if (JSON.stringify(c.data) === snap) { ctx.drop(r.id); delete st.snap[r.id]; delete st.ver[r.id]; out.deleted++; }
            else { st.conflicts[r.id] = { at: r.deleted_at, why: 'edit-vs-delete', local: c.data }; out.conflicts++; delete st.snap[r.id]; delete st.ver[r.id]; } /* تغییر محلی حفظ و دوباره فرستاده می‌شود */
          }
          const rc = { t: r.deleted_at, id: r.id }; tc = rc; if (rc.t > tmax.t || (rc.t === tmax.t && S.cmp(rc, tmax) > 0)) tmax = rc;
        }
        if (data.length < limit) break;
      }
      st.tcursor = tmax;
    }
    /* بدون tombstone، یا به‌عنوان تور ایمنی دوره‌ای (حذف‌های پیش از نصب tombstone): مقایسهٔ فهرست شناسه‌ها */
    if ((ctx.fullIdCheck || !remote.tombPage) && remote.ids) {
      const { data, error } = await remote.ids();
      if (error) { out.error = error; return out; }
      const have = new Set(data.map(r => r.id)), cur = ctx.cur();
      /* فهرست خالی = مشکل دسترسی/نشست؛ چیزی پاک نمی‌شود */
      if (have.size || Object.keys(st.snap).length <= 3) Object.keys(st.snap).forEach(id => { if (!have.has(id) && cur[id] && JSON.stringify(cur[id].data) === st.snap[id]) { ctx.drop(id); delete st.snap[id]; delete st.ver[id]; out.deleted++; } });
    }
    if (ctx.persist) ctx.persist();
    return out;
  };

  /* ---------------------------------------------------------------------------------------------
     push — ctx: { st, remote, cur(), apply(id,kind,data), persist() }
     remote.put(rows[{id,kind,data,base}]) → {applied:[{id,updated_at}], conflicts:[{id,kind,data,updated_at}], error}
     remote.del(ids) → {error}
  --------------------------------------------------------------------------------------------- */
  S.push = async ctx => {
    const { st, remote } = ctx, out = { sent: 0, merged: 0, conflicts: 0, deleted: 0, error: null };
    for (let round = 0; round < 3; round++) {
      const cur = ctx.cur(), up = [];
      for (const [id, v] of Object.entries(cur)) if (JSON.stringify(v.data) !== st.snap[id]) up.push({ id, kind: v.kind, data: v.data, base: st.ver[id] || null });
      if (!up.length) break;
      let progressed = false;
      for (let i = 0; i < up.length; i += 200) {
        const part = up.slice(i, i + 200), res = await remote.put(part);
        if (res.error) { out.error = res.error; if (ctx.persist) ctx.persist(); return out; }
        const byId = new Map(part.map(r => [r.id, r]));
        (res.applied || []).forEach(a => { const r = byId.get(a.id); st.snap[a.id] = JSON.stringify(r.data); st.ver[a.id] = a.updated_at; out.sent++; progressed = true; });
        for (const cf of res.conflicts || []) {
          const mine = byId.get(cf.id), base = st.snap[cf.id] !== undefined ? JSON.parse(st.snap[cf.id]) : undefined;
          const m = S.merge3(base, mine.data, cf.data);
          ctx.apply(cf.id, cf.kind || mine.kind, m.data);
          st.snap[cf.id] = JSON.stringify(cf.data); st.ver[cf.id] = cf.updated_at; /* دور بعد با base تازه فرستاده می‌شود */
          out.merged++; progressed = true;
          if (m.conflicts.length) { st.conflicts[cf.id] = { at: cf.updated_at, why: 'field', fields: m.conflicts, local: mine.data }; out.conflicts++; }
        }
      }
      if (!progressed) break;
    }
    const cur = ctx.cur(), del = Object.keys(st.snap).filter(id => !cur[id]);
    for (let i = 0; i < del.length; i += 100) {
      const part = del.slice(i, i + 100), { error } = await remote.del(part);
      if (error) { out.error = error; if (ctx.persist) ctx.persist(); return out; }
      part.forEach(id => { delete st.snap[id]; delete st.ver[id]; out.deleted++; });
    }
    if (ctx.persist) ctx.persist();
    return out;
  };

  S.pending = (st, cur) => Object.keys(cur).filter(id => JSON.stringify(cur[id].data) !== st.snap[id]).length + Object.keys(st.snap).filter(id => !cur[id]).length;
  return S;
});
