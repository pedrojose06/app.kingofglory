-- Desfaz 20261217230000_normalize_phone (os números já corrigidos ficam no formato +55…).

drop trigger if exists students_normalize_phone on public.students;
drop trigger if exists student_signup_requests_normalize_phone on public.student_signup_requests;
drop function if exists public.normalize_phone_column();
drop function if exists public.normalize_phone(text);
