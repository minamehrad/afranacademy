-- AFRAN MANAGER — مهاجرت ۰۰۳: امنیت و دقت پورتال
--  • محدودیت تلاش ورود: برای هر (کاربر+IP)، هر کاربر، و هر IP؛ پاک‌سازی خودکار؛ شمارنده با گذشت زمان صفر می‌شود
--  • پورتال هنرجو: همهٔ داده‌ی لازم برای «همان موتور مالی مدیر» (fee هر کلاس، عضویت‌ها، شهریهٔ ثابت‌شدهٔ هر ماه با خطوط)
--  • حضور و غیاب استاد: تاریخ آینده/خیلی قدیمی/غیرکلاسی/لغوشده رد می‌شود؛ بدون از دست رفتن ثبت هم‌زمان (قفل)؛ ثبت عامل در docs_audit
-- ⚠ با Postgres واقعی در محیط توسعه اجرا نشده است؛ بعد از پشتیبان‌گیری و ترجیحاً روی پروژهٔ آزمایشی اجرا کنید.
-- پیش‌نیاز: portal.sql (و برای ثبت عامل: 002_audit_log.sql). بازگشت: rollback/003_portal_security.down.sql
-- نکته: رمز (PIN) هنوز مثل قبل در docs نگهداری می‌شود تا مدیر بتواند دوباره برای هنرجو بفرستد؛ نگاه کنید به VERIFICATION.md → «ریسک‌های باقی‌مانده».

begin;

alter table portal_attempts add column if not exists last_at timestamptz not null default now();
create index if not exists portal_attempts_last_idx on portal_attempts (last_at);

-- IP درخواست (PostgREST آن را در request.headers می‌گذارد)
create or replace function portal_ip()
returns text language sql stable set search_path = public as $$
  select coalesce(
    nullif(trim(split_part(coalesce((nullif(current_setting('request.headers', true), '')::json)->>'x-forwarded-for', ''), ',', 1)), ''),
    'unknown');
$$;

-- ثبت نتیجه با سقف و مدت قفل دلخواه؛ شمارنده بعد از گذشتن بازه بدون تلاش صفر می‌شود
create or replace function portal_note_n(p_key text, p_ok boolean, p_max int, p_lock interval)
returns void language plpgsql security definer set search_path = public as $$
declare
  cur portal_attempts%rowtype;
begin
  if p_ok then
    delete from portal_attempts where key = p_key;
    return;
  end if;
  select * into cur from portal_attempts where key = p_key for update;
  if not found then
    insert into portal_attempts (key, fails, last_at) values (p_key, 1, now());
  elsif cur.locked_until is not null and cur.locked_until > now() then
    update portal_attempts set last_at = now() where key = p_key;       -- هنوز قفل است
  elsif cur.last_at < now() - p_lock or (cur.locked_until is not null and cur.locked_until <= now()) then
    update portal_attempts set fails = 1, locked_until = null, last_at = now() where key = p_key;
  elsif cur.fails + 1 >= p_max then
    update portal_attempts set fails = 0, locked_until = now() + p_lock, last_at = now() where key = p_key;
  else
    update portal_attempts set fails = cur.fails + 1, last_at = now() where key = p_key;
  end if;
end $$;

-- دقیقهٔ باقی‌مانده از قفل (۰ = آزاد) روی هر سه کلید
create or replace function portal_guard(p_kind text, p_un text)
returns int language plpgsql security definer set search_path = public as $$
declare
  ip text := portal_ip();
  m int := 0;
begin
  delete from portal_attempts
   where last_at < now() - interval '1 day' and (locked_until is null or locked_until < now());
  m := greatest(m, portal_is_locked('ui:' || p_kind || ':' || coalesce(p_un, '') || '@' || ip));
  m := greatest(m, portal_is_locked('u:'  || p_kind || ':' || coalesce(p_un, '')));
  if ip <> 'unknown' then m := greatest(m, portal_is_locked('ip:' || ip)); end if;
  return m;
end $$;

