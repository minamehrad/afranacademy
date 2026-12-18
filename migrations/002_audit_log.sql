-- AFRAN MANAGER — مهاجرت ۰۰۲: ثبت سابقهٔ تغییرات (چه کسی، چه زمانی، چه مقداری)
-- پوشش: حضور و غیاب (a)، پرداخت‌ها (p)، هزینه‌ها (e)، حقوق (sa)، دریافتی مشارکت (sh)، شهریهٔ دستی (d با fixed)
-- فقط اضافه می‌کند؛ هیچ رکوردی را تغییر یا حذف نمی‌کند. جدول فقط-افزودنی است (کسی نمی‌تواند ویرایش/حذفش کند).
-- ⚠ با Postgres واقعی در محیط توسعه اجرا نشده است.
begin;

create table if not exists docs_audit (
  id       bigserial primary key,
  doc_id   text        not null,
  kind     text,
  op       text        not null,           -- INSERT | UPDATE | DELETE
  old_data jsonb,
  new_data jsonb,
  actor    text        not null,           -- uuid مدیر، یا t:<شناسهٔ استاد> برای پورتال استاد
  at       timestamptz not null default clock_timestamp()
);
create index if not exists docs_audit_doc_idx on docs_audit (doc_id, at);
create index if not exists docs_audit_at_idx on docs_audit (at);
alter table docs_audit enable row level security;
revoke all on docs_audit from anon, authenticated;
grant select on docs_audit to authenticated;

do $$
begin
  drop policy if exists docs_audit_admin on docs_audit;
  create policy docs_audit_admin on docs_audit for select to authenticated using (afran_is_admin());
end $$;

create or replace function afran_audit_docs()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  k text := coalesce(new.kind, old.kind);
  who text := coalesce(nullif(current_setting('afran.actor', true), ''), auth.uid()::text, 'anon');
begin
  if k not in ('a', 'p', 'e', 'sa', 'sh', 'd') then
    return coalesce(new, old);
  end if;
  -- شهریهٔ خودکار هر ماه تغییر می‌کند؛ فقط شهریهٔ دستی/عدم‌ثبت‌نام ثبت شود
  if k = 'd' and not (coalesce((coalesce(new.data, old.data))->>'fixed', 'false') = 'true') then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and new.data is not distinct from old.data then
    return new;
  end if;
  insert into docs_audit (doc_id, kind, op, old_data, new_data, actor)
  values (coalesce(new.id, old.id), k, tg_op,
          case when tg_op = 'INSERT' then null else old.data end,
          case when tg_op = 'DELETE' then null else new.data end,
          who);
  return coalesce(new, old);
end $$;

drop trigger if exists docs_audit_trg on docs;
create trigger docs_audit_trg after insert or update or delete on docs
  for each row execute function afran_audit_docs();

commit;
