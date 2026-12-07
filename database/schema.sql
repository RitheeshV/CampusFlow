-- CampusFlow schema and migrations. Run before policies.sql and storage-policies.sql.

create table if not exists public.departments (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  code text check (code is null or char_length(btrim(code)) between 1 and 20),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

update public.departments
set code = null
where code is not null
  and nullif(btrim(code), '') is null;

create unique index if not exists departments_name_normalized_uidx
  on public.departments (lower(btrim(name)));
create unique index if not exists departments_code_normalized_uidx
  on public.departments (lower(btrim(code)))
  where code is not null
    and nullif(btrim(code), '') is not null;

create table if not exists public.subjects (
  id uuid primary key default gen_random_uuid(),
  department_id uuid references public.departments (id) on delete set null,
  code text check (code is null or char_length(btrim(code)) between 1 and 30),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

update public.subjects
set code = null
where code is not null
  and nullif(btrim(code), '') is null;

alter table public.departments
  drop constraint if exists departments_code_check;
alter table public.departments
  add constraint departments_code_check
  check (code is null or char_length(btrim(code)) between 1 and 20);
alter table public.subjects
  drop constraint if exists subjects_code_check;
alter table public.subjects
  add constraint subjects_code_check
  check (code is null or char_length(btrim(code)) between 1 and 30);

drop index if exists public.subjects_name_normalized_uidx;
create unique index if not exists subjects_department_name_normalized_uidx
  on public.subjects (
    coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid),
    lower(btrim(name))
  );
create index if not exists subjects_department_name_idx
  on public.subjects (department_id, name);
create index if not exists subjects_code_normalized_idx
  on public.subjects (lower(btrim(code)))
  where code is not null;

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null check (char_length(btrim(full_name)) between 1 and 120),
  student_id text not null unique check (char_length(btrim(student_id)) between 1 and 40),
  department text not null check (char_length(btrim(department)) between 1 and 120),
  department_id uuid not null references public.departments (id) on delete restrict,
  current_semester text,
  role text not null default 'student' check (role in ('student', 'admin')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles
  add column if not exists current_semester text,
  add column if not exists role text not null default 'student',
  add column if not exists is_active boolean not null default true,
  add column if not exists department_id uuid references public.departments (id) on delete restrict,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

update public.profiles
set role = 'student'
where role is null;
alter table public.profiles
  alter column role set default 'student',
  alter column role set not null;

alter table public.profiles
  drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check check (role in ('student', 'admin'));
alter table public.profiles
  drop constraint if exists profiles_current_semester_length_check;
alter table public.profiles
  add constraint profiles_current_semester_length_check
  check (current_semester is null or char_length(current_semester) <= 80);

insert into public.departments (name)
select min(btrim(department))
from public.profiles
where nullif(btrim(department), '') is not null
group by lower(btrim(department))
on conflict ((lower(btrim(name)))) do nothing;

update public.profiles p
set department_id = d.id
from public.departments d
where p.department_id is null
  and lower(btrim(p.department)) = lower(btrim(d.name));

alter table public.profiles
  alter column department_id set not null;

create or replace function public.link_profile_department()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  matched_id uuid;
  matched_name text;
begin
  select d.id, d.name
  into matched_id, matched_name
  from public.departments d
  where lower(btrim(d.name)) = lower(btrim(new.department))
    and d.is_active;
  if matched_id is null then
    raise exception using
      errcode = '23503',
      message = 'department_not_authorized',
      detail = 'Choose a department that is present and active in public.departments.';
  end if;
  new.department_id := matched_id;
  new.department := matched_name;
  return new;
end;
$$;

drop trigger if exists link_profile_department on public.profiles;
create trigger link_profile_department
  before insert or update of department, department_id on public.profiles
  for each row execute function public.link_profile_department();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, student_id, department, current_semester, role)
  values (
    new.id,
    nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'student_id'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'department'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'current_semester'), ''),
    'student'
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- This helper is used by RLS policies; callers cannot choose the role to check.
create or replace function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and is_active
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and role = 'admin'
      and is_active
  );
$$;

create or replace function public.current_department()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select d.name
  from public.profiles p
  join public.departments d on d.id = p.department_id
  where p.id = (select auth.uid())
    and p.is_active
    and d.is_active;
