-- Desfaz 20261208210000_substitute_assigned_push. Antes, publique a Edge Function sem claim_substitute_notifications.
-- Para voltar classes_substitute_guard e dispatch_attendance_reminders, copie as definições de
-- 20261208172208_class_substitute_academy.sql e 20261116024036_plan_review_push.sql (+ as que vieram depois).

drop trigger if exists classes_substitute_notify_trg on public.classes;
drop function if exists public.classes_substitute_notify();
drop function if exists public.claim_substitute_notifications();
alter table public.classes drop column if exists substitute_notify_pending;
