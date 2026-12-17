-- AFRAN MANAGER — پورتال هنرجو و استاد (نسخهٔ کامل)
-- هنرجو: کلاس‌ها، استاد، روزها، حضور و غیاب، وضعیت شهریه
-- استاد: کلاس‌ها، روزها، هنرجوها، ثبت حضور و غیاب
-- قفل بعد از ۵ تلاش اشتباه (۱۵ دقیقه) · رمز ۶ رقمی
-- اجرا: Supabase → SQL Editor → New query → کل فایل را Paste کنید → Run (اجرای دوباره بی‌خطر است)

create extension if not exists pgcrypto;

-- ============================================================
-- ۰) شمارندهٔ تلاش‌های ناموفق
--    کلید: 's:<نام کاربری>' برای هنرجو و 't:<نام کاربری>' برای استاد
-- ============================================================
create table if not exists portal_attempts (
  key          text primary key,
  fails        int not null default 0,
  locked_until timestamptz
);
alter table portal_attempts enable row level security;   -- بدون policy: فقط توابع داخلی دسترسی دارند
revoke all on portal_attempts from anon, authenticated;

-- ============================================================
-- ۱) آیا قفل است؟ خروجی: دقیقهٔ باقی‌مانده (۰ = قفل نیست)
-- ============================================================
create or replace function portal_is_locked(p_key text)
returns int
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select ceil(extract(epoch from (locked_until - now())) / 60)::int
    from portal_attempts
    where key = p_key and locked_until > now()
  ), 0);
$$;

-- ============================================================
-- ۲) ثبت نتیجهٔ تلاش
--    موفق   → شمارنده پاک می‌شود
--    ناموفق → +۱ و در تلاش پنجم قفل ۱۵ دقیقه‌ای
-- ============================================================
create or replace function portal_note(p_key text, p_ok boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  cur portal_attempts%rowtype;
begin
  if p_ok then
    delete from portal_attempts where key = p_key;
    return;
  end if;

  select * into cur from portal_attempts where key = p_key for update;

  if not found then
    insert into portal_attempts (key, fails) values (p_key, 1);
  elsif cur.locked_until is not null and cur.locked_until <= now() then
    update portal_attempts set fails = 1, locked_until = null where key = p_key;
  elsif cur.fails + 1 >= 5 then
    update portal_attempts set fails = 0, locked_until = now() + interval '15 minutes' where key = p_key;
  else
    update portal_attempts set fails = cur.fails + 1 where key = p_key;
  end if;
end;
$$;

-- فقط سرور این دو تابع را صدا بزند؛ وگرنه کاربر می‌توانست قفل را خودش باز کند
revoke all on function portal_is_locked(text) from public, anon, authenticated;
revoke all on function portal_note(text, boolean) from public, anon, authenticated;

-- ============================================================
-- ۳) پورتال هنرجو
--    خروجی: name, group, fee, discount, start,
--           classes[ id, name, subject, teacher, days, times, start, end, active ],
--           pays[ month, amount, date, method ],
--           dues[ month, amount ]   (شهریه‌ی هر ماه),
--           att[ date, cls, status ]   (فقط جلساتی که وضعیت ثبت‌شده دارند)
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
  k text := 's:' || coalesce(p_un, '');
  mins int;
begin
  mins := portal_is_locked(k);
  if mins > 0 then
    return jsonb_build_object('ok', false, 'err',
      'به‌دلیل ۵ تلاش اشتباه، ورود قفل است؛ ' || mins || ' دقیقهٔ دیگر دوباره تلاش کنید.');
  end if;

  -- نام کاربری می‌تواند بین بچه‌های یک خانواده مشترک باشد؛
  -- رمز یکتاست، پس هر دو را با هم مقایسه می‌کنیم
  select data into s from docs
   where kind = 's' and data->>'un' = p_un and data->>'pin' = p_pin
   limit 1;

  if s is null or p_pin !~ '^[0-9]{6}$' then
    perform portal_note(k, false);
    return jsonb_build_object('ok', false, 'err', 'نام کاربری یا رمز اشتباه است.');
  end if;

  perform portal_note(k, true);
  s_id := s->>'id';

  -- کلاس‌های این هنرجو؛ استاد = نام همهٔ استادهای همان کلاس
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
      'days',    coalesce(c.data->'days', '[]'::jsonb),
      'times',   coalesce(c.data->'times', '{}'::jsonb),
      'start',   c.data->>'start',
      'end',     c.data->>'end',
      'active',  coalesce(c.data->'active', 'true'::jsonb)
    ) as x
    from docs c
    where c.kind = 'c' and jsonb_exists(c.data->'students', s_id)
  ) q;

  -- پرداخت‌های این هنرجو
  select coalesce(jsonb_agg(jsonb_build_object(
    'month',  p.data->>'month',
    'amount', p.data->>'amount',
    'date',   p.data->>'date',
    'method', p.data->>'method'
  )), '[]'::jsonb) into pays
  from docs p
  where p.kind = 'p' and p.data->>'sid' = s_id;

  -- شهریه‌ی هر ماه این هنرجو
  select coalesce(jsonb_agg(jsonb_build_object(
    'month',  d.data->>'month',
    'amount', d.data->>'amount'
  )), '[]'::jsonb) into dues
  from docs d
  where d.kind = 'd' and d.data->>'sid' = s_id;

  -- حضور و غیاب این هنرجو (جدیدترین‌ها اول)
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
    'name',     trim((s->>'first') || ' ' || coalesce(s->>'last', '')),
    'group',    s->>'group',
    'fee',      s->>'fee',
    'discount', s->>'discount',
    'created',  s->>'created',
    'start',    s->>'start',
    'classes',  classes,
    'pays',     pays,
    'dues',     dues,
    'att',      att
  );
