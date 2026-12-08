-- Nota e observação da graduação, escritas pelo professor e visíveis ao aluno.
-- `notes` continua interna (ex.: "Importado do DojoWeb").
alter table public.student_graduations
  add column score numeric(3, 1) check (score >= 0 and score <= 10),
  add column feedback text check (char_length(feedback) <= 1000);

-- Portal do aluno: graduações levam nota e observação.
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
      select jsonb_agg(jsonb_build_object('rank_id', sg.rank_id, 'graduated_at', sg.graduated_at, 'score', sg.score, 'feedback', sg.feedback)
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