$$;

create or replace function public.current_department_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.department_id
  from public.profiles p
  join public.departments d on d.id = p.department_id
  where p.id = (select auth.uid())
    and p.is_active
    and d.is_active;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.link_profile_department() from public, anon, authenticated;
revoke all on function public.is_active_user() from public;
revoke all on function public.is_admin() from public;
revoke all on function public.current_department() from public;
revoke all on function public.current_department_id() from public;
grant execute on function public.is_active_user() to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.current_department() to authenticated;
grant execute on function public.current_department_id() to authenticated;

create table if not exists public.course_attendance (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  subject_id uuid references public.subjects (id) on delete restrict,
  course_code text not null check (char_length(btrim(course_code)) between 1 and 30),
  subject_name text not null check (char_length(btrim(subject_name)) between 1 and 120),
  attended_classes integer not null default 0 check (attended_classes >= 0),
  total_classes integer not null default 0 check (total_classes >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, course_code),
  check (attended_classes <= total_classes)
);

alter table public.course_attendance
  add column if not exists subject_id uuid references public.subjects (id) on delete restrict,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

create table if not exists public.student_assignments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  subject_id uuid references public.subjects (id) on delete restrict,
  title text not null check (char_length(btrim(title)) between 1 and 180),
  description text not null default '',
  subject_name text not null check (char_length(btrim(subject_name)) between 1 and 120),
  faculty_name text not null default '',
  due_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'submitted', 'graded')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id)
);

alter table public.student_assignments
  add column if not exists description text not null default '',
  add column if not exists faculty_name text not null default '',
  add column if not exists subject_id uuid references public.subjects (id) on delete restrict,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

alter table public.student_assignments
  drop constraint if exists student_assignments_description_length_check;
alter table public.student_assignments
  add constraint student_assignments_description_length_check
  check (char_length(description) <= 4000);
alter table public.student_assignments
  drop constraint if exists student_assignments_faculty_name_length_check;
alter table public.student_assignments
  add constraint student_assignments_faculty_name_length_check
  check (char_length(faculty_name) <= 120);

alter table public.student_assignments
  drop constraint if exists student_assignments_status_check;
alter table public.student_assignments
  add constraint student_assignments_status_check
  check (status in ('pending', 'submitted', 'graded', 'reviewed'));

