-- Desfaz 20261217220000_signup_request_apply_phone (os números já copiados ficam).

create or replace function public.signup_request_apply_name() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.students s
     set name = new.name
   where s.id = new.student_id
     and s.profile_id = new.profile_id
     and s.name is distinct from new.name;
  return new;
end $$;
revoke execute on function public.signup_request_apply_name() from public, anon, authenticated;