create or replace function portal_fail(p_kind text, p_un text)
returns void language plpgsql security definer set search_path = public as $$
declare
  ip text := portal_ip();
begin
  perform portal_note_n('ui:' || p_kind || ':' || coalesce(p_un, '') || '@' || ip, false, 5, interval '15 minutes');
  perform portal_note_n('u:'  || p_kind || ':' || coalesce(p_un, ''), false, 20, interval '15 minutes');
  if ip <> 'unknown' then perform portal_note_n('ip:' || ip, false, 60, interval '15 minutes'); end if;
end $$;

-- موفقیت فقط شمارندهٔ همان (کاربر+IP) را پاک می‌کند؛ بودجهٔ حدس‌زدن مهاجم با ورود موفق کاربر اصلی صفر نمی‌شود
create or replace function portal_success(p_kind text, p_un text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform portal_note_n('ui:' || p_kind || ':' || coalesce(p_un, '') || '@' || portal_ip(), true, 5, interval '15 minutes');
end $$;

revoke all on function portal_ip() from public, anon, authenticated;
revoke all on function portal_note_n(text, boolean, int, interval) from public, anon, authenticated;
revoke all on function portal_guard(text, text) from public, anon, authenticated;
revoke all on function portal_fail(text, text) from public, anon, authenticated;
revoke all on function portal_success(text, text) from public, anon, authenticated;

-- ============================================================
-- پورتال هنرجو (خروجی قبلی حفظ شده + فیلدهای لازم برای موتور مالی)
-- ============================================================
create or replace function student_portal(p_un text, p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  s jsonb;
  s_id text;
  classes jsonb;
  pays jsonb;
  dues jsonb;
  att jsonb;
  tlist jsonb;
  mins int;
begin
  mins := portal_guard('s', p_un);
  if mins > 0 then
    return jsonb_build_object('ok', false, 'err',
      'به‌دلیل تلاش‌های اشتباه، ورود قفل است؛ ' || mins || ' دقیقهٔ دیگر دوباره تلاش کنید.');
  end if;

  if p_pin is null or p_pin !~ '^[0-9]{6}$' then
    perform portal_fail('s', p_un);
    return jsonb_build_object('ok', false, 'err', 'نام کاربری یا رمز اشتباه است.');
  end if;

  select data into s from docs
   where kind = 's' and data->>'un' = p_un and data->>'pin' = p_pin
   limit 1;

  if s is null then
    perform portal_fail('s', p_un);
    return jsonb_build_object('ok', false, 'err', 'نام کاربری یا رمز اشتباه است.');
  end if;

  perform portal_success('s', p_un);
  s_id := s->>'id';

  select coalesce(jsonb_agg(q.x order by q.x->>'name'), '[]'::jsonb) into classes
  from (
    select jsonb_build_object(
      'id',      c.data->>'id',
      'name',    coalesce(c.data->>'name', c.data->>'subject', '-'),
      'subject', coalesce(c.data->>'subject', c.data->>'name', ''),
      'teacher', coalesce((
        select string_agg(t.data->>'name', '، ' order by t.data->>'name')
        from docs t
        where t.kind = 't'
          and (jsonb_exists(c.data->'teachers', t.data->>'id') or t.data->>'id' = c.data->>'teacher')
      ), '-'),
      'teachers', coalesce(c.data->'teachers', '[]'::jsonb),
      'fee',     coalesce(c.data->'fee', '0'::jsonb),
      'days',    coalesce(c.data->'days', '[]'::jsonb),
      'times',   coalesce(c.data->'times', '{}'::jsonb),
      'start',   c.data->>'start',
      'end',     c.data->>'end',
      'active',  coalesce(c.data->'active', 'true'::jsonb),
      'students', jsonb_build_array(s_id),
      'mem',     jsonb_build_object(s_id, coalesce(c.data->'mem'->s_id, 'null'::jsonb))
    ) as x
    from docs c
    where c.kind = 'c' and jsonb_exists(c.data->'students', s_id)
  ) q;

  -- مدل همکاری استادهای کلاس‌های این هنرجو (برای تشخیص کلاس مشارکتی)
  select coalesce(jsonb_agg(distinct jsonb_build_object(
           'id', t.data->>'id', 'share', coalesce(t.data->>'share', 's'))), '[]'::jsonb) into tlist
  from docs t
  where t.kind = 't'
    and exists (
      select 1 from docs c
      where c.kind = 'c' and jsonb_exists(c.data->'students', s_id)
        and (jsonb_exists(c.data->'teachers', t.data->>'id') or c.data->>'teacher' = t.data->>'id'));

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',     p.data->>'id',
    'month',  p.data->>'month',
    'amount', p.data->'amount',
    'date',   p.data->>'date',
    'method', p.data->>'method',
    'due',    p.data->'due'
  ) order by p.data->>'date', p.data->>'id'), '[]'::jsonb) into pays
  from docs p
  where p.kind = 'p' and p.data->>'sid' = s_id;

  -- شهریهٔ هر ماه با همهٔ فیلدهای محاسباتی (بدون توضیحات داخلی مدیر)
  select coalesce(jsonb_agg((d.data - 'reason') order by d.data->>'month'), '[]'::jsonb) into dues
  from docs d
  where d.kind = 'd' and d.data->>'sid' = s_id;

  select coalesce(jsonb_agg(q.x order by q.x->>'date' desc), '[]'::jsonb) into att
  from (
    select jsonb_build_object(
      'date',   a.data->>'date',
      'cid',    a.data->>'cid',
      'cls',    (select cc.data->>'name' from docs cc where cc.kind = 'c' and cc.data->>'id' = a.data->>'cid'),
      'status', a.data->'r'->>s_id
    ) as x
    from docs a
    where a.kind = 'a'
      and jsonb_exists(a.data->'r', s_id)
      and coalesce(a.data->'r'->>s_id, '') <> ''
    order by a.data->>'date' desc
    limit 200
  ) q;

  return jsonb_build_object(
    'ok',       true,
    'id',       s_id,
    'name',     trim((s->>'first') || ' ' || coalesce(s->>'last', '')),
    'group',    s->>'group',
    'fee',      s->>'fee',
    'discount', s->>'discount',
    'start',    s->>'start',
    'created',  s->>'created',
    'active',   coalesce(s->'active', 'true'::jsonb),
    'sessions', coalesce(s->'sessions', '[]'::jsonb),
    'teachers', tlist,
    'classes',  classes,
    'pays',     pays,
    'dues',     dues,
    'att',      att
  );