create table if not exists public.assignment_submissions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.student_assignments (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  storage_path text not null unique,
  file_name text not null check (char_length(btrim(file_name)) between 1 and 255),
  content_type text not null check (content_type in (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain',
    'image/png',
    'image/jpeg'
  )),
  file_size integer not null check (file_size between 1 and 10485760),
  status text not null default 'submitted' check (status in ('submitted', 'reviewed')),
  review_feedback text check (review_feedback is null or char_length(review_feedback) <= 4000),
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  check (
    (content_type = 'application/pdf' and lower(file_name) like '%.pdf')
    or (content_type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' and lower(file_name) like '%.docx')
    or (content_type = 'application/vnd.openxmlformats-officedocument.presentationml.presentation' and lower(file_name) like '%.pptx')
    or (content_type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' and lower(file_name) like '%.xlsx')
    or (content_type = 'text/plain' and lower(file_name) like '%.txt')
    or (content_type = 'image/png' and lower(file_name) like '%.png')
    or (content_type = 'image/jpeg' and (lower(file_name) like '%.jpg' or lower(file_name) like '%.jpeg'))
  ),
  check (left(storage_path, char_length(user_id::text) + 1) = user_id::text || '/')
);

alter table public.assignment_submissions
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

create table if not exists public.study_notes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  subject_id uuid references public.subjects (id) on delete restrict,
  title text not null check (char_length(btrim(title)) between 1 and 180),
  subject_name text not null check (char_length(btrim(subject_name)) between 1 and 120),
  category text not null check (char_length(btrim(category)) between 1 and 60),
  note_text text not null default '' check (char_length(note_text) <= 12000),
  storage_path text unique,
  file_name text,
  content_type text,
  file_size integer,
  is_shared boolean not null default false,
  department text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (is_shared = (department is not null)),
  check (
    (storage_path is null and file_name is null and content_type is null and file_size is null)
    or (
      storage_path is not null
      and file_name is not null
      and char_length(btrim(file_name)) between 1 and 255
      and content_type is not null
      and content_type in (
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'text/plain',
        'image/png',
        'image/jpeg'
      )
      and (
        (content_type = 'application/pdf' and lower(file_name) like '%.pdf')
        or (content_type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' and lower(file_name) like '%.docx')
        or (content_type = 'application/vnd.openxmlformats-officedocument.presentationml.presentation' and lower(file_name) like '%.pptx')
        or (content_type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' and lower(file_name) like '%.xlsx')
        or (content_type = 'text/plain' and lower(file_name) like '%.txt')
        or (content_type = 'image/png' and lower(file_name) like '%.png')
        or (content_type = 'image/jpeg' and (lower(file_name) like '%.jpg' or lower(file_name) like '%.jpeg'))
      )
      and file_size is not null
      and file_size between 1 and 10485760
      and left(storage_path, char_length(owner_id::text) + 1) = owner_id::text || '/'
    )
  ),
  check (char_length(btrim(note_text)) > 0 or storage_path is not null)
);

alter table public.study_notes
  add column if not exists subject_id uuid references public.subjects (id) on delete restrict,
  add column if not exists department_id uuid references public.departments (id) on delete restrict,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

create table if not exists public.student_examinations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  subject_id uuid references public.subjects (id) on delete restrict,
  title text not null check (char_length(btrim(title)) between 1 and 180),
  subject_name text not null check (char_length(btrim(subject_name)) between 1 and 120),
  starts_at timestamptz not null,
  classroom text not null check (char_length(btrim(classroom)) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.student_examinations
  add column if not exists subject_id uuid references public.subjects (id) on delete restrict,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

create table if not exists public.class_schedule (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  subject_id uuid references public.subjects (id) on delete restrict,
  weekday smallint not null check (weekday between 0 and 6),
  subject_name text not null check (char_length(btrim(subject_name)) between 1 and 120),
  faculty_name text not null check (char_length(btrim(faculty_name)) between 1 and 120),
  classroom text not null check (char_length(btrim(classroom)) between 1 and 80),
  start_time time not null,
  end_time time not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, weekday, start_time),
  check (end_time > start_time)
);

alter table public.class_schedule
  add column if not exists subject_id uuid references public.subjects (id) on delete restrict,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 180),
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  department text,
  department_id uuid references public.departments (id) on delete restrict,
  is_important boolean not null default false,
  published_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.announcements
  add column if not exists department_id uuid references public.departments (id) on delete restrict,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

create table if not exists public.campus_events (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 180),
  description text not null check (char_length(btrim(description)) between 1 and 4000),
  starts_at timestamptz not null,
  venue text not null check (char_length(btrim(venue)) between 1 and 160),
  category text not null check (char_length(btrim(category)) between 1 and 60),
  registration_open boolean not null default true,
  registration_deadline timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (registration_deadline is null or registration_deadline <= starts_at)
);

alter table public.campus_events
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

create table if not exists public.event_registrations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.campus_events (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'registered' check (status in ('registered', 'cancelled', 'attended')),
  registered_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, user_id)
);

alter table public.event_registrations
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  notification_type text not null check (notification_type in (
    'assignment',
    'deadline',
    'announcement',
    'event_reminder',
    'examination'
  )),
  title text not null check (char_length(btrim(title)) between 1 and 180),
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  related_id uuid not null,
  scheduled_for timestamptz not null default now(),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, notification_type, related_id)
);

alter table public.notifications
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

create table if not exists public.productivity_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  task_date date not null default current_date,
  title text not null check (char_length(btrim(title)) between 1 and 180),
  completed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.productivity_tasks
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles (id) on delete set null,
  entity_table text not null check (entity_table in (
    'departments',
    'subjects',
    'profiles',
    'course_attendance',
    'student_assignments',
    'assignment_submissions',
    'student_examinations',
    'class_schedule',
    'announcements',
    'campus_events',
    'event_registrations'
  )),
  entity_id uuid,
  operation text not null check (operation in ('INSERT', 'UPDATE', 'DELETE')),
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.admin_audit_log
  add column if not exists created_at timestamptz not null default now();
