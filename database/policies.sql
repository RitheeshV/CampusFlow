-- Run after schema.sql in the Supabase SQL Editor.

alter table public.profiles enable row level security;
alter table public.departments enable row level security;
alter table public.subjects enable row level security;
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

do $$
declare
  item record;
begin
  for item in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = any (array[
        'profiles',
        'departments',
        'subjects',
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
        'productivity_tasks',
        'admin_audit_log'
      ])
  loop
    execute format('drop policy %I on %I.%I', item.policyname, item.schemaname, item.tablename);
  end loop;
end;
$$;

revoke all on table public.profiles, public.departments, public.subjects,
  public.course_attendance, public.student_assignments, public.assignment_submissions,
  public.study_notes, public.student_examinations, public.class_schedule,
  public.announcements, public.campus_events, public.event_registrations,
  public.notifications, public.productivity_tasks, public.admin_audit_log
from public, anon, authenticated;

revoke all on table public.attendance, public.timetable, public.assignments,
  public.study_materials, public.events, public.admin_activity_logs
from public, anon, authenticated;

revoke all on table public.profiles from anon, authenticated;
revoke all on table public.departments from anon, authenticated;
revoke all on table public.subjects from anon, authenticated;
revoke all on table public.course_attendance from anon, authenticated;
revoke all on table public.student_assignments from anon, authenticated;
revoke all on table public.assignment_submissions from anon, authenticated;
revoke all on table public.study_notes from anon, authenticated;
revoke all on table public.student_examinations from anon, authenticated;
revoke all on table public.class_schedule from anon, authenticated;
revoke all on table public.announcements from anon, authenticated;
revoke all on table public.campus_events from anon, authenticated;
revoke all on table public.event_registrations from anon, authenticated;
revoke all on table public.notifications from anon, authenticated;
revoke all on table public.productivity_tasks from anon, authenticated;
revoke all on table public.admin_audit_log from anon, authenticated;

grant select on table public.profiles to authenticated;
grant select on table public.departments to anon, authenticated;
grant select on table public.subjects to authenticated;
grant select, insert, update, delete on table public.departments, public.subjects to authenticated;
grant select on table public.attendance, public.timetable, public.assignments,
  public.study_materials, public.events to authenticated;
grant select on table public.admin_activity_logs to authenticated;
revoke update on table public.profiles from authenticated;
revoke update (role) on table public.profiles from authenticated;
grant update (is_active) on table public.profiles to authenticated;
revoke insert (role), update (role) on table public.profiles from public, anon, authenticated;
grant select on table public.admin_audit_log to authenticated;
grant select, insert, update, delete on table
  public.course_attendance,
  public.student_assignments,
  public.assignment_submissions,
  public.study_notes,
  public.student_examinations,
  public.class_schedule,
  public.announcements,
  public.campus_events,
  public.productivity_tasks
to authenticated;
grant select, insert on table public.event_registrations to authenticated;
grant update (status) on table public.event_registrations to authenticated;
grant select on table public.notifications to authenticated;
grant update (read_at) on table public.notifications to authenticated;

drop policy if exists "Profiles visible to owner and admins" on public.profiles;
create policy "Profiles visible to owner and admins"
  on public.profiles
  for select
  to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists "Admins activate or deactivate student accounts" on public.profiles;
create policy "Admins activate or deactivate student accounts"
  on public.profiles
  for update
  to authenticated
  using ((select public.is_admin()) and role = 'student')
  with check ((select public.is_admin()) and role = 'student');

drop policy if exists "Restrict profile activation to admins" on public.profiles;
create policy "Restrict profile activation to admins"
  on public.profiles
  as restrictive
  for update
  to authenticated
  using ((select public.is_admin()) and role = 'student')
  with check ((select public.is_admin()) and role = 'student');

create policy "Everyone reads active departments"
  on public.departments
  for select
  to anon, authenticated
  using (is_active);

