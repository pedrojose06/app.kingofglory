-- Desfaz 20261211013922_substitute_class_photos (o substituto volta a não ter fotos na aula).

drop policy if exists class_photos_obj_select_substitute on storage.objects;
drop policy if exists class_photos_obj_insert_substitute on storage.objects;
drop policy if exists class_photos_obj_update_substitute on storage.objects;
drop policy if exists class_photos_obj_delete_substitute on storage.objects;
drop policy if exists face_embeddings_select_substitute on public.face_embeddings;
drop policy if exists face_embeddings_insert_substitute on public.face_embeddings;
drop policy if exists face_embeddings_delete_substitute on public.face_embeddings;
drop policy if exists face_detections_select_substitute on public.face_detections;
drop policy if exists face_detections_insert_substitute on public.face_detections;
drop policy if exists face_detections_update_substitute on public.face_detections;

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
    and public.is_gym_member(p_gym_id)
    and not exists (select 1 from public.face_embeddings e where e.student_id = s.id and e.source = 'signup_photo')
$$;

create or replace function public.can_view_signup_face(p_owner uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.student_signup_requests r
    where r.profile_id = p_owner and (public.is_gym_member(r.gym_id) or public.is_academy_admin(r.gym_id))
  )
$$;

drop function if exists public.is_substitute_photo_path(text);
drop function if exists public.is_substitute_photo(uuid);
drop function if exists public.is_substitute_student(uuid);