alter table public.admin_audit_log
  drop constraint if exists admin_audit_log_entity_table_check;
alter table public.admin_audit_log
  add constraint admin_audit_log_entity_table_check
  check (entity_table in (
    'departments',
    'subjects',
    'profiles',
    'course_attendance',
    'student_assignments',
    'assignment_submissions',
    'student_examinations',
    'class_schedule',
    'announcements',
    'campus_events',
    'event_registrations'
  ));

with legacy_subjects as (
  select subject_name, course_code as code, user_id from public.course_attendance
  union all
  select subject_name, null::text, user_id from public.student_assignments
  union all
  select subject_name, null::text, user_id from public.student_examinations
  union all
  select subject_name, null::text, user_id from public.class_schedule
  union all
  select subject_name, null::text, owner_id from public.study_notes
)
insert into public.subjects as existing (name, code, department_id)
select
  btrim(s.subject_name),
  nullif(btrim(s.code), ''),
  p.department_id
from legacy_subjects s
left join public.profiles p on p.id = s.user_id
where nullif(btrim(s.subject_name), '') is not null
on conflict (
  (coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid)),
  (lower(btrim(name)))
) do update
set code = coalesce(existing.code, excluded.code);

update public.course_attendance r
set subject_id = s.id,
    subject_name = s.name
from public.subjects s
   , public.profiles p
where r.subject_id is null
  and p.id = r.user_id
  and s.department_id = p.department_id
  and lower(btrim(r.subject_name)) = lower(btrim(s.name));

update public.student_assignments r
set subject_id = s.id,
    subject_name = s.name
from public.subjects s
   , public.profiles p
where r.subject_id is null
  and p.id = r.user_id
  and s.department_id = p.department_id
  and lower(btrim(r.subject_name)) = lower(btrim(s.name));

update public.student_examinations r
set subject_id = s.id,
    subject_name = s.name
from public.subjects s
   , public.profiles p
where r.subject_id is null
  and p.id = r.user_id
  and s.department_id = p.department_id
  and lower(btrim(r.subject_name)) = lower(btrim(s.name));

update public.class_schedule r
set subject_id = s.id,
    subject_name = s.name
from public.subjects s
   , public.profiles p
where r.subject_id is null
  and p.id = r.user_id
  and s.department_id = p.department_id
  and lower(btrim(r.subject_name)) = lower(btrim(s.name));

update public.study_notes r
set subject_id = s.id,
    subject_name = s.name
from public.subjects s
   , public.profiles p
where r.subject_id is null
  and p.id = r.owner_id
  and s.department_id = p.department_id
  and lower(btrim(r.subject_name)) = lower(btrim(s.name));

update public.study_notes n
set department_id = p.department_id,
    department = d.name
from public.profiles p
join public.departments d on d.id = p.department_id
where n.owner_id = p.id
  and n.is_shared;

update public.study_notes
set department_id = null,
    department = null
where not is_shared;

update public.announcements a
set department_id = d.id,
    department = d.name
from public.departments d
where a.department is not null
  and lower(btrim(a.department)) = lower(btrim(d.name));

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'student_assignments_id_user_id_key'
      and conrelid = 'public.student_assignments'::regclass
  ) then
    alter table public.student_assignments
      add constraint student_assignments_id_user_id_key unique (id, user_id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'assignment_submissions_assignment_user_fkey'
      and conrelid = 'public.assignment_submissions'::regclass
  ) then
    alter table public.assignment_submissions
      add constraint assignment_submissions_assignment_user_fkey
      foreign key (assignment_id, user_id)
      references public.student_assignments (id, user_id)
      on delete cascade
      not valid;
  end if;
end;
$$;

alter table public.assignment_submissions
  validate constraint assignment_submissions_assignment_user_fkey;

alter table public.course_attendance
  alter column subject_id set not null;
alter table public.student_assignments
  alter column subject_id set not null;
alter table public.student_examinations
  alter column subject_id set not null;
alter table public.class_schedule
  alter column subject_id set not null;

update public.assignment_submissions
set created_at = submitted_at
where created_at > submitted_at;
update public.event_registrations
set created_at = registered_at
where created_at > registered_at;
update public.admin_audit_log
set created_at = occurred_at
where created_at > occurred_at;