create policy "Admins manage departments"
  on public.departments
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "Users read their active subjects"
  on public.subjects
  for select
  to authenticated
  using (
    is_active
    and (
      department_id is null
      or department_id = (
        select p.department_id
        from public.profiles p
        where p.id = (select auth.uid())
          and p.is_active
      )
    )
  );

create policy "Admins manage subjects"
  on public.subjects
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "Admins read audit log" on public.admin_audit_log;
create policy "Admins read audit log"
  on public.admin_audit_log
  for select
  to authenticated
  using ((select public.is_admin()));

drop policy if exists "Students and admins read attendance" on public.course_attendance;
create policy "Students and admins read attendance"
  on public.course_attendance
  for select
  to authenticated
  using (
    (select public.is_admin())
    or (user_id = (select auth.uid()) and (select public.is_active_user()))
  );

drop policy if exists "Admins manage attendance" on public.course_attendance;
create policy "Admins manage attendance"
  on public.course_attendance
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "Students and admins read assignments" on public.student_assignments;
create policy "Students and admins read assignments"
  on public.student_assignments
  for select
  to authenticated
  using (
    (select public.is_admin())
    or (user_id = (select auth.uid()) and (select public.is_active_user()))
  );

drop policy if exists "Admins manage assignments" on public.student_assignments;
create policy "Admins manage assignments"
  on public.student_assignments
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "Students and admins read assignment submissions" on public.assignment_submissions;
create policy "Students and admins read assignment submissions"
  on public.assignment_submissions
  for select
  to authenticated
  using (
    (select public.is_admin())
    or (user_id = (select auth.uid()) and (select public.is_active_user()))
  );

drop policy if exists "Students submit work for their assignments" on public.assignment_submissions;
create policy "Students submit work for their assignments"
  on public.assignment_submissions
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and (select public.is_active_user())
    and exists (
      select 1
      from public.student_assignments a
      where a.id = assignment_id
        and a.user_id = (select auth.uid())
    )
    and exists (
      select 1
      from storage.objects o
      where o.bucket_id = 'campusflow-submissions'
        and o.name = storage_path
    )
  );

drop policy if exists "Admins manage assignment submissions" on public.assignment_submissions;
create policy "Admins manage assignment submissions"
  on public.assignment_submissions
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "Students read authorized study notes" on public.study_notes;
create policy "Students read authorized study notes"
  on public.study_notes
  for select
  to authenticated
  using (
    (select public.is_admin())
    or (
      (select public.is_active_user())
      and (
        owner_id = (select auth.uid())
        or (
          is_shared
          and department_id = (select public.current_department_id())
        )
      )
    )
  );

drop policy if exists "Students create own study notes" on public.study_notes;
create policy "Students create own study notes"
  on public.study_notes
  for insert
  to authenticated
  with check (
    (select public.is_active_user())
    and owner_id = (select auth.uid())
    and (
      (not is_shared and department is null)
      or (
        is_shared
        and department_id = (select public.current_department_id())
      )
    )
    and (
      storage_path is null
      or exists (
        select 1
        from storage.objects o
        where o.bucket_id = 'campusflow-study-materials'
          and o.name = storage_path
      )
    )
  );

drop policy if exists "Students update own study notes" on public.study_notes;
create policy "Students update own study notes"
  on public.study_notes
  for update
  to authenticated
  using (
    (select public.is_admin())
    or (
      owner_id = (select auth.uid())
      and (select public.is_active_user())
    )
  )
  with check (
    (select public.is_admin())
    or (
      owner_id = (select auth.uid())
      and (select public.is_active_user())
      and (
        (not is_shared and department is null)
        or (
          is_shared
          and department_id = (select public.current_department_id())
        )
      )
    )
    and (
      storage_path is null
      or exists (
        select 1
        from storage.objects o
        where o.bucket_id = 'campusflow-study-materials'
          and o.name = storage_path
      )
    )
  );

