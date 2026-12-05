-- AFRAN MANAGER — پورتال هنرجو و استاد
-- این فایل را یک بار در Supabase SQL Editor اجرا کنید:
--   Dashboard → SQL Editor → New query → کل این فایل را Paste کنید → Run
-- دو تابع زیر اجازه می‌دهند هنرجو/استاد با نام کاربری + رمز ۵ رقتی وارد شوند
-- و فقط داده‌ی خودشان را ببینند. جدول docs محافظت‌شده می‌ماند.

-- pgcrypto (در Supabase پیش‌فرض فعال است)
create extension if not exists pgcrypto;

-- ============================================================
-- ۱) پورتال هنرجو
--    ورودی: p_un = نام کاربری، p_pin = رمز ۵ رقمی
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
begin
  -- پیدا کردن هنرجو با نام کاربری
  select data into s from docs where kind = 's' and data->>'un' = p_un limit 1;
  if s is null then
    return jsonb_build_object('ok', false, 'err', 'نام کاربری پیدا نشد');
  end if;
  -- بررسی رمز
  if s->>'pin' is null or length(s->>'pin') < 4 or s->>'pin' <> p_pin then
    return jsonb_build_object('ok', false, 'err', 'رمز اشتباه است');
  end if;
  s_id := s->>'id';

  -- کلاس‌هایی که این هنرجو در آن‌هاست
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',    c.data->>'id',
    'name',  c.data->>'name',
    'subject', c.data->>'subject',
    'teacher', (select t.data->>'name' from docs t where t.kind='t' and t.data->>'id' = c.data->>'teacher'),
    'days',  c.data->'days',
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
--    ورودی: p_un = نام کاربری، p_pin = رمز ۵ رقمی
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
begin
  select data into t from docs where kind = 't' and data->>'un' = p_un limit 1;
  if t is null then
    return jsonb_build_object('ok', false, 'err', 'نام کاربری پیدا نشد');
  end if;
  if t->>'pin' is null or length(t->>'pin') < 4 or t->>'pin' <> p_pin then
    return jsonb_build_object('ok', false, 'err', 'رمز اشتباه است');
  end if;
  t_id := t->>'id';

  -- کلاس‌های این استاد + هنرجویان هر کلاس
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',    c.data->>'id',
    'name',  c.data->>'name',
    'subject', c.data->>'subject',
    'days',  c.data->'days',
    'start', c.data->>'start',
    'end',   c.data->>'end',
    'active', c.data->>'active',
    'students', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name',  (ss.data->>'first') || ' ' || coalesce(ss.data->>'last',''),
        'group', ss.data->>'group',
        'phone', ss.data->>'phone'
      ))
      from jsonb_array_elements_text(c.data->'students') as sid
      left join docs ss on ss.kind = 's' and ss.data->>'id' = sid
    ), '[]'::jsonb)
  )), '[]'::jsonb) into classes
  from docs c
  where c.kind = 'c' and c.data->>'teacher' = t_id;

  return jsonb_build_object(
    'ok',    true,
    'name',  t->>'name',
    'role',  t->>'role',
    'classes', classes
  );
end;
$$;

-- اجازه‌ی فراخوانی بدون احراز هویت (هنرجو/استاد session ندارند)
grant execute on function student_portal(text, text) to anon, authenticated;
grant execute on function teacher_portal(text, text) to anon, authenticated;