create or replace function public.link_subject_reference()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_profile_id uuid;
  owner_department_id uuid;
  catalog_id uuid;
  catalog_name text;
  catalog_code text;
begin
  if tg_table_name = 'study_notes' then
    owner_profile_id := new.owner_id;
  else
    owner_profile_id := new.user_id;
  end if;

  if tg_table_name = 'course_attendance' then
    catalog_code := nullif(btrim(new.course_code), '');
  end if;

  select p.department_id
  into owner_department_id
  from public.profiles p
  where p.id = owner_profile_id;

  select s.id, s.name
  into catalog_id, catalog_name
  from public.subjects s
  where lower(btrim(s.name)) = lower(btrim(new.subject_name))
    and (s.department_id = owner_department_id or s.department_id is null)
  order by case when s.department_id = owner_department_id then 0 else 1 end
  limit 1;

  if catalog_id is null and tg_table_name = 'study_notes' then
    new.subject_id := null;
    return new;
  end if;

  if catalog_id is null then
    insert into public.subjects (name, code, department_id)
    values (btrim(new.subject_name), catalog_code, owner_department_id)
    on conflict (
      (coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid)),
      (lower(btrim(name)))
    ) do update
      set updated_at = now()
    returning id, name into catalog_id, catalog_name;
  elsif catalog_code is not null or owner_department_id is not null then
    update public.subjects s
    set code = coalesce(s.code, catalog_code),
        department_id = coalesce(s.department_id, owner_department_id)
    where s.id = catalog_id
    returning s.id, s.name into catalog_id, catalog_name;
  end if;

  new.subject_id := catalog_id;
  new.subject_name := catalog_name;
  return new;
end;
$$;

drop trigger if exists link_attendance_subject on public.course_attendance;
create trigger link_attendance_subject
  before insert or update of user_id, course_code, subject_name, subject_id
  on public.course_attendance
  for each row execute function public.link_subject_reference();

drop trigger if exists link_assignment_subject on public.student_assignments;
create trigger link_assignment_subject
  before insert or update of user_id, subject_name, subject_id
  on public.student_assignments
  for each row execute function public.link_subject_reference();

drop trigger if exists link_exam_subject on public.student_examinations;
create trigger link_exam_subject
  before insert or update of user_id, subject_name, subject_id
  on public.student_examinations
  for each row execute function public.link_subject_reference();

drop trigger if exists link_schedule_subject on public.class_schedule;
create trigger link_schedule_subject
  before insert or update of user_id, subject_name, subject_id
  on public.class_schedule
  for each row execute function public.link_subject_reference();

drop trigger if exists link_note_subject on public.study_notes;
create trigger link_note_subject
  before insert or update of owner_id, subject_name, subject_id
  on public.study_notes
  for each row execute function public.link_subject_reference();

create or replace function public.link_note_department()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_department_id uuid;
  owner_department_name text;
begin
  if not new.is_shared then
    new.department_id := null;
    new.department := null;
    return new;
  end if;

  select d.id, d.name
  into owner_department_id, owner_department_name
  from public.profiles p
  join public.departments d on d.id = p.department_id
  where p.id = new.owner_id
    and p.is_active
    and d.is_active;

  if owner_department_id is null then
    raise exception using
      errcode = '23503',
      message = 'active_department_required_for_sharing';
  end if;

  new.department_id := owner_department_id;
  new.department := owner_department_name;
  return new;
end;
$$;

drop trigger if exists link_note_department on public.study_notes;
create trigger link_note_department
  before insert or update of owner_id, is_shared, department, department_id
  on public.study_notes
  for each row execute function public.link_note_department();

create or replace function public.link_announcement_department()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_department_id uuid;
  selected_department_name text;
begin
  if new.department is null then
    new.department_id := null;
    return new;
  end if;

  select d.id, d.name
  into selected_department_id, selected_department_name
  from public.departments d
  where lower(btrim(d.name)) = lower(btrim(new.department))
    and d.is_active;

  if selected_department_id is null then
    raise exception using
      errcode = '23503',
      message = 'department_not_authorized';
  end if;

  new.department_id := selected_department_id;
  new.department := selected_department_name;
  return new;
end;
$$;