end;
$$;

-- ============================================================
-- پورتال استاد (خروجی قبلی؛ فقط محدودیت تلاش جدید)
-- ============================================================
create or replace function teacher_portal(p_un text, p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  t jsonb;
  t_id text;
  classes jsonb;
  att jsonb;
  mins int;
begin
  mins := portal_guard('t', p_un);
  if mins > 0 then
    return jsonb_build_object('ok', false, 'err',
      'به‌دلیل تلاش‌های اشتباه، ورود قفل است؛ ' || mins || ' دقیقهٔ دیگر دوباره تلاش کنید.');
  end if;

  if p_pin is null or p_pin !~ '^[0-9]{6}$' then
    perform portal_fail('t', p_un);
    return jsonb_build_object('ok', false, 'err', 'نام کاربری یا رمز اشتباه است.');
  end if;

  select data into t from docs
   where kind = 't' and data->>'un' = p_un and data->>'pin' = p_pin
   limit 1;

  if t is null then
    perform portal_fail('t', p_un);
    return jsonb_build_object('ok', false, 'err', 'نام کاربری یا رمز اشتباه است.');
  end if;

  perform portal_success('t', p_un);
  t_id := t->>'id';

  select coalesce(jsonb_agg(q.x order by q.x->>'name'), '[]'::jsonb) into classes
  from (
    select jsonb_build_object(
      'id',      c.data->>'id',
      'name',    coalesce(c.data->>'name', c.data->>'subject', '-'),
      'subject', coalesce(c.data->>'subject', c.data->>'name', ''),
      'days',    coalesce(c.data->'days', '[]'::jsonb),
      'times',   coalesce(c.data->'times', '{}'::jsonb),
      'start',   c.data->>'start',
      'end',     c.data->>'end',
      'startDate', c.data->>'startDate',
      'active',  coalesce(c.data->'active', 'true'::jsonb),
      'students', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id',    ss.data->>'id',
                 'name',  trim((ss.data->>'first') || ' ' || coalesce(ss.data->>'last', '')),
                 'group', ss.data->>'group'
               ) order by ss.data->>'first', ss.data->>'last')
        from jsonb_array_elements_text(coalesce(c.data->'students', '[]'::jsonb)) as e(sid)
        join docs ss on ss.kind = 's' and ss.data->>'id' = e.sid
      ), '[]'::jsonb)
    ) as x
    from docs c
    where c.kind = 'c'
      and (jsonb_exists(c.data->'teachers', t_id) or c.data->>'teacher' = t_id)
  ) q;

  select coalesce(jsonb_agg(q.x order by q.x->>'date' desc), '[]'::jsonb) into att
  from (
    select jsonb_build_object(
      'date', a.data->>'date',
      'cid',  a.data->>'cid',
      'r',    coalesce(a.data->'r', '{}'::jsonb)
    ) as x
    from docs a
    where a.kind = 'a'
      and a.data->>'cid' in (
        select c.data->>'id' from docs c
        where c.kind = 'c'
          and (jsonb_exists(c.data->'teachers', t_id) or c.data->>'teacher' = t_id)
      )
    order by a.data->>'date' desc
    limit 500
  ) q;

  return jsonb_build_object(
    'ok',      true,
    'name',    t->>'name',
    'role',    t->>'role',
    'classes', classes,
    'att',     att,
    'today',   to_char((now() at time zone 'Asia/Tehran')::date, 'YYYY-MM-DD')
  );
