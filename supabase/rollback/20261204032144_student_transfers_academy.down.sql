-- Desfaz 20261204032144_student_transfers_academy (volta à transferência só entre professores).
-- Pedidos para a academia ainda abertos são cancelados antes (a coluna to_profile_id volta a ser obrigatória).

update public.student_transfers set status = 'cancelled', decided_at = now() where status = 'pending' and to_profile_id is null;

drop policy student_transfers_select on public.student_transfers;
create policy student_transfers_select on public.student_transfers for select to authenticated
  using (from_profile_id = (select auth.uid()) or to_profile_id = (select auth.uid()));

drop function public.student_transfer_targets();
create function public.student_transfer_targets()
returns table (profile_id uuid, name text, gym_names text[])
language sql stable security definer
set search_path = ''
as $$
  select p.id, p.name, array_agg(g.name order by g.name)
  from public.profiles p
  join public.gym_instructors gi on gi.profile_id = p.id
  join public.gyms g on g.id = gi.gym_id and not g.management_enabled
  where public.is_instructor()
    and p.role = 'instructor'
    and p.id <> (select auth.uid())
  group by p.id, p.name
  order by p.name
$$;


drop function public.my_student_transfers();
create function public.my_student_transfers()
returns table (
  id uuid, direction text, student_id uuid, student_name text, from_gym_name text, from_profile_name text,
  to_profile_name text, note text, created_at timestamptz
)
language sql stable security definer
set search_path = ''
as $$
  select t.id,
    case when t.to_profile_id = (select auth.uid()) then 'in' else 'out' end,
    t.student_id, s.name, g.name, pf.name, pt.name, t.note, t.created_at
  from public.student_transfers t
  join public.students s on s.id = t.student_id
  join public.gyms g on g.id = t.from_gym_id
  join public.profiles pf on pf.id = t.from_profile_id
  join public.profiles pt on pt.id = t.to_profile_id
  where t.status = 'pending'
    and (t.from_profile_id = (select auth.uid()) or t.to_profile_id = (select auth.uid()))
  order by t.created_at
$$;


drop function public.request_student_transfer(uuid, uuid, text, uuid);
create function public.request_student_transfer(p_student_id uuid, p_to_profile_id uuid, p_note text default null)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_gym uuid;
  v_id uuid;
begin
  select s.gym_id into v_gym from public.students s where s.id = p_student_id for update;
  if v_gym is null or not public.is_gym_owner(v_gym) then
    raise exception 'Só o professor titular da academia do aluno pode transferir.';
  end if;
  if exists (select 1 from public.gyms g where g.id = v_gym and g.management_enabled) then
    raise exception 'Aluno de academia com gestão é transferido pelo sistema da academia.';
  end if;
  if p_to_profile_id is null or p_to_profile_id = (select auth.uid()) then
    raise exception 'Escolha outro professor.';
  end if;
  if not exists (
    select 1 from public.profiles p
    join public.gym_instructors gi on gi.profile_id = p.id
    join public.gyms g on g.id = gi.gym_id and not g.management_enabled
    where p.id = p_to_profile_id and p.role = 'instructor'
  ) then
    raise exception 'Professor não encontrado (ele precisa ter uma academia cadastrada).';
  end if;
  if exists (select 1 from public.student_transfers t where t.student_id = p_student_id and t.status = 'pending') then
    raise exception 'Este aluno já tem uma transferência aguardando resposta.';
  end if;

  insert into public.student_transfers (student_id, from_gym_id, from_profile_id, to_profile_id, note)
  values (p_student_id, v_gym, (select auth.uid()), p_to_profile_id, nullif(trim(p_note), ''))
  returning id into v_id;
  return v_id;
end;
$$;


create or replace function public.decline_student_transfer(p_transfer_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.student_transfers set status = 'declined', decided_at = now()
  where id = p_transfer_id and status = 'pending' and to_profile_id = (select auth.uid());
  if not found then
    raise exception 'Transferência não encontrada ou já respondida.';
  end if;
end;
$$;


create or replace function public.accept_student_transfer(p_transfer_id uuid, p_gym_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  t public.student_transfers;
  s public.students;
  p public.student_progress;
  v_absent integer;
  v_first date;
begin
  select * into t from public.student_transfers
  where id = p_transfer_id and status = 'pending' and to_profile_id = (select auth.uid())
  for update;
  if t.id is null then
    raise exception 'Transferência não encontrada ou já respondida.';
  end if;
  if not exists (
    select 1 from public.gym_instructors gi join public.gyms g on g.id = gi.gym_id
    where gi.gym_id = p_gym_id and gi.profile_id = (select auth.uid()) and not g.management_enabled
  ) then
    raise exception 'Escolha uma das suas academias.';
  end if;

  select * into s from public.students where id = t.student_id for update;
  if s.gym_id <> t.from_gym_id then
    update public.student_transfers set status = 'cancelled', decided_at = now() where id = t.id;
    raise exception 'O aluno mudou de academia depois do pedido; peça a transferência de novo.';
  end if;

  -- Totais de hoje, contando tudo (a função enxerga as presenças de todas as academias).
  select * into p from public.student_progress where student_id = s.id;
  select count(*) filter (where a.status = 'absent'), min(a.date)
    into v_absent, v_first
  from public.attendance a
  where a.student_id = s.id and a.carried_over_at is null;
  v_first := least(v_first, s.opening_from, s.opening_until, s.started_on);

  -- As presenças antigas ficam na academia antiga e passam a valer só pelo saldo.
  update public.attendance set carried_over_at = now() where student_id = s.id and carried_over_at is null;

  -- O saldo começa em v_first (antes ou junto da última graduação, quando houver): assim student_progress usa
  -- opening_after_grad para "desde a graduação" e o total para "no total", como antes da transferência.
  update public.students set
    gym_id = p_gym_id,
    opening_present = coalesce(p.attendance_total, 0),
    opening_absent = s.opening_absent + coalesce(v_absent, 0),
    opening_from = v_first,
    opening_until = public.today_sp(),
    opening_after_grad = coalesce(p.attendance_since, 0)
  where id = s.id;

  update public.student_transfers set status = 'accepted', to_gym_id = p_gym_id, decided_at = now() where id = t.id;
end;
$$;


drop function public.can_answer_student_transfer(uuid, uuid);

revoke execute on function public.student_transfer_targets() from public, anon;
revoke execute on function public.my_student_transfers() from public, anon;
revoke execute on function public.request_student_transfer(uuid, uuid, text) from public, anon;
grant execute on function public.student_transfer_targets() to authenticated;
grant execute on function public.my_student_transfers() to authenticated;
grant execute on function public.request_student_transfer(uuid, uuid, text) to authenticated;

-- Pedidos já aceitos para a academia ficam com to_profile_id vazio: só dá para voltar o not null sem eles.
drop index if exists public.student_transfers_to_gym_idx;
alter table public.student_transfers drop constraint student_transfers_not_self_check;
alter table public.student_transfers drop constraint student_transfers_target_check;
alter table public.student_transfers add constraint student_transfers_check check (from_profile_id <> to_profile_id);
alter table public.student_transfers alter column to_profile_id set not null;