end;
$$;

-- ============================================================
-- ۴) پورتال استاد
--    خروجی: name, role,
--           classes[ id, name, subject, days, times, start, end, active,
--                    students[ id, name, group ] ],
--           att[ date, cid, r ]   (r = { شناسهٔ هنرجو: 'p'|'a'|'l'|'e' } ، جدیدترین‌ها اول)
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
  k text := 't:' || coalesce(p_un, '');
  mins int;
begin
  mins := portal_is_locked(k);
  if mins > 0 then
    return jsonb_build_object('ok', false, 'err',
      'به‌دلیل ۵ تلاش اشتباه، ورود قفل است؛ ' || mins || ' دقیقهٔ دیگر دوباره تلاش کنید.');
  end if;

  select data into t from docs
   where kind = 't' and data->>'un' = p_un and data->>'pin' = p_pin
   limit 1;

  if t is null or p_pin !~ '^[0-9]{6}$' then
    perform portal_note(k, false);
    return jsonb_build_object('ok', false, 'err', 'نام کاربری یا رمز اشتباه است.');
  end if;

  perform portal_note(k, true);
  t_id := t->>'id';

  -- کلاس‌های این استاد + هنرجوهای هر کلاس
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

  -- حضور و غیاب کلاس‌های این استاد (۵۰۰ جلسهٔ اخیر)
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
    'att',     att
  );
end;
$$;

-- ============================================================
-- ۵) ثبت حضور و غیاب توسط استاد
--    p_r = { شناسهٔ هنرجو: 'p'|'a'|'l'|'e'|'' }   ('' یعنی پاک‌کردن)
--    فقط هنرجوهای همان کلاس ذخیره می‌شوند؛ بقیهٔ کلیدها بی‌صدا کنار گذاشته می‌شوند.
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
  k text := 't:' || coalesce(p_un, '');
  mins int;
begin
  mins := portal_is_locked(k);
  if mins > 0 then
    return jsonb_build_object('ok', false, 'err',
      'به‌دلیل ۵ تلاش اشتباه، ورود قفل است؛ ' || mins || ' دقیقهٔ دیگر دوباره تلاش کنید.');
  end if;

  select data into t from docs
   where kind = 't' and data->>'un' = p_un and data->>'pin' = p_pin
   limit 1;

  if t is null or p_pin !~ '^[0-9]{6}$' then
    perform portal_note(k, false);
    return jsonb_build_object('ok', false, 'err', 'نام کاربری یا رمز اشتباه است.');
  end if;

  perform portal_note(k, true);
  t_id := t->>'id';

  if p_date is null or p_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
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

  row_id := 'a:' || p_date || '_' || p_cid;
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
  values (row_id, 'a', jsonb_build_object('date', p_date, 'cid', p_cid, 'r', new_r), now())
  on conflict (id) do update
     set data = excluded.data, updated_at = now();

  return jsonb_build_object('ok', true, 'r', new_r);
end;
$$;

-- ============================================================
-- ۶) دسترسی: ورود بدون session، فقط از طریق این توابع
-- ============================================================
grant execute on function student_portal(text, text) to anon, authenticated;
grant execute on function teacher_portal(text, text) to anon, authenticated;
grant execute on function teacher_set_attendance(text, text, text, text, jsonb) to anon, authenticated;

-- ============================================================
-- ۷) امنیت: فقط حساب مدیر به داده‌ها دسترسی دارد
--    (هنرجو و استاد همچنان با توابع بالا وارد می‌شوند)
-- ============================================================
create table if not exists app_admins (user_id uuid primary key);
alter table app_admins enable row level security;
revoke all on app_admins from anon, authenticated;

-- تنها وقتی دقیقاً یک حساب وجود دارد، همان به‌عنوان مدیر ثبت می‌شود
insert into app_admins (user_id)
select id from auth.users
where (select count(*) from auth.users) = 1
  and not exists (select 1 from app_admins);

create or replace function afran_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from app_admins where user_id = auth.uid());
$$;

-- اگر مدیری ثبت نشده باشد، دسترسی قبلی تغییر نمی‌کند (تا مدیر از اپ بیرون نماند)
do $$
begin
  if exists (select 1 from app_admins) then
    drop policy if exists docs_logged_in on docs;
    create policy docs_logged_in on docs for all to authenticated
      using (afran_is_admin()) with check (afran_is_admin());
  end if;
end $$;