drop trigger if exists link_announcement_department on public.announcements;
create trigger link_announcement_department
  before insert or update of department, department_id
  on public.announcements
  for each row execute function public.link_announcement_department();

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'departments',
    'subjects',
    'profiles',
    'course_attendance',
    'student_assignments',
    'assignment_submissions',
    'study_notes',
    'student_examinations',
    'class_schedule',
    'announcements',
    'campus_events',
    'event_registrations',
    'notifications',
    'productivity_tasks'
  ]
  loop
    execute format('drop trigger if exists set_updated_at on public.%I', table_name);
    execute format(
      'create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()',
      table_name
    );
  end loop;
end;
$$;

revoke all on function public.link_subject_reference() from public, anon, authenticated;
revoke all on function public.link_note_department() from public, anon, authenticated;
revoke all on function public.link_announcement_department() from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;

create index if not exists course_attendance_user_idx
  on public.course_attendance (user_id, subject_name);
create index if not exists student_assignments_user_due_idx
  on public.student_assignments (user_id, due_at);
create index if not exists assignment_submissions_user_assignment_idx
  on public.assignment_submissions (user_id, assignment_id, submitted_at desc);
create index if not exists study_notes_owner_created_idx
  on public.study_notes (owner_id, created_at desc);
create index if not exists study_notes_department_created_idx
  on public.study_notes (department, created_at desc)
  where is_shared;
create index if not exists student_examinations_user_starts_idx
  on public.student_examinations (user_id, starts_at);
create index if not exists class_schedule_user_weekday_time_idx
  on public.class_schedule (user_id, weekday, start_time);
create index if not exists announcements_published_idx
  on public.announcements (published_at desc);
create index if not exists campus_events_starts_idx
  on public.campus_events (starts_at);
create index if not exists event_registrations_user_registered_idx
  on public.event_registrations (user_id, registered_at desc);
create index if not exists event_registrations_event_status_idx
  on public.event_registrations (event_id, status);
create index if not exists notifications_user_scheduled_idx
  on public.notifications (user_id, scheduled_for desc, created_at desc);
create index if not exists notifications_unread_user_idx
  on public.notifications (user_id, scheduled_for desc)
  where read_at is null;
create index if not exists admin_audit_log_occurred_idx
  on public.admin_audit_log (occurred_at desc);
create index if not exists productivity_tasks_user_date_idx
  on public.productivity_tasks (user_id, task_date, created_at);

create or replace function public.notify_assignment_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.notifications (
      user_id, notification_type, title, body, related_id, scheduled_for
    )
    values (
      new.user_id, 'assignment', 'New assignment', new.title, new.id, now()
    )
    on conflict (user_id, notification_type, related_id) do update
      set title = excluded.title,
          body = excluded.body,
          scheduled_for = excluded.scheduled_for,
          read_at = null;
  end if;

  if new.status = 'pending' and not exists (
    select 1
    from public.assignment_submissions s
    where s.assignment_id = new.id
      and s.user_id = new.user_id
  ) then
    insert into public.notifications (
      user_id, notification_type, title, body, related_id, scheduled_for
    )
    values (
      new.user_id,
      'deadline',
      'Upcoming assignment deadline',
      new.title,
      new.id,
      greatest(now(), new.due_at - interval '24 hours')
    )
    on conflict (user_id, notification_type, related_id) do update
      set title = excluded.title,
          body = excluded.body,
          scheduled_for = excluded.scheduled_for;
  else
    delete from public.notifications
    where user_id = new.user_id
      and notification_type = 'deadline'
      and related_id = new.id
      and read_at is null;
  end if;

  return new;
end;
$$;

create or replace function public.clear_submitted_deadline()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.notifications
  where user_id = new.user_id
    and notification_type = 'deadline'
    and related_id = new.assignment_id
    and read_at is null;
  return new;
end;
$$;

drop trigger if exists clear_submitted_deadline on public.assignment_submissions;
create trigger clear_submitted_deadline
  after insert on public.assignment_submissions
  for each row execute function public.clear_submitted_deadline();

drop trigger if exists notify_assignment_change on public.student_assignments;
create trigger notify_assignment_change
  after insert or update of title, due_at, status on public.student_assignments
  for each row execute function public.notify_assignment_change();

