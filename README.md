# CampusFlow – Smart Campus Portal

A static, GitHub Pages-compatible campus portal built with HTML, CSS, vanilla JavaScript, and Supabase Auth. There is no Node.js application server. Supabase provides authentication and the PostgreSQL database.

## Project structure

```text
CampusFlow/
├── index.html
├── login.html
├── register.html
├── reset-password.html
├── dashboard.html
├── admin.html
├── style/
│   ├── main.css
│   ├── home.css
│   ├── auth.css
│   └── dashboard.css
├── js/
│   ├── app.js
│   ├── auth.js
│   ├── admin.js
│   ├── dashboard.js
│   └── config.js
├── assets/
│   ├── images/
│   └── icons/
├── database/
│   ├── schema.sql
│   ├── policies.sql
│   ├── storage-policies.sql
│   └── README.md
├── .gitignore
└── README.md
```

## Create and run the project in VS Code on Windows

1. Choose **File → Open Folder…** and open the `CampusFlow` folder.
2. The project files are laid out in the VS Code Explorer. To create another file or folder, right-click the Explorer and select **New File** or **New Folder**; keep the names and lowercase paths shown above.
3. Install the **Live Server** extension if it is not already installed.
4. Right-click `index.html` and choose **Open with Live Server**. Save changes in VS Code to see them refresh.

Live Server is only a static file preview. It is not a backend; Supabase Auth and Postgres are accessed directly through the Supabase client.

## Create and configure a Supabase project

