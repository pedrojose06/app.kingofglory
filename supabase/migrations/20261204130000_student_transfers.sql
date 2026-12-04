-- Transferência de aluno entre professores.
--
-- O professor titular (dono da academia do aluno) pede a transferência para outro professor; o outro aceita em
-- Pendências, escolhendo em qual academia dele o aluno entra. O aluno é o mesmo registro (conta no app, graduações,
-- autorização de imagem e rosto vão junto); muda só a academia, então o professor antigo deixa de ver o aluno.
--
-- Presenças: cada presença é da academia em que foi marcada (attendance.gym_id) e continua lá, com o professor antigo.
-- Na transferência vai o saldo: os totais viram o saldo inicial do aluno (opening_*), e as presenças antigas ficam
-- marcadas com carried_over_at para não contarem duas vezes (student_progress, student_absence_streaks e o portal do
-- aluno passam a ignorá-las). As listas por aula (class_turnout) do professor antigo não mudam.
--
-- Rollback: supabase/rollback/20261204130000_student_transfers.down.sql

-- ── Presenças levadas no saldo ───────────────────────────────────────────────
alter table public.attendance add column carried_over_at timestamptz;
comment on column public.attendance.carried_over_at is
  'Presença que entrou no saldo do aluno numa transferência de professor: não conta mais nos totais do aluno.';

