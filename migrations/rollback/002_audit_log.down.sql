-- بازگشت مهاجرت ۰۰۲. ⚠ جدول docs_audit (سابقهٔ تغییرات) حذف می‌شود؛ اگر می‌خواهید نگه دارید فقط تریگر را بردارید.
begin;
drop trigger if exists docs_audit_trg on docs;
drop function if exists afran_audit_docs();
-- drop table if exists docs_audit;   -- فقط اگر واقعاً سابقه را نمی‌خواهید
commit;