create or replace function public.notify_important_announcement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.notifications n
  where n.notification_type = 'announcement'
    and n.related_id = new.id
    and not exists (
      select 1
      from public.profiles p
      where p.id = n.user_id
        and p.role = 'student'
        and (new.department is null or p.department = new.department)
    );

  if new.is_important then
    insert into public.notifications (
      user_id, notification_type, title, body, related_id, scheduled_for
    )
    select
      p.id,
      'announcement',
      'Important campus announcement',
      'Open Announcements to read the latest notice.',
      new.id,
      new.published_at
    from public.profiles p
    where p.role = 'student'
      and (new.department is null or p.department = new.department)
    on conflict (user_id, notification_type, related_id) do update
      set title = excluded.title,
          body = excluded.body,
          scheduled_for = excluded.scheduled_for,
          read_at = null;
  else
    delete from public.notifications
    where notification_type = 'announcement'
      and related_id = new.id;
  end if;

  return new;
end;
$$;

drop trigger if exists notify_important_announcement on public.announcements;
create trigger notify_important_announcement
  after insert or update of title, body, department, is_important, published_at
  on public.announcements
  for each row execute function public.notify_important_announcement();

create or replace function public.notify_examination()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notifications (
    user_id, notification_type, title, body, related_id, scheduled_for
  )
  values (
    new.user_id,
    'examination',
    'Examination notice',
    new.title || ' · ' || new.subject_name,
    new.id,
    now()
  )
  on conflict (user_id, notification_type, related_id) do update
    set title = excluded.title,
        body = excluded.body,
        scheduled_for = excluded.scheduled_for;
  return new;
end;
$$;

drop trigger if exists notify_examination on public.student_examinations;
create trigger notify_examination
  after insert on public.student_examinations
  for each row execute function public.notify_examination();

create or replace function public.notify_event_registration()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  event_title text;
  event_starts_at timestamptz;
begin
  select title, starts_at
  into event_title, event_starts_at
  from public.campus_events
  where id = new.event_id;

  if new.status = 'registered' then
    insert into public.notifications (
      user_id, notification_type, title, body, related_id, scheduled_for
    )
    values (
      new.user_id,
      'event_reminder',
      'Event reminder',
      event_title,
      new.event_id,
      greatest(now(), event_starts_at - interval '24 hours')
    )
    on conflict (user_id, notification_type, related_id) do update
      set title = excluded.title,
          body = excluded.body,
          scheduled_for = excluded.scheduled_for,
          read_at = null;
  else
    delete from public.notifications
    where user_id = new.user_id
      and notification_type = 'event_reminder'
      and related_id = new.event_id
      and read_at is null;
  end if;

  return new;
end;
$$;

drop trigger if exists notify_event_registration on public.event_registrations;
create trigger notify_event_registration
  after insert or update of status on public.event_registrations
  for each row execute function public.notify_event_registration();

create or replace function public.refresh_event_reminders()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.notifications n
  set body = new.title,
      scheduled_for = greatest(now(), new.starts_at - interval '24 hours'),
      read_at = null
  from public.event_registrations r
  where r.event_id = new.id
    and r.status = 'registered'
    and n.user_id = r.user_id
    and n.notification_type = 'event_reminder'
    and n.related_id = new.id;
  return new;
end;
$$;

drop trigger if exists refresh_event_reminders on public.campus_events;
create trigger refresh_event_reminders
  after update of title, starts_at on public.campus_events
  for each row execute function public.refresh_event_reminders();

create or replace function public.remove_event_reminders()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.notifications
  where notification_type = 'event_reminder'
    and related_id = old.id;
  return old;
end;
$$;

drop trigger if exists remove_event_reminders on public.campus_events;
create trigger remove_event_reminders
  after delete on public.campus_events
  for each row execute function public.remove_event_reminders();

revoke all on function public.notify_assignment_change() from public, anon, authenticated;
revoke all on function public.clear_submitted_deadline() from public, anon, authenticated;
revoke all on function public.notify_important_announcement() from public, anon, authenticated;
revoke all on function public.notify_examination() from public, anon, authenticated;
revoke all on function public.notify_event_registration() from public, anon, authenticated;
revoke all on function public.refresh_event_reminders() from public, anon, authenticated;
revoke all on function public.remove_event_reminders() from public, anon, authenticated;

