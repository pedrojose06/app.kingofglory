-- Desfaz 20261208172208_class_substitute_academy (volta ao substituto só entre professores do app).

drop function if exists public.my_substitute_classes(date);

create or replace function public.list_instructors()
returns table (id uuid, name text)
language sql stable security definer
set search_path = ''
as $$
  select p.id, p.name
  from public.profiles p
  where p.role = 'instructor' and public.is_instructor()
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
    if not exists (select 1 from public.profiles p where p.id = new.substitute_id and p.role = 'instructor') then
      raise exception 'O substituto precisa ser professor';
    end if;
  end if;
  return new;
end $$;

drop function if exists public.is_class_teacher(uuid);
