-- my_student_transfers: o mesmo pedido pode ser "enviado por mim" e "para eu responder" (ex.: o professor titular
-- que também é admin da Matriz transfere o próprio aluno para a Matriz). Antes a direção era uma só ('out' ganhava),
-- e o admin não via o pedido para aceitar. Agora vêm sent_by_me e can_answer; direction fica por compatibilidade.
-- Rollback: supabase/rollback/20261204032823_student_transfers_both_sides.down.sql

drop function public.my_student_transfers();
create function public.my_student_transfers()
returns table (
  id uuid, direction text, sent_by_me boolean, can_answer boolean, student_id uuid, student_name text,
  from_gym_name text, from_profile_name text, to_name text, to_gym_id uuid, note text, created_at timestamptz
)
language sql stable security definer
set search_path = ''
as $$
  select t.id,
    case when public.can_answer_student_transfer(t.to_profile_id, t.to_gym_id) then 'in' else 'out' end,
    t.from_profile_id = (select auth.uid()),
    public.can_answer_student_transfer(t.to_profile_id, t.to_gym_id),
    t.student_id, s.name, g.name, pf.name,
    coalesce(pt.name, nullif(trim(tg.signup_label), ''), tg.name),
    case when t.to_profile_id is null then t.to_gym_id end,
    t.note, t.created_at
  from public.student_transfers t
  join public.students s on s.id = t.student_id
  join public.gyms g on g.id = t.from_gym_id
  join public.profiles pf on pf.id = t.from_profile_id
  left join public.profiles pt on pt.id = t.to_profile_id
  left join public.gyms tg on tg.id = t.to_gym_id
  where t.status = 'pending'
    and (t.from_profile_id = (select auth.uid()) or public.can_answer_student_transfer(t.to_profile_id, t.to_gym_id))
  order by t.created_at
$$;

revoke execute on function public.my_student_transfers() from public, anon;
grant execute on function public.my_student_transfers() to authenticated;
