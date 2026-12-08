-- Lembrete de chamada da aula com substituto: dispara no horário que o professor da aula configurou, mas vai para o
-- substituto (que faz a chamada), não para o professor. Quem não tem notificação no aparelho (a equipe do sistema
-- da academia usa o navegador, sem push) recebe por e-mail: o item traz `email` só para o substituto.

create or replace function public.claim_attendance_reminders()
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_today date := public.today_sp();
  v_result jsonb;
begin
  with due as (
    update public.attendance_reminders r
    set last_sent_on = v_today
    where public.attendance_reminder_is_due(r.remind_at, r.last_sent_on)
    returning r.id, r.profile_id, r.schedule_id
  ),
  open_classes as (
    -- Aulas da grade: a linha em `classes` só existe depois que o app é aberto no dia, então parte da grade.
    -- O substituto só existe na linha em `classes` (é escolhido nela).
    select d.id as reminder_id,
           coalesce(c.substitute_id, d.profile_id) as recipient,
           c.substitute_id is not null as substitute,
           c.id as class_id,
           coalesce(c.start_time, s.start_time) as start_time,
           coalesce(c.title, s.title) as title,
           g.name as gym
    from due d
    join public.class_schedules s on
      case
        when d.schedule_id is not null then s.id = d.schedule_id
        else s.instructor_id = d.profile_id and not exists (
          select 1 from public.attendance_reminders o
          where o.profile_id = d.profile_id and o.schedule_id = s.id
        )
      end
    join public.gyms g on g.id = s.gym_id
    left join public.classes c on c.schedule_id = s.id and c.date = v_today
    where s.active
      and s.weekday = extract(dow from v_today)
      and s.starts_on <= v_today
      and (s.ends_on is null or s.ends_on >= v_today)
      and coalesce(c.status, 'scheduled') = 'scheduled'
      and exists (
        select 1 from public.gym_instructors gi
        where gi.gym_id = s.gym_id and gi.profile_id = d.profile_id
      )
    union all
    -- Aulas extras (fora da grade) entram no lembrete geral de quem as criou.
    select d.id, coalesce(c.substitute_id, d.profile_id), c.substitute_id is not null, c.id, c.start_time, c.title, g.name
    from due d
    join public.classes c on c.instructor_id = d.profile_id
    join public.gyms g on g.id = c.gym_id
    where d.schedule_id is null
      and c.schedule_id is null
      and c.date = v_today
      and c.status = 'scheduled'
  ),
  grouped as (
    select o.reminder_id, o.recipient, bool_or(o.substitute) as substitute,
           jsonb_agg(
             jsonb_build_object('class_id', o.class_id, 'start_time', to_char(o.start_time, 'HH24:MI'), 'title', o.title, 'gym', o.gym)
             order by o.start_time nulls last, o.gym
           ) as classes
    from open_classes o
    group by o.reminder_id, o.recipient
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'reminder_id', k.reminder_id,
    'profile_id', k.recipient,
    'substitute', k.substitute,
    'instructor', pr.role = 'instructor',
    'name', pr.name,
    'email', case when k.substitute then u.email end,
    'classes', k.classes,
    'subscriptions', coalesce(p.subscriptions, '[]'::jsonb)
  )), '[]'::jsonb)
  into v_result
  from grouped k
  join public.profiles pr on pr.id = k.recipient
  left join auth.users u on u.id = k.recipient
  left join lateral (
    select jsonb_agg(jsonb_build_object('id', ps.id, 'endpoint', ps.endpoint, 'p256dh', ps.p256dh, 'auth', ps.auth))
      as subscriptions
    from public.push_subscriptions ps where ps.profile_id = k.recipient
  ) p on true
  where p.subscriptions is not null or (k.substitute and u.email is not null);

  return v_result;
end $$;
