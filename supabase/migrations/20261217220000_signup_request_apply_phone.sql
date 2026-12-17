-- WhatsApp do cadastro do aluno: ao aprovar o pedido ligando a um aluno que o professor já tinha cadastrado, o número
-- que o aluno digitou passa para o aluno quando ele estava sem telefone (antes só ia para aluno novo). Número que o
-- professor já tinha posto fica.
-- Rollback: supabase/rollback/20261217220000_signup_request_apply_phone.down.sql

create or replace function public.signup_request_apply_name() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.students s
     set name = new.name,
         phone = coalesce(nullif(trim(s.phone), ''), new.phone)
   where s.id = new.student_id
     and s.profile_id = new.profile_id
     and (s.name is distinct from new.name
          or (new.phone is not null and coalesce(trim(s.phone), '') = ''));
  return new;
end $$;
revoke execute on function public.signup_request_apply_name() from public, anon, authenticated;

-- Alunos já aprovados que ficaram sem o número.
update public.students s
   set phone = r.phone
  from public.student_signup_requests r
 where r.status = 'approved'
   and r.student_id = s.id
   and r.profile_id = s.profile_id
   and r.phone is not null
   and coalesce(trim(s.phone), '') = '';