1. Sign in at [supabase.com](https://supabase.com), create a project, choose a strong database password, and wait for provisioning to finish.
2. In the Supabase dashboard, open **Project Settings → API**. Copy the **Project URL** and the **Publishable key**. A legacy public **anon** key is also supported. Do not copy a `service_role`, secret, or secret API key.
3. Open `js/config.js` and fill in the two public settings:

   ```js
   window.CAMPUSFLOW_CONFIG = Object.freeze({
     supabaseUrl: "https://YOUR_PROJECT_ID.supabase.co",
     supabaseAnonKey: "YOUR_PUBLISHABLE_OR_LEGACY_ANON_KEY"
   });
   ```

   The URL and publishable/anon key are public browser configuration. Never put a service-role or secret key in this project.

4. Open **Authentication → Sign In / Providers → Email** and enable email/password sign-in. Keep email confirmation enabled. Set the Supabase minimum password length to at least 10 characters.
5. Open **Authentication → URL Configuration**:
   - Set **Site URL** to your deployed GitHub Pages site when available.
   - Add redirect URLs for local testing, for example `http://127.0.0.1:5500/**` and `http://localhost:5500/**`.
   - Add your exact GitHub Pages path, for example `https://YOUR-USERNAME.github.io/YOUR-REPOSITORY/**`.
   - The app sends verification links to `dashboard.html` and password recovery links to `reset-password.html`; the URLs must be allowed here.
6. In the Supabase SQL Editor, run `database/schema.sql`,
   `database/policies.sql`, then `database/storage-policies.sql`. Follow
   `database/README.md` for department seeding, first-admin setup, and security
   testing.
7. Run the website with Live Server and test registration using an email inbox you can access. Follow the verification email before signing in.

Supabase's default email delivery is suitable for initial testing but is rate-limited. Configure a trusted SMTP provider in Supabase before relying on verification or recovery emails for real users.

The registration form requires a valid email address and verifies that the registrant can access it. The institution's exact email domain was not provided, so a domain-specific restriction is not guessed or enforced by browser code. If your campus requires a fixed domain, enforce it with a trusted Supabase Auth hook or database-side signup policy.

## Authentication behavior

- Students register with full name, college email, student ID, department, password, and password confirmation. Supabase sends the verification email.
- Student and administrator sign-in are separate modes on `login.html`. There is no public admin registration.
- Forgot password sends a Supabase recovery email. `reset-password.html` accepts a new password only with a valid recovery session.
- Supabase Auth persists and refreshes the session for the current browser
  tab. The Supabase client stores its session tokens in `sessionStorage`; the
  app does not store passwords or session tokens in `localStorage` or implement
  password authentication itself. Protected pages return to login when
  Supabase reports that the user has signed out or the session has expired.
- `dashboard.html` requires the `student` profile role. `admin.html` requires the `admin` profile role. A signed-in user's role is read from the database, never from browser-submitted form data.
- The selected login mode must match the database role. A mismatched account
  is signed out and shown an access message. Protected dashboard content and
  navigation remain hidden until the active profile and required role pass
  the authentication check; database RLS remains the authorization boundary.
- The student dashboard loads the signed-in student's profile, attendance, assignments and submissions, notes, examinations, timetable, and daily tasks from Supabase. Announcements are restricted to campus-wide notices and the student's department.
- Students can browse upcoming campus events, register or cancel a registration, and review their registration history. The notification center stores read/unread history in the database; notifications are scoped to the signed-in student.
- Authorized administrators can create, edit, and delete official announcements and events, and review event registrations or mark attendees. RLS prevents students from writing official announcements or events.
- The dashboard uses Chart.js for attendance and offers owner-scoped daily productivity tasks. Empty states are expected until trusted campus data has been entered.

## Student dashboard data and testing

The dashboard uses these tables from `database/schema.sql`:

- `profiles`: authenticated student's name, student ID, department, role, optional current semester, and app-level account status.
- `course_attendance`: subject totals used for the attendance chart and low-attendance notices.
- `student_assignments`: assignment instructions, faculty, due date/time, and assigned student; submission status is derived from the submission history.
- `assignment_submissions`: immutable student submission history and administrator review feedback/status.
- `study_notes`: personal notes and attachment metadata, with optional department-only sharing.
- `student_examinations`: upcoming exam dates and classrooms.
- `class_schedule`: the current weekday's subjects, faculty, rooms, and times (`weekday` uses 0 for Sunday through 6 for Saturday).
- `announcements`: published campus-wide or department-specific notices.
- `campus_events`: event details, venue, category, dates, and registration settings.
- `event_registrations`: each student's registration status and registration history.
- `notifications`: per-student assignment, deadline, important-announcement, examination, and event-reminder history with read state.
- `productivity_tasks`: the student's tasks for the current local date, which can be added and completed in the dashboard.

For an end-to-end test:

1. Configure Supabase and run all three SQL scripts in the order above. Seed
   active departments before registration.
2. Register and verify a test student, then sign in. The profile area must show values from that student's `profiles` row; a missing semester displays **Not set**.
3. With no academic rows yet, confirm each module shows its intentional empty state. To see populated modules, enter clearly labeled demonstration records through the trusted Supabase SQL Editor or an authorized campus data process. Use the test student's exact `profiles.id` as `user_id` for student-specific records, and set announcement `department` to that profile's department or `NULL` for campus-wide notices. Never use another student's ID or expose privileged database credentials in the site.
4. Add and complete a daily task in the productivity card. It should update the completion percentage and achievement badges and remain attached to that signed-in account.
5. Test the dashboard at desktop and mobile widths, navigate with the sidebar, and use **Log out**. Sign in as an account without the required role to confirm the protected dashboard does not display.

## Assignments, submissions, and Notes Hub

After updating an existing Supabase project, run
`database/schema.sql`, `database/policies.sql`, then
`database/storage-policies.sql`. Read `database/README.md` for migration
notes and the student/admin test steps.

- Administrators can create assignments for a specific student and review uploaded submissions in `admin.html`. New submissions are appended to history; only administrators can mark one reviewed and add feedback.
- Students see their assigned title, instructions, subject, faculty, deadline, current status, and submission history in the dashboard. Pending work appears in deadline reminders. A reviewed item shows administrator feedback.
- The Notes Hub accepts text notes and optional file attachments, searches title/subject/category/content, and filters by category. Notes are private unless the student explicitly checks **Share with my department**; database policies only permit sharing with the uploader's own department.
- Both Storage buckets are private. The app allows PDF, DOCX, PPTX, XLSX, TXT, PNG, and JPEG files up to 10 MB. The browser checks extension, MIME type, and size; Storage bucket settings and database constraints enforce the configured MIME/size limits as well.
- Downloads use short-lived (60-second) signed URLs after the user's database/Storage permissions are checked. Do not change the buckets to public or use `getPublicUrl()` for these files.
- If either bucket ID already existed in your project, remove any older broad `storage.objects` policies for those bucket IDs. PostgreSQL combines permissive policies with OR, so one leftover public or unrestricted policy can widen access.

For a live workflow test with two accounts in the same department:

1. Sign in as an administrator, create an assignment for a test student, then sign in as that student.
2. Upload a permitted file under 10 MB. Confirm the status changes to **Submitted**, the file appears in submission history, and its download opens through a signed URL.
3. Sign back in as an administrator, download the private submission, add feedback, and mark it reviewed. Sign in again as the student and confirm **Reviewed** and the feedback appear.
4. Add a private text note and an attached note. Search by title/subject, filter by category, and download the attachment.
5. Add another note with **Share with my department** enabled. Verify another student in that department can find and download it, while an account in a different department cannot. An unshared note must remain visible only to its owner.
6. Try an unsupported extension/MIME pair and a file over 10 MB; the UI and private bucket settings should reject the upload.

These live Storage and role tests require your own Supabase project, configured `js/config.js`, and the SQL scripts above. Do not test by placing real student submissions or credentials in a public repository.

## College events and notification center

After updating an existing database, run all three SQL scripts in the order
above. Notification triggers apply to new or updated records after
installation; existing assignments, exams, and announcements are not
backfilled automatically. The triggers generate per-student notifications
when assignments, examinations, and important announcements are published.
Event reminders are generated for registered students and scheduled for 24
hours before the event (or immediately when registration happens inside that
window); assignment deadline reminders are scheduled for 24 hours before the
due time and cleared when a student submits work. Notification rows become
visible when their scheduled time has arrived.

The notification center is an in-app history, not push/email delivery: this static site has no background worker, so students see reminders when they open or reload the dashboard after the scheduled time. RLS limits each student to their own notification rows and allows changing only the `read_at` field. Only administrators can create, edit, or delete official announcements and events. Student registration policies require the event to be open, upcoming, and before its optional registration deadline; students can cancel their own registrations, while administrators can mark attendees or cancel a registration.

To test with a verified test student and an authorized administrator:

1. Sign in as an administrator and publish a campus-wide or department-specific important announcement. Confirm it appears for the intended student account only.
2. Create an event with a future date, venue, category, open registration, and an optional registration deadline. Sign in as a student, register, verify the registration status/history, and cancel it. A cancelled row remains in the student's history.
3. Use the administrator's event-registration list to filter by event and mark a registered student attended or cancel their registration.
4. Edit and delete an announcement/event as an administrator. Confirm a student account cannot create or modify official announcements or events by attempting those operations through the Supabase client; RLS must reject them.
5. Create an assignment and examination for the test student, and publish an important announcement. Confirm the corresponding rows appear in the student's notification history; mark one and then all notifications read, reload, and confirm the unread badge and filter reflect the saved state.
6. Register for an event more than 24 hours before it begins and verify the reminder is scheduled for its 24-hour window. Reopen/reload the dashboard after that time to see it; no push notification is sent while the site is closed.

Attendance warnings currently use a 75% target as a demonstration threshold. Confirm the required threshold with the institution before using it as an official policy.

## Database security and roles

`database/schema.sql` creates `public.profiles`, the dashboard data tables,
notification triggers, and an Auth trigger. The separate
`database/storage-policies.sql` configures the private Storage buckets. The
Auth trigger takes the submitted name, student ID, department, and optional
semester from signup metadata but always writes the role as `student`. It does
not read a role from metadata.

`database/policies.sql` enables Row Level Security for public data tables;
`database/storage-policies.sql` controls Storage objects. Students can read
only their own assignments/submissions/notifications and manage their own
notes and productivity tasks. Shared notes are department-scoped. Students
cannot change profile roles or publish official announcements. Run the
separate-account checks in `database/README.md`; SQL definitions alone do not
prove the policies work in a live project.

## Administrator dashboard

After updating an existing Supabase project, run all three SQL scripts in the
documented order. The administrator page requires a trusted `admin` profile
role. It loads database-backed overview metrics, searchable and
department-filtered student records, account activation controls, attendance
records, timetable entries, assignments/submissions, event and announcement
management, charts, and the recent activity log.

- Student deactivation is an application-level control: the dashboard signs out inactive users, and RLS blocks inactive accounts from student data and private files even if they call Supabase directly. It does not disable the person's Supabase Auth identity or prevent an Auth password sign-in by itself. A real Auth ban requires a trusted server-side Supabase Admin API or Edge Function; never add a service-role key to this static frontend.
- Account status controls update only `profiles.is_active`; the database policy does not grant browser clients permission to change a role. Admin changes to profiles, attendance, assignments/submissions, exams, timetables, announcements, events, and event registrations are recorded by database triggers in `admin_audit_log`. Students cannot read or write that log.
- Attendance records are unique per student and course code. The form validates whole-number class counts and prevents attended classes from exceeding the total. The report uses class-weighted attendance by department.
- Charts use Chart.js from a CDN and display an explicit connection error if the library cannot load. Metrics and charts that depend on a failed database query are marked unavailable rather than shown as zero.

For administrator workflow testing:

1. Apply all three SQL scripts and sign in with a test profile whose role was
   assigned through the trusted process described above.
2. Confirm dashboard totals and charts reflect your current records. With no records, empty tables and zero-valued metrics are expected.
3. Search a student by name/ID, filter by department/status, open their details, then activate/deactivate a test student. Confirm their application session is signed out and protected student data cannot be read after deactivation. Reactivate the account to restore normal access.
4. Add or edit attendance for a test student; try attended classes greater than total classes and confirm validation prevents saving. Filter attendance by student and subject, then verify the report.
5. Add, edit, and delete timetable classes; check student and subject filters and verify the corresponding student's dashboard schedule.
6. Create an assignment for an active test student, submit it from the student account, then review it as an administrator. Create/edit/delete announcements and events and update an event registration.
7. Confirm each successful administrator write appears in the read-only activity log. Sign in as a student and attempt the same administrative database operations; RLS must reject them.

These live role, RLS, and Auth checks require your configured Supabase project
and all three SQL scripts. A browser preview can verify presentation and
client-side interactions, but cannot prove database policy behavior; use
separate test student and administrator accounts for the live checks.

### Create the first administrator safely

1. Register the administrator's account through the normal student registration form and verify its email. It initially receives only the `student` role.
2. In the Supabase SQL Editor, find that verified account's exact user ID:

   ```sql
   select id, email
   from auth.users
   where lower(email) = lower('admin@your-college.edu');
   ```

3. Confirm the email and UUID belong to the intended person, then promote that exact profile using the privileged SQL Editor:

   ```sql
   update public.profiles
   set role = 'admin'
   where id = 'PASTE-THE-VERIFIED-USER-UUID-HERE'::uuid;
   ```

   Confirm that exactly one row was updated. Do not add an admin signup form or expose this update through browser code. Use the same trusted SQL process for subsequent administrator assignments.

## Demo account setup

There are no shared demo credentials. Register a student with a test email
inbox you control, verify it, and sign in. To populate the dashboard, insert
clearly labeled demonstration rows through the trusted SQL Editor using that
test profile's UUID. Never put demo passwords, real student data, or a
service-role key in the repository. For administrator access, use the trusted
promotion steps above; there is no public admin signup.

## GitHub Pages deployment

1. Configure `js/config.js` with the Supabase project URL and publishable/anon
   key. These are public browser settings; never use a service-role or secret
   key. Run all three SQL scripts and complete student/admin policy tests
   before using real accounts.
2. Push the contents of this `CampusFlow` folder to the root of a GitHub
   repository. Preserve file-name casing. The repository should contain
   `index.html` at its root.
3. In GitHub, open **Settings → Pages**. Select **Deploy from a branch**, pick
   the intended branch (commonly `main`) and the `/(root)` folder, then save.
   GitHub Pages serves the static HTML/CSS/JavaScript directly; there is no
   Node.js server, build step, or rewrite configuration.
4. Open the published URL, usually
   `https://YOUR-USERNAME.github.io/YOUR-REPOSITORY/`. Relative page and asset
   paths (`./...`) are intentional so they work beneath this repository
   subpath.
5. In Supabase **Authentication → URL Configuration**, set the Site URL to
   the published URL and add the exact repository Pages URL (including the
   repository path) as an allowed redirect URL. Keep local development URLs
   only if needed.
6. Test the deployed homepage, registration, login, reset link, dashboards,
   mobile navigation, and every asset using the published URL. Supabase flows
   require a configured project, verified test accounts, and working email
   delivery.

The current workspace has not been published to GitHub Pages. Do not mark the
deployment step complete until the actual Pages URL has been opened and
tested. External resources (Supabase JS, Chart.js, Lucide, and Google Fonts)
require internet access.

## Final deployment checklist

- [ ] `js/config.js` contains only the Supabase project URL and publishable/anon key.
- [ ] All three SQL scripts have run successfully in the intended Supabase project.
- [ ] Separate student and administrator accounts pass the RLS and private-file checks.
- [ ] Student registration, email verification, login, logout, and password recovery work.
- [ ] Relative links and public assets load from the repository subpath.
- [ ] Mobile navigation and dashboards are checked at narrow and desktop widths.
- [ ] The actual GitHub Pages deployment URL has been tested.
- [ ] No test passwords, real student data, service-role keys, or other secrets were committed.
