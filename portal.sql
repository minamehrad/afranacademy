-- AFRAN MANAGER — پورتال هنرجو و استاد (با قفل تلاش اشتباه)
-- این فایل را یک بار در Supabase SQL Editor اجرا کنید:
--   Dashboard → SQL Editor → New query → کل این فایل را Paste کنید → Run
-- ورود با «نام کاربری + رمز» است. نام کاربری برای هنرجو شمارهٔ موبایل است (برای کودک شمارهٔ والدین).
-- رمزها در برنامه یکتا ساخته می‌شوند، پس اگر دو هنرجو نام کاربری یکسان داشته باشند (مثلاً دو خواهر/برادر)
-- با رمزشان از هم جدا می‌شوند.
-- بعد از ۵ رمز اشتباه پشت‌سرهم برای یک نام کاربری، ورود ۱۵ دقیقه قفل می‌شود (سمت سرور، قابل دور زدن نیست).
-- جدول docs محافظت‌شده می‌ماند. استاد فقط از راه تابع teacher_mark می‌تواند حضور و غیاب کلاس‌های خودش را ثبت کند.

create extension if not exists pgcrypto;

-- ============================================================
-- ۰) شمارندهٔ تلاش‌های اشتباه (برای آدم‌های بیرونی غیرقابل دسترس)
-- ============================================================
create table if not exists portal_attempts (
  k            text primary key,
  fails        int not null default 0,
  last_at      timestamptz not null default now(),
  locked_until timestamptz
);
alter table portal_attempts enable row level security;
revoke all on portal_attempts from anon, authenticated;

-- پیام قفل را برمی‌گرداند اگر این نام کاربری الان قفل است، وگرنه null
create or replace function portal_locked(p_key text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  lk timestamptz;
  mins int;
begin
  select locked_until into lk from portal_attempts where k = p_key;
  if lk is not null and lk > now() then
    mins := greatest(1, ceil(extract(epoch from (lk - now())) / 60)::int);
    return 'تعداد تلاش‌های اشتباه زیاد بود. ' || mins || ' دقیقهٔ دیگر دوباره امتحان کنید.';
  end if;
  return null;
end;
$$;

-- یک تلاش اشتباه ثبت می‌کند؛ اگر همین تلاش باعث قفل شد پیام قفل را برمی‌گرداند
-- (اگر آخرین تلاش بیش از ۱ ساعت پیش بوده، شمارنده از نو شروع می‌شود)
create or replace function portal_fail(p_key text)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into portal_attempts(k, fails, last_at, locked_until)
  values (p_key, 1, now(), null)
  on conflict (k) do update set
    fails = case
      when portal_attempts.last_at < now() - interval '1 hour' then 1
      when portal_attempts.fails + 1 >= 5 then 0
      else portal_attempts.fails + 1
    end,
    locked_until = case
      when portal_attempts.last_at >= now() - interval '1 hour' and portal_attempts.fails + 1 >= 5
        then now() + interval '15 minutes'
      else null
    end,
    last_at = now();
  return portal_locked(p_key);
end;
$$;

-- این دو تابع فقط داخل پورتال‌ها کار می‌کنند؛ از بیرون قابل فراخوانی نیستند
revoke execute on function portal_locked(text) from public, anon, authenticated;
revoke execute on function portal_fail(text) from public, anon, authenticated;

-- ============================================================
-- ۱) پورتال هنرجو
--    ورودی: p_un = نام کاربری (شمارهٔ موبایل)، p_pin = رمز
--    خروجی: ok + نام + کلاس‌ها + وضعیت شهریه + حضور و غیاب (فقط هنرجو خودش)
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
  att jsonb;
  akey text;
  msg text;
