-- Push para o professor escolhido como substituto: ao passar uma aula para um professor do app, ele recebe um
-- aviso na hora ("Fulano passou uma aula para você"). Quem é só da equipe do sistema da academia (sem o app do
-- professor, sem push) não recebe esse aviso. Mesmo esquema do aviso de revisão do plano: o aviso fica pendente,
-- a Edge Function `push-reminders` é acordada na hora (pg_net, depois do commit) e o cron de cada minuto acorda de
-- novo se sobrar aviso pendente.

alter table public.classes add column substitute_notify_pending boolean not null default false;
create index classes_substitute_notify_idx on public.classes (id) where substitute_notify_pending;

-- Troca de substituto: só professor do app (role instructor) fica com aviso pendente; tirar o substituto cancela.
create or replace function public.classes_substitute_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if old.substitute_id = (select auth.uid()) and not public.is_gym_member(old.gym_id) then
    if (new.gym_id, new.instructor_id, new.schedule_id, new.date, new.start_time, new.title, new.substitute_id, new.group_id)
       is distinct from
       (old.gym_id, old.instructor_id, old.schedule_id, old.date, old.start_time, old.title, old.substitute_id, old.group_id) then
      raise exception 'Como substituto, você só faz a chamada e o plano desta aula';
    end if;
  end if;

  if new.substitute_id is distinct from old.substitute_id then
    if new.substitute_id is not null and not public.is_class_teacher(new.substitute_id) then
      raise exception 'O substituto precisa ser professor';
    end if;
    new.substitute_notify_pending := new.substitute_id is not null
      and new.date >= public.today_sp()
      and exists (select 1 from public.profiles p where p.id = new.substitute_id and p.role = 'instructor');
  end if;
  return new;
end $$;

-- Depois de gravar: acorda a Edge Function. Falha aqui não desfaz a troca (o cron tenta de novo).
create or replace function public.classes_substitute_notify() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  begin
    perform public.wake_push_reminders();
  exception when others then
    null;
  end;
  return null;
end $$;

create trigger classes_substitute_notify_trg
  after update of substitute_id on public.classes
  for each row when (new.substitute_notify_pending and new.substitute_id is distinct from old.substitute_id)
  execute function public.classes_substitute_notify();

-- O job do pg_cron também acorda a função se houver aviso de substituição pendente.
create or replace function public.dispatch_attendance_reminders()
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.attendance_reminders r
    where public.attendance_reminder_is_due(r.remind_at, r.last_sent_on)
  ) and not exists (
    select 1 from public.lesson_plan_reminders r
    where public.attendance_reminder_is_due(r.remind_at, r.last_sent_on)
  ) and not exists (
    select 1 from public.lesson_plan_shares s where s.review_notify_pending
  ) and not exists (
    select 1 from public.student_class_reminder_due_profiles()
  ) and not exists (
    select 1 from public.student_signup_requests r where r.approval_notify_pending
  ) and not exists (
    select 1 from public.graduation_candidates c where c.notify_pending
  ) and not exists (
    select 1 from public.classes c where c.substitute_notify_pending
  ) then
    return;
  end if;

  perform public.wake_push_reminders();
end $$;

-- Marca os avisos de substituição como enviados e devolve o que mandar: a aula, quem passou e os aparelhos do
-- substituto. Aula que já passou ou foi cancelada não gera aviso. Chamado só pela Edge Function (service_role).
create or replace function public.claim_substitute_notifications()
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  with claimed as (
    update public.classes c
       set substitute_notify_pending = false
     where c.substitute_notify_pending
    returning c.id, c.substitute_id, c.instructor_id, c.gym_id, c.date, c.start_time, c.title, c.status
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'class_id', k.id,
    'profile_id', k.substitute_id,
    'date', k.date,
    'start_time', to_char(k.start_time, 'HH24:MI'),
    'title', k.title,
    'gym', g.name,
    'instructor_name', pr.name,
    'subscriptions', p.subscriptions
  )), '[]'::jsonb)
  into v_result
  from claimed k
  join public.gyms g on g.id = k.gym_id
  join public.profiles pr on pr.id = k.instructor_id
  join lateral (
    select jsonb_agg(jsonb_build_object('id', ps.id, 'endpoint', ps.endpoint, 'p256dh', ps.p256dh, 'auth', ps.auth))
      as subscriptions
    from public.push_subscriptions ps where ps.profile_id = k.substitute_id
  ) p on p.subscriptions is not null
  where k.substitute_id is not null and k.status <> 'cancelled' and k.date >= public.today_sp();

  return v_result;
end $$;

revoke execute on function public.classes_substitute_notify() from public, anon, authenticated;
revoke execute on function public.claim_substitute_notifications() from public, anon, authenticated;
grant execute on function public.claim_substitute_notifications() to service_role;