drop policy if exists "Students delete own study notes" on public.study_notes;
drop policy if exists "Admins delete study notes" on public.study_notes;
create policy "Admins delete study notes"
  on public.study_notes
  for delete
  to authenticated
  using ((select public.is_admin()));

drop policy if exists "Students and admins read examinations" on public.student_examinations;
create policy "Students and admins read examinations"
  on public.student_examinations
  for select
  to authenticated
  using (
    (select public.is_admin())
    or (user_id = (select auth.uid()) and (select public.is_active_user()))
  );

drop policy if exists "Admins manage examinations" on public.student_examinations;
create policy "Admins manage examinations"
  on public.student_examinations
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "Students and admins read class schedule" on public.class_schedule;
create policy "Students and admins read class schedule"
  on public.class_schedule
  for select
  to authenticated
  using (
    (select public.is_admin())
    or (user_id = (select auth.uid()) and (select public.is_active_user()))
  );

drop policy if exists "Admins manage class schedule" on public.class_schedule;
create policy "Admins manage class schedule"
  on public.class_schedule
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "Students read current announcements" on public.announcements;
create policy "Students read current announcements"
  on public.announcements
  for select
  to authenticated
  using (
    (select public.is_active_user())
    and
    published_at <= now()
    and (
      department is null
      or department_id = (select public.current_department_id())
    )
  );

drop policy if exists "Admins manage announcements" on public.announcements;
create policy "Admins manage announcements"
  on public.announcements
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "Students read current campus events" on public.campus_events;
create policy "Students read current campus events"
  on public.campus_events
  for select
  to authenticated
  using (
    (select public.is_active_user())
    and (
      starts_at >= now()
      or exists (
        select 1
        from public.event_registrations r
        where r.event_id = campus_events.id
          and r.user_id = (select auth.uid())
      )
    )
  );

drop policy if exists "Admins manage campus events" on public.campus_events;
create policy "Admins manage campus events"
  on public.campus_events
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "Students and admins read event registrations" on public.event_registrations;
create policy "Students and admins read event registrations"
  on public.event_registrations
  for select
  to authenticated
  using (
    (select public.is_admin())
    or (user_id = (select auth.uid()) and (select public.is_active_user()))
  );

drop policy if exists "Students register for open events" on public.event_registrations;
create policy "Students register for open events"
  on public.event_registrations
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and (select public.is_active_user())
    and status = 'registered'
    and exists (
      select 1
      from public.profiles p
      where p.id = (select auth.uid())
        and p.role = 'student'
    )
    and exists (
      select 1
      from public.campus_events e
      where e.id = event_registrations.event_id
        and e.registration_open
        and e.starts_at > now()
        and (e.registration_deadline is null or e.registration_deadline >= now())
    )
  );

drop policy if exists "Students cancel their event registration" on public.event_registrations;
create policy "Students cancel their event registration"
  on public.event_registrations
  for update
  to authenticated
  using (
    user_id = (select auth.uid())
    and (select public.is_active_user())
    and status = 'registered'
    and exists (
      select 1
      from public.profiles p
      where p.id = (select auth.uid())
        and p.role = 'student'
    )
  )
  with check (
    user_id = (select auth.uid())
    and status = 'cancelled'
    and (select public.is_active_user())
    and exists (
      select 1
      from public.profiles p
      where p.id = (select auth.uid())
        and p.role = 'student'
    )
  );

drop policy if exists "Admins manage event registrations" on public.event_registrations;
create policy "Admins manage event registrations"
  on public.event_registrations
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "Students read own notifications" on public.notifications;
create policy "Students read own notifications"
  on public.notifications
  for select
  to authenticated
  using (user_id = (select auth.uid()) and (select public.is_active_user()));

drop policy if exists "Students mark own notifications read" on public.notifications;
create policy "Students mark own notifications read"
  on public.notifications
  for update
  to authenticated
  using (user_id = (select auth.uid()) and (select public.is_active_user()))
  with check (user_id = (select auth.uid()) and (select public.is_active_user()));

