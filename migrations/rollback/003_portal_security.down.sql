-- بازگشت مهاجرت ۰۰۳: توابع پورتال به نسخهٔ پیش از این مهاجرت برمی‌گردند.
-- ساده‌ترین راه: فایل اصلی portal.sql را دوباره اجرا کنید (create or replace، رمزها و داده‌ها دست‌نخورده).
-- سپس این فایل را برای حذف توابع کمکی جدید اجرا کنید.
begin;
drop function if exists portal_success(text, text);
drop function if exists portal_fail(text, text);
drop function if exists portal_guard(text, text);
drop function if exists portal_note_n(text, boolean, int, interval);
drop function if exists portal_ip();
-- ستون last_at و ایندکس portal_attempts بی‌ضرر هستند و می‌مانند.
commit;