-- ── Pedidos de transferência ─────────────────────────────────────────────────
create table public.student_transfers (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade,
  from_gym_id uuid not null references public.gyms (id) on delete cascade,
  from_profile_id uuid not null references public.profiles (id) on delete cascade,
  to_profile_id uuid not null references public.profiles (id) on delete cascade,
  to_gym_id uuid references public.gyms (id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  note text check (note is null or length(note) <= 500),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  check (from_profile_id <> to_profile_id)
);
comment on table public.student_transfers is
  'Pedido de transferência de aluno do professor titular para outro professor (aceito em Pendências).';
-- Um pedido aberto por aluno.
create unique index student_transfers_one_pending on public.student_transfers (student_id) where status = 'pending';
create index student_transfers_to_idx on public.student_transfers (to_profile_id) where status = 'pending';
create index student_transfers_from_idx on public.student_transfers (from_profile_id) where status = 'pending';

alter table public.student_transfers enable row level security;
-- Leitura só para os dois professores; escrita só pelas funções abaixo.
create policy student_transfers_select on public.student_transfers for select to authenticated
  using (from_profile_id = (select auth.uid()) or to_profile_id = (select auth.uid()));

-- ── Para quem transferir ─────────────────────────────────────────────────────
-- security definer: um professor não enxerga os outros professores nem as academias deles; aqui só saem nomes.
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

-- ── Pedidos abertos do professor (enviados e recebidos), com os nomes ────────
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

-- ── Pedir ────────────────────────────────────────────────────────────────────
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

-- ── Cancelar (quem pediu) e recusar (quem recebeu) ───────────────────────────
create function public.cancel_student_transfer(p_transfer_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.student_transfers set status = 'cancelled', decided_at = now()
  where id = p_transfer_id and status = 'pending' and from_profile_id = (select auth.uid());
  if not found then
    raise exception 'Transferência não encontrada ou já respondida.';
  end if;
end;
$$;

create function public.decline_student_transfer(p_transfer_id uuid)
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

-- ── Aceitar: o aluno entra na academia escolhida, com o saldo ────────────────
create function public.accept_student_transfer(p_transfer_id uuid, p_gym_id uuid)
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

revoke execute on function public.student_transfer_targets() from public, anon;
revoke execute on function public.my_student_transfers() from public, anon;
revoke execute on function public.request_student_transfer(uuid, uuid, text) from public, anon;
revoke execute on function public.cancel_student_transfer(uuid) from public, anon;
revoke execute on function public.decline_student_transfer(uuid) from public, anon;
revoke execute on function public.accept_student_transfer(uuid, uuid) from public, anon;
grant execute on function public.student_transfer_targets() to authenticated;
grant execute on function public.my_student_transfers() to authenticated;
grant execute on function public.request_student_transfer(uuid, uuid, text) to authenticated;
grant execute on function public.cancel_student_transfer(uuid) to authenticated;
grant execute on function public.decline_student_transfer(uuid) to authenticated;
grant execute on function public.accept_student_transfer(uuid, uuid) to authenticated;

-- ── Totais do aluno ignoram as presenças levadas no saldo ────────────────────
create or replace view public.student_progress
with (security_invoker = true) as
select
  s.id as student_id,
  s.gym_id,
  g.rank_id as current_rank_id,
  g.graduated_at as last_graduated_at,
  (
    (
      select coalesce(sum(a.credits), 0) from public.attendance a
      where a.student_id = s.id and a.carried_over_at is null
        and a.status in ('present', 'late')
        and (g.graduated_at is null or a.date > g.graduated_at)
    )
    + case when o.counts then s.opening_present else least(coalesce(s.opening_after_grad, 0), s.opening_present) end
  )::integer as attendance_since,
  (
    (
      select coalesce(sum(a.credits), 0) from public.attendance a
      where a.student_id = s.id and a.carried_over_at is null and a.status in ('present', 'late')
    ) + s.opening_present
  )::integer as attendance_total,
  (
    select max(a.date) from public.attendance a
    where a.student_id = s.id and a.carried_over_at is null and a.status in ('present', 'late')
  ) as last_attendance_on,
  (
    (
      select coalesce(sum(case when a.status = 'absent' then 1 else a.credits end), 0) from public.attendance a
      where a.student_id = s.id and a.carried_over_at is null
        and a.status in ('present', 'late', 'absent')
        and (g.graduated_at is null or a.date > g.graduated_at)
    )
    + case when o.counts then s.opening_present + s.opening_absent
        else least(coalesce(s.opening_after_grad, 0), s.opening_present) end
  )::integer as classes_since
from public.students s
left join lateral (
  select sg.rank_id, sg.graduated_at
  from public.student_graduations sg
  where sg.student_id = s.id
  order by sg.graduated_at desc, sg.created_at desc
  limit 1
) g on true
cross join lateral (
  select g.graduated_at is null or g.graduated_at < coalesce(s.opening_from, s.opening_until) as counts
) o;

create or replace view public.student_absence_streaks
with (security_invoker = true) as
select
  s.id as student_id,
  s.gym_id,
  lp.last_present_on,
  (
    select count(*) from public.attendance a
    where a.student_id = s.id and a.carried_over_at is null
      and a.class_id is not null
      and a.status = 'absent'
      and (lp.last_present_on is null or a.date > lp.last_present_on)
  )::integer as absences_in_row
from public.students s
left join lateral (
  select max(a.date) as last_present_on
  from public.attendance a
  where a.student_id = s.id and a.carried_over_at is null and a.status in ('present', 'late')
) lp on true
where s.active;

-- Portal do aluno: a lista de presenças não repete o que já está no saldo.
create or replace function public.portal_payload(p_student_id uuid)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'student', jsonb_build_object(
      'id', s.id,
      'name', s.name,
      'active', s.active,
      'track', s.track,
      'birth_date', s.birth_date,
      'started_on', s.started_on,
      'created_at', s.created_at,
      'opening_present', s.opening_present,
      'opening_absent', s.opening_absent,
      'opening_from', s.opening_from,
      'opening_until', s.opening_until,
      'opening_after_grad', s.opening_after_grad
    ),
    'gym_name', g.name,
    'next_graduation_on', (select gs.next_on from public.graduation_schedule gs where gs.track = s.track),
    'progress', (
      select to_jsonb(p) from public.student_progress p where p.student_id = s.id
    ),
    'graduations', coalesce((
      select jsonb_agg(jsonb_build_object('rank_id', sg.rank_id, 'graduated_at', sg.graduated_at)
                       order by sg.graduated_at desc, sg.created_at desc)
      from public.student_graduations sg where sg.student_id = s.id
    ), '[]'::jsonb),
    'ranks', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.grade) from public.ranks r where r.track = s.track
    ), '[]'::jsonb),
    'attendance', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', a.id,
               'date', a.date,
               'status', a.status,
               'class_id', a.class_id,
               'title', c.title,
               'start_time', c.start_time,
               'location_label', a.location_label,
               'walk_in_period', a.walk_in_period,
               'credits', a.credits
             ) order by a.date desc, c.start_time desc nulls last,
               case a.walk_in_period when 'noite' then 1 when 'tarde' then 2 when 'manha' then 3 else 4 end)
      from public.attendance a
      left join public.classes c on c.id = a.class_id
      where a.student_id = s.id and a.carried_over_at is null
    ), '[]'::jsonb)
  )
  from public.students s
  join public.gyms g on g.id = s.gym_id
  where s.id = p_student_id
$$;
