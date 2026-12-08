-- Substituto também pode ser da equipe do sistema da academia (admin ou professor em academy_members), mesmo sem
-- conta de professor no app: ele faz a chamada da aula recebida pelo sistema da academia (Diários).

create or replace function public.is_class_teacher(p_profile_id uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.profiles p where p.id = p_profile_id and p.role = 'instructor')
      or exists (select 1 from public.academy_members am where am.profile_id = p_profile_id and am.role in ('admin', 'professor'))
$$;

-- Quem pode receber uma aula: professores do app e a equipe (admin/professor) do sistema da academia.
-- Chamável por professor do app ou pela equipe da academia.
create or replace function public.list_instructors()
returns table (id uuid, name text)
language sql stable security definer
set search_path = ''
as $$
  select p.id, p.name
  from public.profiles p
  where public.is_class_teacher(p.id) and public.is_class_teacher((select auth.uid()))
  order by p.name
$$;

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

  if new.substitute_id is not null and new.substitute_id is distinct from old.substitute_id then
    if not public.is_class_teacher(new.substitute_id) then
      raise exception 'O substituto precisa ser professor';
    end if;
  end if;
  return new;
end $$;

-- Aulas que o usuário vai dar como substituto (para os Diários do sistema da academia), com o nome da academia.
create or replace function public.my_substitute_classes(p_from date)
returns table (id uuid, gym_id uuid, gym_name text, date date, start_time time, title text, status public.class_status, instructor_name text)
language sql stable security definer
set search_path = ''
as $$
  select c.id, c.gym_id, g.name, c.date, c.start_time, c.title, c.status, p.name
  from public.classes c
  join public.gyms g on g.id = c.gym_id
  join public.profiles p on p.id = c.instructor_id
  where c.substitute_id = (select auth.uid()) and c.date >= p_from
  order by c.date, c.start_time
$$;

revoke execute on function public.is_class_teacher(uuid), public.my_substitute_classes(date) from public, anon;
grant execute on function public.is_class_teacher(uuid), public.my_substitute_classes(date) to authenticated;