end;
$$;

-- ============================================================
-- ثبت حضور و غیاب توسط استاد — با اعتبارسنجی تاریخ، قفل هم‌زمانی و ثبت عامل
-- ============================================================
create or replace function teacher_set_attendance(
  p_un text, p_pin text, p_cid text, p_date text, p_r jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  t jsonb;
  t_id text;
  cls jsonb;
  cur jsonb;
  new_r jsonb;
  rec record;
  row_id text;
  d date;
  v_today date := (now() at time zone 'Asia/Tehran')::date;
  mins int;
begin
  mins := portal_guard('t', p_un);
  if mins > 0 then
    return jsonb_build_object('ok', false, 'err',
      'به‌دلیل تلاش‌های اشتباه، ورود قفل است؛ ' || mins || ' دقیقهٔ دیگر دوباره تلاش کنید.');
  end if;

  if p_pin is null or p_pin !~ '^[0-9]{6}$' then
    perform portal_fail('t', p_un);
    return jsonb_build_object('ok', false, 'err', 'نام کاربری یا رمز اشتباه است.');
  end if;

  select data into t from docs
   where kind = 't' and data->>'un' = p_un and data->>'pin' = p_pin
   limit 1;

  if t is null then
    perform portal_fail('t', p_un);
    return jsonb_build_object('ok', false, 'err', 'نام کاربری یا رمز اشتباه است.');
  end if;

  perform portal_success('t', p_un);
  t_id := t->>'id';

  if p_date is null or p_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    return jsonb_build_object('ok', false, 'err', 'تاریخ جلسه نامعتبر است.');
  end if;
  begin
    d := p_date::date;
  exception when others then
    return jsonb_build_object('ok', false, 'err', 'تاریخ جلسه نامعتبر است.');
  end;
  if to_char(d, 'YYYY-MM-DD') <> p_date then
    return jsonb_build_object('ok', false, 'err', 'تاریخ جلسه نامعتبر است.');
  end if;

  if p_r is null or jsonb_typeof(p_r) <> 'object' then
    return jsonb_build_object('ok', false, 'err', 'اطلاعات حضور و غیاب نامعتبر است.');
  end if;

  -- کلاس باید متعلق به همین استاد باشد
  select data into cls from docs
   where kind = 'c' and data->>'id' = p_cid
     and (jsonb_exists(data->'teachers', t_id) or data->>'teacher' = t_id)
   limit 1;

  if cls is null then
    return jsonb_build_object('ok', false, 'err', 'این کلاس برای شما ثبت نشده است.');
  end if;

  if coalesce(cls->'active', 'true'::jsonb) = 'false'::jsonb then
    return jsonb_build_object('ok', false, 'err', 'این کلاس غیرفعال است.');
  end if;
  if d > v_today then
    return jsonb_build_object('ok', false, 'err', 'ثبت حضور و غیاب برای روزهای آینده ممکن نیست.');
  end if;
  if d < v_today - 45 then
    return jsonb_build_object('ok', false, 'err', 'ثبت برای بیش از ۴۵ روز قبل ممکن نیست؛ با مدیر هماهنگ کنید.');
  end if;
  if coalesce(cls->>'startDate', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and d < (cls->>'startDate')::date then
    return jsonb_build_object('ok', false, 'err', 'این تاریخ قبل از شروع کلاس است.');
  end if;
  if not (coalesce(cls->'days', '[]'::jsonb) @> to_jsonb(extract(dow from d)::int)) then
    return jsonb_build_object('ok', false, 'err', 'در این روز هفته کلاسی برگزار نمی‌شود.');
  end if;
  if exists (select 1 from docs where id = 'x:' || p_date || '_' || p_cid) then
    return jsonb_build_object('ok', false, 'err', 'این جلسه لغو شده است.');
  end if;

  row_id := 'a:' || p_date || '_' || p_cid;
  -- ثبت هم‌زمان استاد و مدیر روی یک جلسه یکدیگر را بازنویسی نکنند
  perform pg_advisory_xact_lock(hashtextextended(row_id, 0));
  perform set_config('afran.actor', 't:' || t_id, true);

  select data->'r' into cur from docs where id = row_id;
  new_r := coalesce(cur, '{}'::jsonb);

  for rec in
    select key as sid, coalesce(value, '') as v from jsonb_each_text(p_r)
  loop
    continue when not jsonb_exists(coalesce(cls->'students', '[]'::jsonb), rec.sid);

    if rec.v not in ('p', 'a', 'l', 'e', '') then
      return jsonb_build_object('ok', false, 'err', 'وضعیت حضور نامعتبر است.');
    end if;

    if rec.v = '' then
      new_r := new_r - rec.sid;
    else
      new_r := new_r || jsonb_build_object(rec.sid, rec.v);
    end if;
  end loop;

  insert into docs (id, kind, data, updated_at)
  values (row_id, 'a', jsonb_build_object('date', p_date, 'cid', p_cid, 'r', new_r), clock_timestamp())
  on conflict (id) do update
     set data = excluded.data, updated_at = clock_timestamp();

  return jsonb_build_object('ok', true, 'r', new_r);
end;
$$;

grant execute on function student_portal(text, text) to anon, authenticated;
grant execute on function teacher_portal(text, text) to anon, authenticated;
grant execute on function teacher_set_attendance(text, text, text, text, jsonb) to anon, authenticated;

-- ============================================================
-- بررسی مدیر: اگر مدیری ثبت نشده باشد، هر حساب واردشده به همهٔ داده‌ها دسترسی دارد
-- ============================================================
do $$
begin
  if not exists (select 1 from app_admins) then
    raise warning 'app_admins خالی است: هر کاربر واردشده به docs دسترسی دارد. ثبت‌نام عمومی را در Supabase → Authentication غیرفعال کنید و حساب مدیر را در app_admins ثبت کنید.';
  end if;
end $$;

commit;
