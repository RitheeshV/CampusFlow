-- Run after schema.sql and policies.sql. Both buckets remain private.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  (
    'campusflow-submissions',
    'campusflow-submissions',
    false,
    10485760,
    array[
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/plain',
      'image/png',
      'image/jpeg'
    ]::text[]
  ),
  (
    'campusflow-study-materials',
    'campusflow-study-materials',
    false,
    10485760,
    array[
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/plain',
      'image/png',
      'image/jpeg'
    ]::text[]
  )
on conflict (id) do update
set name = excluded.name,
    public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

alter table storage.objects enable row level security;
grant select, insert, delete on table storage.objects to authenticated;

create or replace function public.can_read_campusflow_material(object_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.study_notes n
    join public.profiles p on p.id = (select auth.uid())
    where n.storage_path = object_path
      and n.is_shared
      and n.department_id = p.department_id
      and p.is_active
      and p.role = 'student'
  );
$$;

create or replace function public.can_delete_campusflow_object(object_bucket text, object_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and p.is_active
      and p.role = 'student'
      and split_part(object_path, '/', 1) = p.id::text
      and (
        (
          object_bucket = 'campusflow-submissions'
          and not exists (
            select 1
            from public.assignment_submissions s
            where s.storage_path = object_path
          )
        )
        or (
          object_bucket = 'campusflow-study-materials'
          and not exists (
            select 1
            from public.study_notes n
            where n.storage_path = object_path
          )
        )
      )
  );
$$;

revoke all on function public.can_read_campusflow_material(text) from public;
revoke all on function public.can_delete_campusflow_object(text, text) from public;
grant execute on function public.can_read_campusflow_material(text) to anon, authenticated;
grant execute on function public.can_delete_campusflow_object(text, text) to anon, authenticated;
grant execute on function public.is_active_user(), public.is_admin() to anon;

drop policy if exists "Require active account for CampusFlow private storage" on storage.objects;
drop policy if exists "Read authorized CampusFlow submissions" on storage.objects;
drop policy if exists "Upload own CampusFlow submissions" on storage.objects;
drop policy if exists "Remove unlinked CampusFlow submission uploads" on storage.objects;
drop policy if exists "Read authorized CampusFlow study materials" on storage.objects;
drop policy if exists "Upload own CampusFlow study materials" on storage.objects;
drop policy if exists "Remove unlinked CampusFlow study uploads" on storage.objects;
drop policy if exists "CampusFlow private read boundary" on storage.objects;
drop policy if exists "CampusFlow private upload boundary" on storage.objects;
drop policy if exists "CampusFlow private update boundary" on storage.objects;
drop policy if exists "CampusFlow private delete boundary" on storage.objects;
drop policy if exists "CampusFlow read submissions" on storage.objects;
drop policy if exists "CampusFlow upload submissions" on storage.objects;
drop policy if exists "CampusFlow delete submissions" on storage.objects;
drop policy if exists "CampusFlow read study materials" on storage.objects;
drop policy if exists "CampusFlow upload study materials" on storage.objects;
drop policy if exists "CampusFlow delete study materials" on storage.objects;

create policy "CampusFlow private read boundary"
  on storage.objects
  as restrictive
  for select
  to public
  using (
    bucket_id not in ('campusflow-submissions', 'campusflow-study-materials')
    or (
      bucket_id = 'campusflow-submissions'
      and (
        (select public.is_admin())
        or (
          (select public.is_active_user())
          and split_part(name, '/', 1) = (select auth.uid())::text
        )
      )
    )
    or (
      bucket_id = 'campusflow-study-materials'
      and (
        (select public.is_admin())
        or (
          (select public.is_active_user())
          and split_part(name, '/', 1) = (select auth.uid())::text
        )
        or (select public.can_read_campusflow_material(name))
      )
    )
  );

create policy "CampusFlow private upload boundary"
  on storage.objects
  as restrictive
  for insert
  to public
  with check (
    bucket_id not in ('campusflow-submissions', 'campusflow-study-materials')
    or (
      (select public.is_active_user())
      and split_part(name, '/', 1) = (select auth.uid())::text
      and storage.extension(name) in ('pdf', 'docx', 'pptx', 'xlsx', 'txt', 'png', 'jpg', 'jpeg')
      and coalesce((metadata ->> 'size')::bigint, 0) between 1 and 10485760
      and metadata ->> 'mimetype' in (
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'text/plain',
        'image/png',
        'image/jpeg'
      )
    )
  );

create policy "CampusFlow private update boundary"
  on storage.objects
  as restrictive
  for update
  to public
  using (bucket_id not in ('campusflow-submissions', 'campusflow-study-materials'))
  with check (bucket_id not in ('campusflow-submissions', 'campusflow-study-materials'));

create policy "CampusFlow private delete boundary"
  on storage.objects
  as restrictive
  for delete
  to public
  using (
    bucket_id not in ('campusflow-submissions', 'campusflow-study-materials')
    or (select public.is_admin())
    or (select public.can_delete_campusflow_object(bucket_id, name))
  );

create policy "CampusFlow read submissions"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'campusflow-submissions'
    and (
      (select public.is_admin())
      or (
        (select public.is_active_user())
        and split_part(name, '/', 1) = (select auth.uid())::text
      )
    )
  );

create policy "CampusFlow upload submissions"
  on storage.objects
  for insert
  to authenticated
  with check (bucket_id = 'campusflow-submissions');

create policy "CampusFlow delete submissions"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'campusflow-submissions'
    and (
      (select public.is_admin())
      or (select public.can_delete_campusflow_object(bucket_id, name))
    )
  );

create policy "CampusFlow read study materials"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'campusflow-study-materials'
    and (
      (select public.is_admin())
      or (
        (select public.is_active_user())
        and split_part(name, '/', 1) = (select auth.uid())::text
      )
      or (select public.can_read_campusflow_material(name))
    )
  );

create policy "CampusFlow upload study materials"
  on storage.objects
  for insert
  to authenticated
  with check (bucket_id = 'campusflow-study-materials');

create policy "CampusFlow delete study materials"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'campusflow-study-materials'
    and (
      (select public.is_admin())
      or (select public.can_delete_campusflow_object(bucket_id, name))
    )
  );
