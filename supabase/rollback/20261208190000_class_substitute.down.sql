-- Desfaz 20261208190000_class_substitute.

drop function if exists public.list_instructors();
drop function if exists public.substitute_gyms();
drop policy if exists classes_select_substitute on public.classes;
drop policy if exists classes_update_substitute on public.classes;
drop policy if exists students_select_substitute on public.students;
drop policy if exists attendance_select_substitute on public.attendance;
drop policy if exists attendance_insert_substitute on public.attendance;
drop policy if exists attendance_update_substitute on public.attendance;
drop trigger if exists classes_substitute_guard_trg on public.classes;
drop function if exists public.classes_substitute_guard();

create or replace function public.can_manage_class(p_class_id uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.classes c
    join public.gym_instructors gi on gi.gym_id = c.gym_id
    where c.id = p_class_id and gi.profile_id = (select auth.uid())
  )
$$;

drop function if exists public.is_class_substitute(uuid);
drop function if exists public.is_gym_substitute(uuid);
alter table public.classes drop column if exists substitute_id;
