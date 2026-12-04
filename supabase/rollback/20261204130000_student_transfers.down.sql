-- Desfaz 20261204130000_student_transfers.
-- Atenção: se alguma transferência já foi aceita, o saldo do aluno (opening_*) já inclui as presenças antigas;
-- sem o filtro de carried_over_at elas voltariam a contar duas vezes. Antes de desfazer, zere o saldo desses alunos
-- (ou não desfaça depois de transferências aceitas).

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
      where a.student_id = s.id
        and a.status in ('present', 'late')
        and (g.graduated_at is null or a.date > g.graduated_at)
    )
    + case when o.counts then s.opening_present else least(coalesce(s.opening_after_grad, 0), s.opening_present) end
  )::integer as attendance_since,
  (
    (
      select coalesce(sum(a.credits), 0) from public.attendance a
      where a.student_id = s.id and a.status in ('present', 'late')
    ) + s.opening_present
  )::integer as attendance_total,
  (
    select max(a.date) from public.attendance a
    where a.student_id = s.id and a.status in ('present', 'late')
  ) as last_attendance_on,
  (
    (
      select coalesce(sum(case when a.status = 'absent' then 1 else a.credits end), 0) from public.attendance a
      where a.student_id = s.id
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
    where a.student_id = s.id
      and a.class_id is not null
      and a.status = 'absent'
      and (lp.last_present_on is null or a.date > lp.last_present_on)
  )::integer as absences_in_row
from public.students s
left join lateral (
  select max(a.date) as last_present_on
  from public.attendance a
  where a.student_id = s.id and a.status in ('present', 'late')
) lp on true
where s.active;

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
      where a.student_id = s.id
    ), '[]'::jsonb)
  )
  from public.students s
  join public.gyms g on g.id = s.gym_id
  where s.id = p_student_id
$$;

drop function if exists public.accept_student_transfer(uuid, uuid);
drop function if exists public.decline_student_transfer(uuid);
drop function if exists public.cancel_student_transfer(uuid);
drop function if exists public.request_student_transfer(uuid, uuid, text);
drop function if exists public.my_student_transfers();
drop function if exists public.student_transfer_targets();
drop table if exists public.student_transfers;
alter table public.attendance drop column if exists carried_over_at;
