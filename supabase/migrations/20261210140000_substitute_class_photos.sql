-- Fotos da aula (que fazem a chamada pelo rosto) também para o professor substituto do app.
-- O substituto continua sem virar membro da academia:
--   - arquivos no bucket class-photos: só os da pasta da aula que ele recebeu ({gym_id}/{class_id}/...);
--   - rostos das fotos (face_detections): só os das fotos dessa aula;
--   - referências dos alunos (face_embeddings) e fotos do cadastro: só da academia da aula, na mesma janela em que ele
--     já vê os alunos para a chamada (is_gym_substitute: 30 dias atrás até amanhã).
-- class_photos já aceitava o substituto (can_manage_class). Consentimento e academia seguem garantidos pelos triggers.
-- Rollback: supabase/rollback/20261210140000_substitute_class_photos.down.sql

-- Caminho {gym_id}/{class_id}/{photo}.jpg de uma aula em que o usuário é o substituto.
create or replace function public.is_substitute_photo_path(p_name text) returns boolean
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_gym uuid;
  v_class uuid;
begin
  begin
    v_gym := split_part(p_name, '/', 1)::uuid;
    v_class := split_part(p_name, '/', 2)::uuid;
  exception when others then
    return false;
  end;
  return exists (
    select 1 from public.classes c
    where c.id = v_class and c.gym_id = v_gym and c.substitute_id = (select auth.uid())
  );
end $$;

-- Foto de uma aula em que o usuário é o substituto.
create or replace function public.is_substitute_photo(p_photo_id uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.class_photos p
    join public.classes c on c.id = p.class_id
    where p.id = p_photo_id and c.substitute_id = (select auth.uid())
  )
$$;

-- Aluno de uma academia em que o usuário substitui aula agora (mesma janela da chamada).
create or replace function public.is_substitute_student(p_student_id uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.students s
    where s.id = p_student_id and public.is_gym_substitute(s.gym_id)
  )
$$;

revoke execute on function public.is_substitute_photo_path(text), public.is_substitute_photo(uuid),
  public.is_substitute_student(uuid) from public, anon;
grant execute on function public.is_substitute_photo_path(text), public.is_substitute_photo(uuid),
  public.is_substitute_student(uuid) to authenticated;

-- ── storage: arquivos das fotos da aula ────────────────────────────────────
create policy class_photos_obj_select_substitute on storage.objects for select to authenticated
  using (bucket_id = 'class-photos' and public.is_substitute_photo_path(name));
create policy class_photos_obj_insert_substitute on storage.objects for insert to authenticated
  with check (bucket_id = 'class-photos' and public.is_substitute_photo_path(name));
create policy class_photos_obj_update_substitute on storage.objects for update to authenticated
  using (bucket_id = 'class-photos' and public.is_substitute_photo_path(name))
  with check (bucket_id = 'class-photos' and public.is_substitute_photo_path(name));
create policy class_photos_obj_delete_substitute on storage.objects for delete to authenticated
  using (bucket_id = 'class-photos' and public.is_substitute_photo_path(name));

-- ── reconhecimento facial ──────────────────────────────────────────────────
create policy face_embeddings_select_substitute on public.face_embeddings for select to authenticated
  using (public.is_substitute_student(student_id));
create policy face_embeddings_insert_substitute on public.face_embeddings for insert to authenticated
  with check (public.is_substitute_student(student_id) and created_by = (select auth.uid()));
create policy face_embeddings_delete_substitute on public.face_embeddings for delete to authenticated
  using (public.is_substitute_student(student_id));

create policy face_detections_select_substitute on public.face_detections for select to authenticated
  using (public.is_substitute_photo(photo_id));
create policy face_detections_insert_substitute on public.face_detections for insert to authenticated
  with check (
    public.is_substitute_photo(photo_id)
    and (student_id is null or public.is_substitute_student(student_id))
    and (suggested_student_id is null or public.is_substitute_student(suggested_student_id))
  );
create policy face_detections_update_substitute on public.face_detections for update to authenticated
  using (public.is_substitute_photo(photo_id))
  with check (
    public.is_substitute_photo(photo_id)
    and (student_id is null or public.is_substitute_student(student_id))
    and (suggested_student_id is null or public.is_substitute_student(suggested_student_id))
  );

-- Foto do cadastro como primeira referência: o substituto também a usa.
create or replace function public.face_signup_photos(p_gym_id uuid, p_include_inactive boolean default false)
returns table (student_id uuid, photo_path text)
language sql stable security definer
set search_path = ''
as $$
  select s.id, r.photo_path
  from public.students s
  join public.student_signup_requests r on r.profile_id = s.profile_id and r.status = 'approved' and r.photo_path is not null
  where s.gym_id = p_gym_id
    and (s.active or p_include_inactive)
    and s.image_consent_at is not null
    and (public.is_gym_member(p_gym_id) or public.is_gym_substitute(p_gym_id))
    and not exists (select 1 from public.face_embeddings e where e.student_id = s.id and e.source = 'signup_photo')
$$;

create or replace function public.can_view_signup_face(p_owner uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.student_signup_requests r
    where r.profile_id = p_owner
      and (public.is_gym_member(r.gym_id) or public.is_academy_admin(r.gym_id) or public.is_gym_substitute(r.gym_id))
  )
$$;
