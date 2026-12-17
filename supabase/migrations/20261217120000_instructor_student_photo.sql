-- App do professor: foto do aluno colocada à mão, para o professor lembrar o rosto de quem ainda não mandou a dele.
--
-- - Usa a mesma foto do sistema da academia (`students.photo_path`, bucket `student-photos`, {gym_id}/{student_id}/{id}.jpg):
--   agora o professor da academia (`is_gym_member`) também vê, envia, troca e apaga.
-- - Como na academia, o rosto achado no aparelho vira a referência `student_photo` do reconhecimento facial (só com
--   consentimento de imagem, regra de `set_student_photo`).
-- - Nas listas do app do professor a foto do cadastro do aluno tem preferência: quando ele manda a dele, ela substitui
--   a colocada à mão (isso é feito no app, que mostra a do cadastro quando existe).
-- Rollback: supabase/rollback/20261217120000_instructor_student_photo.down.sql

create policy student_photos_obj_select_instructor on storage.objects for select to authenticated
  using (bucket_id = 'student-photos' and public.is_gym_member(public.storage_path_gym(name)));
create policy student_photos_obj_insert_instructor on storage.objects for insert to authenticated
  with check (bucket_id = 'student-photos' and public.is_gym_member(public.storage_path_gym(name)));
create policy student_photos_obj_delete_instructor on storage.objects for delete to authenticated
  using (bucket_id = 'student-photos' and public.is_gym_member(public.storage_path_gym(name)));

-- Igual à anterior, mas o professor da academia também pode.
create or replace function public.set_student_photo(p_student_id uuid, p_path text, p_embedding jsonb default null)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_student public.students;
begin
  select * into v_student from public.students where id = p_student_id for update;
  if v_student.id is null or not (public.is_academy_admin(v_student.gym_id) or public.is_gym_member(v_student.gym_id)) then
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

revoke execute on function public.set_student_photo(uuid, text, jsonb) from public, anon;
grant execute on function public.set_student_photo(uuid, text, jsonb) to authenticated;
