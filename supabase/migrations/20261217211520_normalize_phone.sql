-- WhatsApp do aluno sempre no formato internacional (+5514991286897), seja quem for que digite (cadastro do aluno,
-- app do professor, sistema da academia). Sem código do país vale o Brasil (+55); quem digita "+" e outro código
-- (ex.: +1) fica com o dele, e quem já digitou +55 não ganha outro. Mesma regra de `normalizePhone` (@kog/core).
-- Vale para students.phone e student_signup_requests.phone; os números já gravados são corrigidos aqui.
-- Rollback: supabase/rollback/20261217211520_normalize_phone.down.sql (os números corrigidos ficam).

create or replace function public.normalize_phone(p_phone text) returns text
language plpgsql immutable
set search_path = ''
as $$
declare
  v_text text := btrim(coalesce(p_phone, ''));
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if v_digits = '' then
    return null;
  end if;
  -- Digitou o código do país: mantém o que veio, sem acrescentar +55.
  if v_text like '+%' then
    return '+' || v_digits;
  end if;
  if v_digits like '00%' and length(v_digits) > 4 then
    return '+' || substr(v_digits, 3);
  end if;
  v_digits := ltrim(v_digits, '0'); -- 014… (zero da operadora)
  if length(v_digits) in (10, 11) then
    return '+55' || v_digits;
  end if;
  if v_digits like '55%' and length(v_digits) in (12, 13) then
    return '+' || v_digits;
  end if;
  return v_digits;
end $$;

create or replace function public.normalize_phone_column() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.phone := public.normalize_phone(new.phone);
  return new;
end $$;
revoke execute on function public.normalize_phone_column() from public, anon, authenticated;

create trigger students_normalize_phone
  before insert or update of phone on public.students
  for each row execute function public.normalize_phone_column();

create trigger student_signup_requests_normalize_phone
  before insert or update of phone on public.student_signup_requests
  for each row execute function public.normalize_phone_column();

update public.students set phone = public.normalize_phone(phone) where phone is distinct from public.normalize_phone(phone);
update public.student_signup_requests set phone = public.normalize_phone(phone) where phone is distinct from public.normalize_phone(phone);
