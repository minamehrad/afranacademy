-- AFRAN MANAGER — مهاجرت ۰۰۱: همگام‌سازی مطمئن (مکان‌نمای ترکیبی، tombstone حذف، ثبت با بررسی نسخه)
-- پشتیبان‌سازگار: هیچ ردیف docs حذف یا تغییر داده نمی‌شود؛ فقط ستون/ایندکس/تریگر/جدول جدید اضافه می‌شود.
-- اجرا: Supabase → SQL Editor → کل فایل → Run (اجرای دوباره بی‌خطر است).
-- بازگشت: migrations/rollback/001_sync_hardening.down.sql
-- ⚠ این فایل با Postgres واقعی در محیط توسعه اجرا نشده است؛ ابتدا روی یک پروژهٔ Supabase آزمایشی یا بعد از پشتیبان‌گیری اجرا کنید.

begin;

-- ۱) ستون updated_at باید همیشه وجود داشته باشد (در پروژهٔ شما از قبل هست؛ اینجا فقط اطمینان)
alter table docs add column if not exists updated_at timestamptz not null default now();

-- ۲) ایندکس برای مکان‌نمای ترکیبی (updated_at, id)
create index if not exists docs_sync_idx on docs (updated_at, id);

-- ۳) تریگر: updated_at در هر درج/ویرایش، با clock_timestamp() (نه now()) تا تراکنش‌های طولانی زمان قدیمی نگیرند
create or replace function afran_touch_docs()
returns trigger language plpgsql as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end $$;

drop trigger if exists docs_touch on docs;
create trigger docs_touch before insert or update on docs
  for each row execute function afran_touch_docs();

-- ۴) tombstone: حذف روی یک دستگاه به بقیهٔ دستگاه‌ها می‌رسد، بدون مقایسهٔ فهرست کامل شناسه‌ها
create table if not exists docs_tombstones (
  id         text        not null,
  deleted_at timestamptz not null default clock_timestamp(),
  primary key (id, deleted_at)
);
create index if not exists docs_tombstones_cursor_idx on docs_tombstones (deleted_at, id);
alter table docs_tombstones enable row level security;
revoke all on docs_tombstones from anon;

create or replace function afran_log_delete()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into docs_tombstones (id) values (old.id);
  return old;
end $$;

drop trigger if exists docs_tombstone on docs;
create trigger docs_tombstone after delete on docs
  for each row execute function afran_log_delete();

-- فقط مدیر می‌خواند؛ نوشتن فقط از طریق تریگر (security definer)
do $$
begin
  if exists (select 1 from pg_proc where proname = 'afran_is_admin') then
    drop policy if exists docs_tombstones_admin on docs_tombstones;
    create policy docs_tombstones_admin on docs_tombstones for select to authenticated
      using (afran_is_admin());
  else
    raise exception 'تابع afran_is_admin وجود ندارد؛ ابتدا portal.sql را اجرا کنید.';
  end if;
end $$;

-- ۵) ثبت با کنترل نسخه (optimistic concurrency)
--    ورودی: [{id, kind, data, base}]  که base = updated_at سروری است که دستگاه آخرین بار دیده (یا null)
--    اگر ردیف بعد از base تغییر کرده و داده فرق دارد → conflict (چیزی نوشته نمی‌شود) و ردیف سرور برگردانده می‌شود
--    security invoker: همان RLS مدیر اعمال می‌شود
create or replace function afran_put_docs(p_rows jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  r jsonb;
  ex docs%rowtype;
  base timestamptz;
  ts timestamptz;
  applied jsonb := '[]'::jsonb;
  conflicts jsonb := '[]'::jsonb;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'p_rows must be a json array';
  end if;

  for r in select value from jsonb_array_elements(p_rows) loop
    base := nullif(r->>'base', '')::timestamptz;
    select * into ex from docs where id = r->>'id' for update;

    if found and ex.data is not distinct from (r->'data') then
      -- همان داده روی سرور هست؛ بدون نوشتن، فقط نسخه را اعلام کن
      applied := applied || jsonb_build_array(jsonb_build_object('id', ex.id, 'updated_at', ex.updated_at));
    elsif found and (base is null or ex.updated_at is distinct from base) then
      conflicts := conflicts || jsonb_build_array(jsonb_build_object(
        'id', ex.id, 'kind', ex.kind, 'data', ex.data, 'updated_at', ex.updated_at));
    else
      insert into docs (id, kind, data, updated_at)
      values (r->>'id', r->>'kind', r->'data', clock_timestamp())
      on conflict (id) do update
        set data = excluded.data, kind = excluded.kind, updated_at = clock_timestamp()
      returning updated_at into ts;
      applied := applied || jsonb_build_array(jsonb_build_object('id', r->>'id', 'updated_at', ts));
    end if;
  end loop;

  return jsonb_build_object('applied', applied, 'conflicts', conflicts);
end $$;

revoke all on function afran_put_docs(jsonb) from public, anon;
grant execute on function afran_put_docs(jsonb) to authenticated;

commit;