begin
  p_un  := trim(coalesce(p_un, ''));
  p_pin := trim(coalesce(p_pin, ''));
  if p_un = '' or p_pin = '' then
    return jsonb_build_object('ok', false, 'err', 'نام کاربری و رمز را وارد کنید');
  end if;
  akey := 's:' || p_un;

  -- قفل بودن (حتی با رمز درست هم تا پایان قفل وارد نمی‌شود)
  msg := portal_locked(akey);
  if msg is not null then
    return jsonb_build_object('ok', false, 'locked', true, 'err', msg);
  end if;

  -- هنرجو = نام کاربری + رمز (رمزها یکتا هستند، پس دو هنرجو با یک شماره از هم جدا می‌شوند)
  select data into s from docs
   where kind = 's'
     and data->>'un' = p_un
     and length(coalesce(data->>'pin', '')) >= 4
     and data->>'pin' = p_pin
   limit 1;
  if s is null then
    -- فقط برای نام‌کاربری‌های واقعی تلاش اشتباه شمرده می‌شود
    if exists (select 1 from docs where kind = 's' and data->>'un' = p_un) then
      msg := portal_fail(akey);
      if msg is not null then
        return jsonb_build_object('ok', false, 'locked', true, 'err', msg);
      end if;
    end if;
    return jsonb_build_object('ok', false, 'err', 'نام کاربری یا رمز درست نیست');
  end if;
  delete from portal_attempts where k = akey;
  s_id := s->>'id';

  -- کلاس‌هایی که این هنرجو در آن‌هاست
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',    c.data->>'id',
    'name',  c.data->>'name',
    'subject', c.data->>'subject',
    'teacher', (select string_agg(t.data->>'name', '، ') from docs t where t.kind = 't' and (jsonb_exists(c.data->'teachers', t.data->>'id') or t.data->>'id' = c.data->>'teacher')),
    'days',  c.data->'days',
    'times', c.data->'times',
    'start', c.data->>'start',
    'end',   c.data->>'end',
    'active', c.data->>'active'
  )), '[]'::jsonb) into classes
  from docs c
  where c.kind = 'c' and jsonb_exists(c.data->'students', s_id);

  -- پرداخت‌های این هنرجو
  select coalesce(jsonb_agg(jsonb_build_object(
    'month',  p.data->>'month',
    'amount', p.data->>'amount',
    'date',   p.data->>'date',
    'method', p.data->>'method'
  )), '[]'::jsonb) into pays
  from docs p
  where p.kind = 'p' and p.data->>'sid' = s_id;

  -- حضور و غیاب این هنرجو
  select coalesce(jsonb_agg(jsonb_build_object(
    'date',   a.data->>'date',
    'cls',    (select cc.data->>'name' from docs cc where cc.kind='c' and cc.data->>'id' = a.data->>'cid'),
    'status', a.data->'r'->>s_id
  )), '[]'::jsonb) into att
  from docs a
  where a.kind = 'a' and jsonb_exists(a.data->'r', s_id);

  return jsonb_build_object(
    'ok',    true,
    'name',  (s->>'first') || ' ' || coalesce(s->>'last', ''),
    'group', s->>'group',
    'phone', s->>'phone',
    'fee',   s->>'fee',
    'discount', s->>'discount',
    'start', s->>'start',
    'classes', classes,
    'pays',  pays,
    'att',   att
  );
end;
$$;

-- ============================================================
-- ۲) پورتال استاد
--    ورودی: p_un = نام کاربری (شمارهٔ موبایل)، p_pin = رمز
--    خروجی: ok + نام + کلاس‌های استاد + هنرجویان هر کلاس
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
  akey text;
  msg text;
begin
  p_un  := trim(coalesce(p_un, ''));
  p_pin := trim(coalesce(p_pin, ''));
  if p_un = '' or p_pin = '' then
    return jsonb_build_object('ok', false, 'err', 'نام کاربری و رمز را وارد کنید');
  end if;
  akey := 't:' || p_un;

  msg := portal_locked(akey);
  if msg is not null then
    return jsonb_build_object('ok', false, 'locked', true, 'err', msg);
  end if;

  select data into t from docs
   where kind = 't'
     and data->>'un' = p_un
     and length(coalesce(data->>'pin', '')) >= 4
     and data->>'pin' = p_pin
   limit 1;
  if t is null then
    if exists (select 1 from docs where kind = 't' and data->>'un' = p_un) then
      msg := portal_fail(akey);
      if msg is not null then
        return jsonb_build_object('ok', false, 'locked', true, 'err', msg);
      end if;
    end if;
    return jsonb_build_object('ok', false, 'err', 'نام کاربری یا رمز درست نیست');
  end if;
  delete from portal_attempts where k = akey;
  t_id := t->>'id';

  -- کلاس‌های این استاد + هنرجویان هر کلاس
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',    c.data->>'id',
    'name',  c.data->>'name',
    'subject', c.data->>'subject',
    'days',  c.data->'days',
    'times', c.data->'times',
    'start', c.data->>'start',
    'end',   c.data->>'end',
    'active', c.data->>'active',
    'nteach', case when jsonb_typeof(c.data->'teachers') = 'array' then jsonb_array_length(c.data->'teachers') else 1 end,
    -- حضور و غیاب دیروز تا فردا (برای نمایش وضعیت امروز) و جلسه‌های لغوشده
    'marks', coalesce((
      select jsonb_object_agg(a.data->>'date', a.data->'r')
        from docs a
       where a.kind = 'a' and a.data->>'cid' = c.data->>'id'
         and a.data->>'date' between to_char(current_date - 1, 'YYYY-MM-DD') and to_char(current_date + 1, 'YYYY-MM-DD')
    ), '{}'::jsonb),
    'cancel', coalesce((
      select jsonb_agg(x.data->>'date')
        from docs x
       where x.kind = 'x' and x.data->>'cid' = c.data->>'id'
         and x.data->>'date' between to_char(current_date - 1, 'YYYY-MM-DD') and to_char(current_date + 1, 'YYYY-MM-DD')
    ), '[]'::jsonb),
    'students', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',    ss.data->>'id',
        'name',  (ss.data->>'first') || ' ' || coalesce(ss.data->>'last',''),
        'group', ss.data->>'group',
        'phone', ss.data->>'phone'
      ))
      from jsonb_array_elements_text(c.data->'students') as sid
      left join docs ss on ss.kind = 's' and ss.data->>'id' = sid
    ), '[]'::jsonb)
  )), '[]'::jsonb) into classes
  from docs c
  where c.kind = 'c' and (jsonb_exists(c.data->'teachers', t_id) or c.data->>'teacher' = t_id);

  return jsonb_build_object(
    'ok',    true,
    'name',  t->>'name',
    'role',  t->>'role',
    'share', t->>'share',
    'classes', classes
  );
