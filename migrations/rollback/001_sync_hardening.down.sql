-- بازگشت مهاجرت ۰۰۱. داده‌های docs دست‌نخورده می‌مانند.
-- نسخهٔ جدید cloud.js اگر این توابع را نیابد، خودکار به رفتار قبلی (upsert ساده + فهرست شناسه‌ها) برمی‌گردد.
begin;
drop function if exists afran_put_docs(jsonb);
drop trigger if exists docs_tombstone on docs;
drop function if exists afran_log_delete();
drop table if exists docs_tombstones;
drop trigger if exists docs_touch on docs;
drop function if exists afran_touch_docs();
drop index if exists docs_sync_idx;
commit;