create or replace function public.audit_admin_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  affected_id uuid;
  actor_is_admin boolean;
begin
  actor_is_admin := public.is_admin();
  if not actor_is_admin and tg_table_name = 'profiles' and tg_op = 'UPDATE' then
    if old.id = (select auth.uid()) and old.role = 'admin' and old.is_active then
      actor_is_admin := true;
    elsif (
      old.role is distinct from new.role
      or old.is_active is distinct from new.is_active
    ) and (select auth.uid()) is null then
      actor_is_admin := true;
    end if;
  end if;

  if not actor_is_admin then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    affected_id := old.id;
  else
    affected_id := new.id;
  end if;

  insert into public.admin_audit_log (actor_id, entity_table, entity_id, operation)
  values ((select auth.uid()), tg_table_name, affected_id, tg_op);

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists audit_profile_activation on public.profiles;
create trigger audit_profile_activation
  after update of is_active, role on public.profiles
  for each row execute function public.audit_admin_mutation();

drop trigger if exists audit_departments on public.departments;
create trigger audit_departments
  after insert or update or delete on public.departments
  for each row execute function public.audit_admin_mutation();

drop trigger if exists audit_subjects on public.subjects;
create trigger audit_subjects
  after insert or update or delete on public.subjects
  for each row execute function public.audit_admin_mutation();

drop trigger if exists audit_course_attendance on public.course_attendance;
create trigger audit_course_attendance
  after insert or update or delete on public.course_attendance
  for each row execute function public.audit_admin_mutation();

drop trigger if exists audit_student_assignments on public.student_assignments;
create trigger audit_student_assignments
  after insert or update or delete on public.student_assignments
  for each row execute function public.audit_admin_mutation();

drop trigger if exists audit_assignment_submissions on public.assignment_submissions;
create trigger audit_assignment_submissions
  after insert or update or delete on public.assignment_submissions
  for each row execute function public.audit_admin_mutation();

drop trigger if exists audit_student_examinations on public.student_examinations;
create trigger audit_student_examinations
  after insert or update or delete on public.student_examinations
  for each row execute function public.audit_admin_mutation();

drop trigger if exists audit_class_schedule on public.class_schedule;
create trigger audit_class_schedule
  after insert or update or delete on public.class_schedule
  for each row execute function public.audit_admin_mutation();

drop trigger if exists audit_announcements on public.announcements;
create trigger audit_announcements
  after insert or update or delete on public.announcements
  for each row execute function public.audit_admin_mutation();

drop trigger if exists audit_campus_events on public.campus_events;
create trigger audit_campus_events
  after insert or update or delete on public.campus_events
  for each row execute function public.audit_admin_mutation();

drop trigger if exists audit_event_registrations on public.event_registrations;
create trigger audit_event_registrations
  after insert or update or delete on public.event_registrations
  for each row execute function public.audit_admin_mutation();

revoke all on function public.audit_admin_mutation() from public, anon, authenticated;

alter table public.departments enable row level security;
alter table public.subjects enable row level security;
alter table public.profiles enable row level security;
alter table public.course_attendance enable row level security;
alter table public.student_assignments enable row level security;
alter table public.assignment_submissions enable row level security;
alter table public.study_notes enable row level security;
alter table public.student_examinations enable row level security;
alter table public.class_schedule enable row level security;
alter table public.announcements enable row level security;
alter table public.campus_events enable row level security;
alter table public.event_registrations enable row level security;
alter table public.notifications enable row level security;
alter table public.productivity_tasks enable row level security;
alter table public.admin_audit_log enable row level security;

create or replace view public.attendance
with (security_invoker = true)
as select * from public.course_attendance;

create or replace view public.timetable
with (security_invoker = true)
as select * from public.class_schedule;

create or replace view public.assignments
with (security_invoker = true)
as select * from public.student_assignments;

create or replace view public.study_materials
with (security_invoker = true)
as select * from public.study_notes;

create or replace view public.events
with (security_invoker = true)
as select * from public.campus_events;

create or replace view public.admin_activity_logs
with (security_invoker = true)
as
select id, actor_id, entity_table, entity_id, operation, occurred_at, created_at
from public.admin_audit_log;