end;
$$;

-- ============================================================
-- ۳) ثبت حضور و غیاب توسط استاد (فقط کلاس‌های خودش، فقط روزِ برگزاری، فقط امروز)
--    p_status: p = حاضر، a = غایب، l = تأخیر، خالی = پاک کردن
--    کلاس‌هایی که فقط استاد مشارکتی (۵۰-۵۰) دارند حضور و غیاب ندارند.
-- ============================================================
create or replace function teacher_mark(p_un text, p_pin text, p_date text, p_cid text, p_sid text, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  t jsonb;
  t_id text;
  c jsonb;
  cur jsonb;
  r jsonb;
  d date;
  aid text;
  akey text;
  msg text;
  nteach int;
begin
  p_un     := trim(coalesce(p_un, ''));
  p_pin    := trim(coalesce(p_pin, ''));
  p_status := coalesce(p_status, '');
  if p_un = '' or p_pin = '' then
    return jsonb_build_object('ok', false, 'err', 'نام کاربری و رمز را وارد کنید');
  end if;
  akey := 't:' || p_un;

  msg := portal_locked(akey);
  if msg is not null then
    return jsonb_build_object('ok', false, 'locked', true, 'err', msg);
  end if;

  select data into t from docs
   where kind = 't'
     and data->>'un' = p_un
     and length(coalesce(data->>'pin', '')) >= 4
     and data->>'pin' = p_pin
   limit 1;
  if t is null then
    if exists (select 1 from docs where kind = 't' and data->>'un' = p_un) then
      msg := portal_fail(akey);
      if msg is not null then
        return jsonb_build_object('ok', false, 'locked', true, 'err', msg);
      end if;
    end if;
    return jsonb_build_object('ok', false, 'err', 'نام کاربری یا رمز درست نیست');
  end if;
  t_id := t->>'id';

  if p_status not in ('p', 'a', 'l', '') then
    return jsonb_build_object('ok', false, 'err', 'وضعیت نامعتبر است');
  end if;
  if coalesce(p_date, '') !~ '^\d{4}-\d{2}-\d{2}$' then
    return jsonb_build_object('ok', false, 'err', 'تاریخ نامعتبر است');
  end if;
  d := p_date::date;
  -- یک روز اختلاف برای تفاوت ساعت سرور با ایران مجاز است
  if d < current_date - 1 or d > current_date + 1 then
    return jsonb_build_object('ok', false, 'err', 'فقط حضور و غیاب امروز قابل ثبت است');
  end if;

  select data into c from docs
   where kind = 'c' and data->>'id' = p_cid
     and (jsonb_exists(data->'teachers', t_id) or data->>'teacher' = t_id)
   limit 1;
  if c is null then
    return jsonb_build_object('ok', false, 'err', 'این کلاس برای شما نیست');
  end if;
  nteach := case when jsonb_typeof(c->'teachers') = 'array' then jsonb_array_length(c->'teachers') else 1 end;
  if t->>'share' = '5' and nteach = 1 then
    return jsonb_build_object('ok', false, 'err', 'برای کلاس‌های مشارکتی حضور و غیاب ثبت نمی‌شود');
  end if;
  if not (c->'days' @> to_jsonb(extract(dow from d)::int)) then
    return jsonb_build_object('ok', false, 'err', 'این کلاس در این روز برگزار نمی‌شود');
  end if;
  if not jsonb_exists(c->'students', p_sid) then
    return jsonb_build_object('ok', false, 'err', 'این هنرجو در این کلاس نیست');
  end if;
  if exists (select 1 from docs where id = 'x:' || p_date || '_' || p_cid) then
    return jsonb_build_object('ok', false, 'err', 'این جلسه لغو شده است');
  end if;

  aid := 'a:' || p_date || '_' || p_cid;
  select data into cur from docs where id = aid;
  r := coalesce(cur->'r', '{}'::jsonb);
  if p_status = '' then
    r := r - p_sid;
  else
    r := r || jsonb_build_object(p_sid, p_status);
  end if;

  insert into docs(id, kind, data, updated_at)
  values (aid, 'a', jsonb_build_object('date', p_date, 'cid', p_cid, 'r', r), now())
  on conflict (id) do update set data = excluded.data, updated_at = now();

  delete from portal_attempts where k = akey;
  return jsonb_build_object('ok', true);
end;
$$;

-- اجازه‌ی فراخوانی بدون احراز هویت (هنرجو/استاد session ندارند)
grant execute on function student_portal(text, text) to anon, authenticated;
grant execute on function teacher_portal(text, text) to anon, authenticated;
grant execute on function teacher_mark(text, text, text, text, text, text) to anon, authenticated;
