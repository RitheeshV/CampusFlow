# CampusFlow Supabase database

These scripts are written for a Supabase project. They preserve the existing
frontend table names (`course_attendance`, `class_schedule`,
`student_assignments`, `study_notes`, `campus_events`, and `admin_audit_log`)
and expose security-invoker views for the requested names such as `attendance`,
`timetable`, `assignments`, `study_materials`, `events`, and
`admin_activity_logs`.

The database has not been run against a live Supabase project as part of this
change. Do not treat the policies as verified until the student and
administrator tests below pass in your own project.

## Run the SQL scripts

1. Create a Supabase project and open **SQL Editor** in its dashboard.
2. Run `schema.sql`.
3. Run `policies.sql`.
4. Run `storage-policies.sql`.
5. Check each editor result for errors before continuing. These scripts are
   designed to be rerunnable, but an error still needs investigation; do not
   assume the rest of a failed script was applied.
6. Add the college's departments, then rerun `schema.sql` if existing
   department-specific announcements were awaiting a matching catalog entry.

The schema script backfills departments from existing student profiles. On a
new project there are no profiles yet, so seed the real department list before
students register. The current registration form accepts department text;
the database matches it case-insensitively against active catalog names and
rejects unknown or inactive departments.

Example seed (replace these with the institution's actual departments):

```sql
insert into public.departments (name, code)
values
  ('Computer Science', 'CSE'),
  ('Electrical Engineering', 'EE')
on conflict ((lower(btrim(name)))) do update
set code = excluded.code,
    is_active = true;
```

Do not use the example departments unless they match the values students
should enter. Students can read active department names before authenticating;
only administrators can add, edit, or deactivate catalog rows after the
policies are installed.

## Create the first administrator

There is deliberately no admin-registration path in the website.

1. Seed departments and complete all three SQL scripts.
2. Register the trusted administrator through the ordinary student
   registration form using the administrator's real college account. Confirm
   the email if email verification is enabled. The Auth trigger creates a
   `student` profile; browser-supplied metadata can never assign `admin`.
3. In the Supabase SQL Editor, promote that verified account using its exact
   email. Replace the placeholder:

   ```sql
   update public.profiles p
   set role = 'admin'
   from auth.users u
   where u.id = p.id
     and lower(u.email) = lower('admin@college.edu')
     and p.role = 'student'
     and p.is_active
   returning p.id, p.role, p.is_active;
   ```

4. Confirm the result returns exactly one active profile with `role = 'admin'`.
   Sign out and sign back in through the admin login page so the app reloads
   the profile. Keep SQL Editor access restricted to trusted project
   administrators.

This promotion is a trusted database-owner operation. Never place a
`service_role` key in HTML or browser JavaScript, and never promote an account
by editing Auth user metadata or by trusting a role from the client.

## What the scripts enforce

- Every CampusFlow base table has RLS enabled. The policies script removes
  existing policies on the CampusFlow-managed public tables before installing
  the reviewed set; this prevents an old permissive policy from widening
  access through PostgreSQL's permissive-policy `OR` behavior.
- Profile creation is performed by the Auth trigger with role fixed to
  `student`. Authenticated clients cannot insert/delete profiles or update the
  `role` column. Account activation is administrator-only.
- Student academic records, submissions, notifications, and productivity
  tasks are owner-scoped. Official attendance, assignments, schedules,
  examinations, announcements, and events are administrator-managed.
- Assignment submissions are tied to the same student as their assignment by
  a composite foreign key. Submission and notes files must use a supported
  extension/MIME type, a per-user object path, and a 10 MiB size ceiling.
- The two Storage buckets are private. Their object policies constrain
  downloads to the owner, an active administrator, or (for shared notes) an
  active student in the owning department. The frontend must download with
  short-lived signed URLs, never public URLs.
- `admin_activity_logs` is a read-only view over a trigger-written audit table.
  Authenticated clients have no direct insert, update, or delete access to the
  audit table. Changes made in SQL Editor are recorded with a null actor
  because the editor does not carry an end-user Auth identity.
- The compatibility views use PostgreSQL `security_invoker` behavior and
  therefore rely on the caller's base-table privileges and RLS.

The scripts do not configure Supabase Auth email templates, frontend project
URL/key settings, scheduled notification delivery, or account verification.
Those are project-level/application configuration tasks.

## Test with separate accounts

Use two independent student accounts in separate browser profiles, plus the
administrator account. Use the normal application with the Supabase
publishable/anon key; never run client tests with a service-role key. Verify
the results in the browser's network panel and Supabase logs.

### Student A and Student B

1. Sign in as Student A. The profile query must return only A's profile, and
   attendance, assignments, schedule, submissions, notes, notifications, and
   productivity tasks must be limited to A's authorized rows.
2. Sign in as Student B. B must not be able to read A's private submission,
   private note, notification, or productivity task by changing a row ID or
   storage path.
3. From an authenticated student session, attempt to update
   `profiles.role`, insert an announcement, update attendance, or create an
   assignment. Each operation must fail with a permission/RLS error. Do not
   treat a hidden UI control as a passing test.
4. Upload an allowed file and confirm it is stored in the matching private
   bucket under the signed-in user's UUID prefix. Confirm an unsupported
   extension/MIME type, oversized file, or another user's prefix is rejected.
5. Confirm the owner can download their file using a short-lived signed URL.
   A different student cannot download it. For a shared note, an active
   student in the same department can download it, while a student in another
   department cannot.
6. Confirm a student can register for an open event and mark only their own
   notifications as read. A closed or past event must reject registration.

### Administrator

1. Sign in with the promoted account and confirm the protected admin page
   loads only after the database-backed profile identifies an active admin.
2. Create or edit an announcement/event and manage a test academic record.
   Confirm the same operation is denied when repeated by either student.
3. Confirm the admin can view authorized student records and submissions, and
   that changing an account's active state blocks that account's protected
   database and Storage operations.
4. Read `admin_activity_logs` and confirm successful admin mutations appear.
   Confirm an authenticated client cannot insert, update, or delete audit
   rows.
5. Repeat the profile-role escalation attempt as a student and confirm it
   fails. Only a trusted SQL Editor/database-owner operation may promote the
   initial admin.

SQL Editor queries run with database-owner privileges and do **not** simulate a
student or administrator JWT. A successful owner-level query is not an RLS
test. The separate authenticated-account tests above are required before
making any security claim.

## Troubleshooting migrations

- If profile creation fails with `department_not_authorized`, add the exact
  department to `public.departments`, mark it active, and retry registration.
- If an old announcement has a department name absent from the catalog, it is
  intentionally hidden from students until an administrator maps it to a
  valid department or makes it campus-wide.
- If the composite assignment/submission foreign key cannot validate, inspect
  for submission rows whose `user_id` does not own the referenced assignment.
  Correct the data deliberately before rerunning `schema.sql`; do not remove
  the constraint to make the migration pass.
- Supabase Storage requires the `storage` schema and its standard bucket/object
  tables. Run the scripts in a Supabase project's SQL Editor, not a generic
  local PostgreSQL database without Supabase Auth and Storage.
