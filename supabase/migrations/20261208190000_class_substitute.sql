-- Professor substituto: o professor da academia passa uma aula para outro professor da equipe.
-- O substituto vê a aula em "Hoje" e "Próximas aulas", escreve o plano e faz a chamada; o professor da academia
-- continua podendo fazer tudo. O substituto não vira membro da academia: só enxerga a aula que recebeu e,
-- perto da data dela, os alunos da academia (para a chamada).

alter table public.classes
  add column substitute_id uuid references public.profiles (id) on delete set null;
create index classes_substitute_idx on public.classes (substitute_id, date) where substitute_id is not null;

-- O usuário é o substituto desta aula.
create or replace function public.is_class_substitute(p_class_id uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.classes c
    where c.id = p_class_id and c.substitute_id = (select auth.uid())
  )
$$;

-- O usuário substitui alguma aula da academia de 30 dias atrás até amanhã (janela em que faz a chamada).
create or replace function public.is_gym_substitute(p_gym_id uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.classes c
    where c.gym_id = p_gym_id
      and c.substitute_id = (select auth.uid())
      and c.status <> 'cancelled'
      and c.date between public.today_sp() - 30 and public.today_sp() + 1
  )
$$;

-- Plano da aula (e o compartilhamento do plano): professores da academia e o substituto.
create or replace function public.can_manage_class(p_class_id uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.classes c
    where c.id = p_class_id
      and (
        c.substitute_id = (select auth.uid())
        or exists (
          select 1 from public.gym_instructors gi
          where gi.gym_id = c.gym_id and gi.profile_id = (select auth.uid())
        )
      )
  )
$$;

-- O substituto só muda a situação da aula (chamada concluída, não houve). Quem escolhe o substituto é professor
-- da academia, e o escolhido precisa ser professor.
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

create trigger classes_substitute_guard_trg
  before update on public.classes
  for each row execute function public.classes_substitute_guard();

-- ── RLS (somam às policies existentes) ─────────────────────────────────────
create policy classes_select_substitute on public.classes for select to authenticated
  using (substitute_id = (select auth.uid()));
create policy classes_update_substitute on public.classes for update to authenticated
  using (substitute_id = (select auth.uid())) with check (substitute_id = (select auth.uid()));

create policy students_select_substitute on public.students for select to authenticated
  using (public.is_gym_substitute(gym_id));

create policy attendance_select_substitute on public.attendance for select to authenticated
  using (class_id is not null and public.is_class_substitute(class_id));
create policy attendance_insert_substitute on public.attendance for insert to authenticated
  with check (class_id is not null and public.is_class_substitute(class_id) and marked_by = (select auth.uid()));
create policy attendance_update_substitute on public.attendance for update to authenticated
  using (class_id is not null and public.is_class_substitute(class_id))
  with check (class_id is not null and public.is_class_substitute(class_id));

-- ── RPCs ───────────────────────────────────────────────────────────────────

-- Professores da equipe (para escolher o substituto e mostrar nomes).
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

-- Academias das aulas em que o usuário é substituto (só o nome, para as listas).
create or replace function public.substitute_gyms()
returns table (id uuid, name text)
language sql stable security definer
set search_path = ''
as $$
  select distinct g.id, g.name
  from public.classes c
  join public.gyms g on g.id = c.gym_id
  where c.substitute_id = (select auth.uid())
$$;

revoke execute on function public.is_class_substitute(uuid), public.is_gym_substitute(uuid),
  public.list_instructors(), public.substitute_gyms() from public, anon;
grant execute on function public.is_class_substitute(uuid), public.is_gym_substitute(uuid),
  public.list_instructors(), public.substitute_gyms() to authenticated;
