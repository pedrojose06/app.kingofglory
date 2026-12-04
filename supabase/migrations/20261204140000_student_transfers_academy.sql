-- Transferência para a academia com gestão (Matriz).
--
-- A Matriz não tem professor titular no app (é gerida no sistema da academia), então o pedido vai para a academia:
-- to_profile_id fica vazio e to_gym_id já vem preenchido no pedido. Quem aceita ou recusa é um administrador da
-- academia (academy_members.role = 'admin'), pelo app do professor (Pendências) ou pelo sistema da academia (Cadastros).
-- Sair da Matriz para um professor continua fora daqui (feito pelo sistema da academia).
-- Rollback: supabase/rollback/20261204140000_student_transfers_academy.down.sql

alter table public.student_transfers alter column to_profile_id drop not null;
alter table public.student_transfers drop constraint student_transfers_check;
alter table public.student_transfers add constraint student_transfers_target_check
  check (to_profile_id is not null or to_gym_id is not null);
alter table public.student_transfers add constraint student_transfers_not_self_check
  check (to_profile_id is null or from_profile_id <> to_profile_id);
create index student_transfers_to_gym_idx on public.student_transfers (to_gym_id) where status = 'pending' and to_profile_id is null;

-- Pedido para a academia: quem é admin dela também lê.
create or replace function public.can_answer_student_transfer(p_to_profile_id uuid, p_to_gym_id uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select case
    when p_to_profile_id is not null then p_to_profile_id = (select auth.uid())
    else coalesce(public.is_academy_admin(p_to_gym_id), false)
  end
$$;
revoke execute on function public.can_answer_student_transfer(uuid, uuid) from public, anon;
grant execute on function public.can_answer_student_transfer(uuid, uuid) to authenticated;

drop policy student_transfers_select on public.student_transfers;
create policy student_transfers_select on public.student_transfers for select to authenticated
  using (from_profile_id = (select auth.uid()) or public.can_answer_student_transfer(to_profile_id, to_gym_id));

-- ── Destinos: professores (com as academias) e academias com gestão ──────────
drop function public.student_transfer_targets();
create function public.student_transfer_targets()
returns table (profile_id uuid, gym_id uuid, name text, gym_names text[])
language sql stable security definer
set search_path = ''
as $$
  select * from (
    select null::uuid, g.id, coalesce(nullif(trim(g.signup_label), ''), g.name), array[]::text[]
    from public.gyms g
    where public.is_instructor() and g.management_enabled
      and exists (select 1 from public.academy_members am where am.gym_id = g.id and am.role = 'admin')
    order by 3
  ) academies
  union all
  select * from (
    select p.id, null::uuid, p.name, array_agg(g.name order by g.name)
    from public.profiles p
    join public.gym_instructors gi on gi.profile_id = p.id
    join public.gyms g on g.id = gi.gym_id and not g.management_enabled
    where public.is_instructor()
      and p.role = 'instructor'
      and p.id <> (select auth.uid())
    group by p.id, p.name
    order by 3
  ) professors
$$;

-- ── Pedidos abertos: enviados, recebidos e (admin) recebidos pela academia ────
drop function public.my_student_transfers();
create function public.my_student_transfers()
returns table (
  id uuid, direction text, student_id uuid, student_name text, from_gym_name text, from_profile_name text,
  to_name text, to_gym_id uuid, note text, created_at timestamptz
)
language sql stable security definer
set search_path = ''
as $$
  select t.id,
    case when t.from_profile_id = (select auth.uid()) then 'out' else 'in' end,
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

-- ── Pedir: para um professor ou para uma academia com gestão ─────────────────
drop function public.request_student_transfer(uuid, uuid, text);
create function public.request_student_transfer(
  p_student_id uuid, p_to_profile_id uuid default null, p_note text default null, p_to_gym_id uuid default null
)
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
  if (p_to_profile_id is null) = (p_to_gym_id is null) then
    raise exception 'Escolha o professor ou a academia.';
  end if;
  if p_to_profile_id is not null then
    if p_to_profile_id = (select auth.uid()) then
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
  elsif not exists (
    select 1 from public.gyms g
    where g.id = p_to_gym_id and g.management_enabled
      and exists (select 1 from public.academy_members am where am.gym_id = g.id and am.role = 'admin')
  ) then
    raise exception 'Academia não encontrada.';
  end if;
  if exists (select 1 from public.student_transfers t where t.student_id = p_student_id and t.status = 'pending') then
    raise exception 'Este aluno já tem uma transferência aguardando resposta.';
  end if;

  insert into public.student_transfers (student_id, from_gym_id, from_profile_id, to_profile_id, to_gym_id, note)
  values (p_student_id, v_gym, (select auth.uid()), p_to_profile_id, p_to_gym_id, nullif(trim(p_note), ''))
  returning id into v_id;
  return v_id;
end;
$$;

-- ── Recusar: o professor de destino ou um admin da academia de destino ───────
create or replace function public.decline_student_transfer(p_transfer_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.student_transfers set status = 'declined', decided_at = now()
  where id = p_transfer_id and status = 'pending' and public.can_answer_student_transfer(to_profile_id, to_gym_id);
  if not found then
    raise exception 'Transferência não encontrada ou já respondida.';
  end if;
end;
$$;

-- ── Aceitar: professor escolhe uma academia dele; na academia com gestão, é ela ─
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
  where id = p_transfer_id and status = 'pending' and public.can_answer_student_transfer(to_profile_id, to_gym_id)
  for update;
  if t.id is null then
    raise exception 'Transferência não encontrada ou já respondida.';
  end if;
  if t.to_profile_id is null then
    if p_gym_id is distinct from t.to_gym_id then
      raise exception 'O aluno vai para a academia do pedido.';
    end if;
  elsif not exists (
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

revoke execute on function public.student_transfer_targets() from public, anon;
revoke execute on function public.my_student_transfers() from public, anon;
revoke execute on function public.request_student_transfer(uuid, uuid, text, uuid) from public, anon;
grant execute on function public.student_transfer_targets() to authenticated;
grant execute on function public.my_student_transfers() to authenticated;
grant execute on function public.request_student_transfer(uuid, uuid, text, uuid) to authenticated;
