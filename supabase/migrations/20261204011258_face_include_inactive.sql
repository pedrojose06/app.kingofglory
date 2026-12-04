-- Reconhecimento facial de alunos inativos, quando o professor pede ("Aluno inativo?" na aula ou na avulsa).
-- face_references e face_signup_photos ganham p_include_inactive (padrão false: quem chama sem ele continua só com
-- os ativos, como o sistema da academia). As demais regras não mudam: consentimento, face_opt_out_at, academia.
-- As versões antigas (só p_gym_id) saem para a chamada com um argumento não ficar ambígua.
-- Rollback: supabase/rollback/20261204011258_face_include_inactive.down.sql

drop function if exists public.face_references(uuid);
create function public.face_references(p_gym_id uuid, p_include_inactive boolean default false)
returns table (id uuid, student_id uuid, embedding text, model text, created_at timestamptz)
language sql stable
set search_path = ''
as $$
  select e.id, e.student_id, e.embedding::text, e.model, e.created_at
  from public.face_embeddings e
  join public.students s on s.id = e.student_id
  where s.gym_id = p_gym_id and (s.active or p_include_inactive)
    and s.face_opt_out_at is null
    and (s.image_consent_at is not null or public.gym_has_management(s.gym_id))
  order by e.student_id, e.created_at desc
$$;

revoke execute on function public.face_references(uuid, boolean) from public, anon;
grant execute on function public.face_references(uuid, boolean) to authenticated;

drop function if exists public.face_signup_photos(uuid);
create function public.face_signup_photos(p_gym_id uuid, p_include_inactive boolean default false)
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

revoke execute on function public.face_signup_photos(uuid, boolean) from public, anon;
grant execute on function public.face_signup_photos(uuid, boolean) to authenticated;