drop policy if exists "Students read own productivity tasks" on public.productivity_tasks;
create policy "Students read own productivity tasks"
  on public.productivity_tasks
  for select
  to authenticated
  using (user_id = (select auth.uid()) and (select public.is_active_user()));

drop policy if exists "Students create own productivity tasks" on public.productivity_tasks;
create policy "Students create own productivity tasks"
  on public.productivity_tasks
  for insert
  to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_active_user()));

drop policy if exists "Students update own productivity tasks" on public.productivity_tasks;
create policy "Students update own productivity tasks"
  on public.productivity_tasks
  for update
  to authenticated
  using (user_id = (select auth.uid()) and (select public.is_active_user()))
  with check (user_id = (select auth.uid()) and (select public.is_active_user()));

drop policy if exists "Students delete own productivity tasks" on public.productivity_tasks;
create policy "Students delete own productivity tasks"
  on public.productivity_tasks
  for delete
  to authenticated
  using (user_id = (select auth.uid()) and (select public.is_active_user()));

drop policy if exists "Require active account for attendance" on public.course_attendance;
create policy "Require active account for attendance"
  on public.course_attendance
  as restrictive
  for all
  to authenticated
  using ((select public.is_active_user()))
  with check ((select public.is_active_user()));

drop policy if exists "Require active account for assignments" on public.student_assignments;
create policy "Require active account for assignments"
  on public.student_assignments
  as restrictive
  for all
  to authenticated
  using ((select public.is_active_user()))
  with check ((select public.is_active_user()));

drop policy if exists "Require active account for submissions" on public.assignment_submissions;
create policy "Require active account for submissions"
  on public.assignment_submissions
  as restrictive
  for all
  to authenticated
  using ((select public.is_active_user()))
  with check ((select public.is_active_user()));

drop policy if exists "Require active account for study notes" on public.study_notes;
create policy "Require active account for study notes"
  on public.study_notes
  as restrictive
  for all
  to authenticated
  using ((select public.is_active_user()))
  with check ((select public.is_active_user()));

drop policy if exists "Require active account for examinations" on public.student_examinations;
create policy "Require active account for examinations"
  on public.student_examinations
  as restrictive
  for all
  to authenticated
  using ((select public.is_active_user()))
  with check ((select public.is_active_user()));

drop policy if exists "Require active account for timetable" on public.class_schedule;
create policy "Require active account for timetable"
  on public.class_schedule
  as restrictive
  for all
  to authenticated
  using ((select public.is_active_user()))
  with check ((select public.is_active_user()));

drop policy if exists "Require active account for announcements" on public.announcements;
create policy "Require active account for announcements"
  on public.announcements
  as restrictive
  for all
  to authenticated
  using ((select public.is_active_user()))
  with check ((select public.is_active_user()));

drop policy if exists "Require active account for events" on public.campus_events;
create policy "Require active account for events"
  on public.campus_events
  as restrictive
  for all
  to authenticated
  using ((select public.is_active_user()))
  with check ((select public.is_active_user()));

drop policy if exists "Require active account for registrations" on public.event_registrations;
create policy "Require active account for registrations"
  on public.event_registrations
  as restrictive
  for all
  to authenticated
  using ((select public.is_active_user()))
  with check ((select public.is_active_user()));

drop policy if exists "Require active account for notifications" on public.notifications;
create policy "Require active account for notifications"
  on public.notifications
  as restrictive
  for all
  to authenticated
  using ((select public.is_active_user()))
  with check ((select public.is_active_user()));

drop policy if exists "Require active account for productivity" on public.productivity_tasks;
create policy "Require active account for productivity"
  on public.productivity_tasks
  as restrictive
  for all
  to authenticated
  using ((select public.is_active_user()))
  with check ((select public.is_active_user()));

-- Storage bucket and object policies are defined in storage-policies.sql.
