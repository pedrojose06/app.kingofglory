-- Desfaz 20261217120000_instructor_student_photo (só o administrador da academia mexe na foto do aluno).

drop policy if exists student_photos_obj_select_instructor on storage.objects;
drop policy if exists student_photos_obj_insert_instructor on storage.objects;
drop policy if exists student_photos_obj_delete_instructor on storage.objects;

create or replace function public.set_student_photo(p_student_id uuid, p_path text, p_embedding jsonb default null)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_student public.students;
begin
  select * into v_student from public.students where id = p_student_id for update;
  if v_student.id is null or not public.is_academy_admin(v_student.gym_id) then
    raise exception 'Aluno não encontrado.';
  end if;
  if p_path is not null then
    if p_path not like v_student.gym_id::text || '/' || v_student.id::text || '/%'
       or not exists (select 1 from storage.objects o where o.bucket_id = 'student-photos' and o.name = p_path) then
      raise exception 'Foto não encontrada.';
    end if;
  end if;
  if p_embedding is not null and (jsonb_typeof(p_embedding) <> 'array' or jsonb_array_length(p_embedding) <> 128) then
    raise exception 'Vetor do rosto inválido';
  end if;

  update public.students set photo_path = p_path where id = p_student_id;

  delete from public.face_embeddings where student_id = p_student_id and source = 'student_photo';
  if p_path is not null and p_embedding is not null and public.has_image_consent(p_student_id) then
    insert into public.face_embeddings (student_id, embedding, source, created_by)
    values (p_student_id, (p_embedding::text)::extensions.vector, 'student_photo', (select auth.uid()));
  end if;

  return case when v_student.photo_path is distinct from p_path then v_student.photo_path end;
end $$;
