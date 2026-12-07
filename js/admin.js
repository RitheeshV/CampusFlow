"use strict";

const adminAuth = window.CampusFlowAuth;
let adminClient = null;
let adminStudents = [];
let adminAssignments = [];
let adminSubmissions = [];
let adminAnnouncements = [];
let adminEvents = [];
let adminEventRegistrations = [];
let adminAttendance = [];
let adminSchedule = [];
let adminAuditLog = [];
let adminUserId = null;
const adminLoadErrors = new Set();
const adminCharts = new Map();

function adminElement(selector, root) {
  return (root || document).querySelector(selector);
}

function adminNode(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function adminFormatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Date not set";
  }
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(date);
}

function adminFormatSize(size) {
  return size < 1024 * 1024
    ? `${Math.max(1, Math.round(size / 1024))} KB`
    : `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function adminOperationError(error, fallback) {
  return error instanceof Error && error.name === "Error" && error.message
    ? error.message
    : fallback;
}

function adminToLocalDateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function adminSetListState(stateSelector, listSelector, rows, emptyMessage) {
  const state = adminElement(stateSelector);
  const list = adminElement(listSelector);
  list.replaceChildren();
  if (!rows.length) {
    state.hidden = false;
    state.dataset.kind = "empty";
    state.textContent = emptyMessage;
    list.hidden = true;
    return false;
  }
  state.hidden = true;
  list.hidden = false;
  return true;
}

function adminActionButton(label, action) {
  const button = adminNode("button", "small-action-button", label);
  button.type = "button";
  button.addEventListener("click", action);
  return button;
}

function setAdminStatus(selector, message, kind) {
  const status = adminElement(selector);
  status.textContent = message;
  status.dataset.kind = kind || "info";
}

function adminRenderTable(stateSelector, containerSelector, headings, rows, emptyMessage) {
  const state = adminElement(stateSelector);
  const container = adminElement(containerSelector);
  container.replaceChildren();
  if (!rows.length) {
    state.hidden = false;
    state.dataset.kind = "empty";
    state.textContent = emptyMessage;
    container.hidden = true;
    return;
  }

  const table = adminNode("table", "admin-data-table");
  const head = adminNode("thead");
  const headerRow = adminNode("tr");
  headings.forEach((heading) => headerRow.append(adminNode("th", "", heading)));
  head.append(headerRow);
  const body = adminNode("tbody");
  rows.forEach((row) => {
    const tableRow = adminNode("tr");
    row.forEach((value) => {
      const cell = adminNode("td");
      if (value instanceof Node) {
        cell.append(value);
      } else {
        cell.textContent = value === null || value === undefined ? "—" : String(value);
      }
      tableRow.append(cell);
    });
    body.append(tableRow);
  });
  table.append(head, body);
  container.append(table);
  state.hidden = true;
  container.hidden = false;
}

function activeAdminStudents() {
  return adminStudents.filter((student) => student.is_active);
}

function adminStudentLabel(student) {
  return `${student.full_name} · ${student.student_id} · ${student.department}${student.is_active ? "" : " · Deactivated"}`;
}

function populateStudentSelect(select, students) {
  const selected = select.value;
  select.replaceChildren(new Option("Choose a student account", ""));
  students.forEach((student) => select.append(new Option(adminStudentLabel(student), student.id)));
  if ([...select.options].some((option) => option.value === selected)) {
    select.value = selected;
  }
}

function populateStudentFilters() {
  const departmentSelect = adminElement("[data-admin-student-department]");
  const selectedDepartment = departmentSelect.value;
  departmentSelect.replaceChildren(new Option("All departments", ""));
  [...new Set(adminStudents.map((student) => student.department).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right))
    .forEach((department) => departmentSelect.append(new Option(department, department)));
  if ([...departmentSelect.options].some((option) => option.value === selectedDepartment)) {
    departmentSelect.value = selectedDepartment;
  }

  ["[data-admin-attendance-filter-student]", "[data-admin-schedule-filter-student]"].forEach((selector) => {
    const select = adminElement(selector);
    const selected = select.value;
    select.replaceChildren(new Option("All students", ""));
    adminStudents.forEach((student) => select.append(new Option(adminStudentLabel(student), student.id)));
    if ([...select.options].some((option) => option.value === selected)) {
      select.value = selected;
    }
  });
}

function renderAdminStudents() {
  const query = adminElement("[data-admin-student-search]").value.trim().toLowerCase();
  const department = adminElement("[data-admin-student-department]").value;
  const status = adminElement("[data-admin-student-status]").value;
  const rows = adminStudents
    .filter((student) => !query || `${student.full_name} ${student.student_id}`.toLowerCase().includes(query))
    .filter((student) => !department || student.department === department)
    .filter((student) => !status || (status === "active" ? student.is_active : !student.is_active))
    .map((student) => {
      const details = adminNode("details", "admin-student-details");
      const summary = adminNode("summary", "", "View details");
      const detailCopy = adminNode("span", "", `Student ID: ${student.student_id} · Department: ${student.department} · Semester: ${student.current_semester || "Not set"}`);
      details.append(summary, detailCopy);
      const actions = adminNode("div", "admin-table-actions");
      actions.append(adminActionButton(student.is_active ? "Deactivate" : "Activate", () => updateStudentActiveState(student)));
      return [
        student.full_name,
        student.student_id,
        student.department,
        student.current_semester || "Not set",
        student.is_active ? "Active" : "Deactivated",
        details,
        actions
      ];
    });
  adminRenderTable(
    "[data-admin-students-state]",
    "[data-admin-students]",
    ["Student", "Student ID", "Department", "Semester", "Account", "Details", "Actions"],
    rows,
    "No student records match these filters."
  );
}

async function updateStudentActiveState(student) {
  const nextActiveState = !student.is_active;
  const action = nextActiveState ? "activate" : "deactivate";
  if (!window.confirm(`${action[0].toUpperCase()}${action.slice(1)} access for ${student.full_name}?`)) {
    return;
  }
  try {
    const { data, error } = await adminClient
      .from("profiles")
      .update({ is_active: nextActiveState })
      .eq("id", student.id)
      .select("id, is_active")
      .single();
    if (error || !data) {
      throw new Error("The student account status could not be updated.");
    }
    student.is_active = data.is_active;
    populateStudentOptions();
    populateStudentFilters();
    renderAdminStudents();
    renderAdminOverview();
    renderAdminReports();
    await reloadAdminAuditLog();
    setAdminStatus(
      "[data-admin-students-state]",
      `${student.full_name}'s application access is now ${data.is_active ? "active" : "deactivated"}.`,
      "success"
    );
    adminElement("[data-admin-students-state]").hidden = false;
  } catch (error) {
    setAdminStatus("[data-admin-students-state]", adminOperationError(error, "The student account status could not be updated."), "error");
    adminElement("[data-admin-students-state]").hidden = false;
  }
}

function renderAdminOverview() {
  const students = adminElement('[data-admin-metric="students"]');
  const departments = adminElement('[data-admin-metric="departments"]');
  const events = adminElement('[data-admin-metric="events"]');
  const pending = adminElement('[data-admin-metric="pending"]');
  const attendance = adminElement('[data-admin-metric="attendance"]');
  const completion = adminElement('[data-admin-metric="completion"]');
  const hasStudentError = adminLoadErrors.has("students");
  const hasEventError = adminLoadErrors.has("events");
  const hasAssignmentError = adminLoadErrors.has("assignments") || adminLoadErrors.has("submissions");
  const hasAttendanceError = adminLoadErrors.has("attendance");
  students.textContent = hasStudentError ? "Unavailable" : String(adminStudents.length);
  departments.textContent = hasStudentError
    ? "Unavailable"
    : String(new Set(adminStudents.map((student) => student.department).filter(Boolean)).size);
  events.textContent = hasEventError
    ? "Unavailable"
    : String(adminEvents.filter((eventRow) => new Date(eventRow.starts_at) > new Date()).length);

  const submittedAssignmentIds = new Set(adminSubmissions.map((submission) => submission.assignment_id));
  pending.textContent = hasAssignmentError
    ? "Unavailable"
    : String(adminAssignments.filter((assignment) => !submittedAssignmentIds.has(assignment.id)).length);
  completion.textContent = hasAssignmentError
    ? "Unavailable"
    : adminAssignments.length
      ? `${Math.round((adminAssignments.filter((assignment) => submittedAssignmentIds.has(assignment.id)).length / adminAssignments.length) * 100)}%`
      : "0%";

  const totalAttended = adminAttendance.reduce((sum, record) => sum + Number(record.attended_classes), 0);
  const totalClasses = adminAttendance.reduce((sum, record) => sum + Number(record.total_classes), 0);
  attendance.textContent = hasAttendanceError
    ? "Unavailable"
    : `${totalClasses ? Math.round((totalAttended / totalClasses) * 100) : 0}%`;

  const errors = [...adminLoadErrors];
  const state = adminElement("[data-admin-overview-state]");
  if (errors.length) {
    state.hidden = false;
    state.dataset.kind = "error";
    state.textContent = `Some overview data could not be loaded: ${errors.join(", ")}. Reload after checking the database setup.`;
  } else {
    state.hidden = true;
  }
}

function renderAdminReports() {
  const state = adminElement("[data-admin-reports-state]");
  if (!window.Chart) {
    state.hidden = false;
    state.dataset.kind = "error";
    state.textContent = "Charts could not load. Check the Chart.js CDN connection and reload.";
    return;
  }

  const studentsById = new Map(adminStudents.map((student) => [student.id, student]));
  const departments = [...new Set(adminStudents.map((student) => student.department).filter(Boolean))].sort();
  const studentCounts = departments.map((department) =>
    adminStudents.filter((student) => student.department === department).length
  );
  const attendanceTotals = new Map(departments.map((department) => [department, { attended: 0, total: 0 }]));
  adminAttendance.forEach((record) => {
    const department = studentsById.get(record.user_id)?.department;
    if (department && attendanceTotals.has(department)) {
      const total = attendanceTotals.get(department);
      total.attended += Number(record.attended_classes);
      total.total += Number(record.total_classes);
    }
  });
  const attendanceRates = departments.map((department) => {
    const total = attendanceTotals.get(department);
    return total.total ? Math.round((total.attended / total.total) * 100) : 0;
  });
  const submittedIds = new Set(adminSubmissions.map((submission) => submission.assignment_id));
  const completedAssignments = adminAssignments.filter((assignment) => submittedIds.has(assignment.id)).length;
  const eventCounts = adminEvents.map((eventRow) => ({
    title: eventRow.title,
    count: adminEventRegistrations.filter((registration) =>
      registration.event_id === eventRow.id && registration.status !== "cancelled"
    ).length
  })).sort((left, right) => right.count - left.count).slice(0, 6);

  const chartDefinitions = [
    {
      key: "students",
      type: "bar",
      labels: departments,
      values: studentCounts,
      label: "Registered students",
      color: "#7869df",
      unavailable: adminLoadErrors.has("students")
    },
    {
      key: "attendance",
      type: "bar",
      labels: departments,
      values: attendanceRates,
      label: "Attendance",
      color: "#42a982",
      unavailable: adminLoadErrors.has("students") || adminLoadErrors.has("attendance")
    },
    {
      key: "assignments",
      type: "doughnut",
      labels: ["Submitted", "Pending"],
      values: [completedAssignments, Math.max(0, adminAssignments.length - completedAssignments)],
      label: "Assignments",
      colors: ["#42a982", "#e7e9f1"],
      unavailable: adminLoadErrors.has("assignments") || adminLoadErrors.has("submissions")
    },
    {
      key: "events",
      type: "bar",
      labels: eventCounts.map((eventRow) => eventRow.title),
      values: eventCounts.map((eventRow) => eventRow.count),
      label: "Registrations",
      color: "#4b8fd0",
      unavailable: adminLoadErrors.has("events") || adminLoadErrors.has("registrations")
    }
  ];

  const failures = [];
  chartDefinitions.forEach((definition) => {
    const canvas = adminElement(`[data-admin-chart="${definition.key}"]`);
    const previousChart = adminCharts.get(definition.key);
    if (previousChart) {
      previousChart.destroy();
    }
    if (definition.unavailable) {
      canvas.hidden = true;
      failures.push(definition.key);
      return;
    }
    canvas.hidden = false;
    adminCharts.set(definition.key, new window.Chart(canvas, {
      type: definition.type,
      data: {
        labels: definition.labels.length ? definition.labels : ["No records"],
        datasets: [{
          label: definition.label,
          data: definition.values.length ? definition.values : [0],
          backgroundColor: definition.colors || definition.color,
          borderRadius: definition.type === "bar" ? 6 : 0,
          borderWidth: 0
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: definition.type === "doughnut", position: "bottom" } },
        scales: definition.type === "bar" ? {
          y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: "#edf0f5" } },
          x: { grid: { display: false } }
        } : undefined
      }
    }));
  });

  if (failures.length) {
    state.hidden = false;
    state.dataset.kind = "error";
    state.textContent = `Some reports are unavailable because required data failed to load: ${failures.join(", ")}.`;
  } else {
    state.hidden = true;
  }
}

function renderAdminAttendance() {
  const studentId = adminElement("[data-admin-attendance-filter-student]").value;
  const query = adminElement("[data-admin-attendance-filter-subject]").value.trim().toLowerCase();
  const studentsById = new Map(adminStudents.map((student) => [student.id, student]));
  const rows = adminAttendance
    .filter((record) => !studentId || record.user_id === studentId)
    .filter((record) => !query || `${record.course_code} ${record.subject_name}`.toLowerCase().includes(query))
    .map((record) => {
      const student = studentsById.get(record.user_id);
      const percentage = record.total_classes
        ? `${Math.round((record.attended_classes / record.total_classes) * 100)}%`
        : "0%";
      const actions = adminNode("div", "admin-table-actions");
      actions.append(adminActionButton("Edit", () => beginAttendanceEdit(record)));
      return [
        student ? student.full_name : "Student unavailable",
        record.course_code,
        record.subject_name,
        `${record.attended_classes} / ${record.total_classes}`,
        percentage,
        actions
      ];
    });
  adminRenderTable(
    "[data-admin-attendance-state]",
    "[data-admin-attendance]",
    ["Student", "Course code", "Subject", "Classes", "Attendance", "Actions"],
    rows,
    "No attendance records match these filters."
  );
}

function beginAttendanceEdit(record) {
  const form = adminElement("[data-admin-attendance-form]");
  form.elements.namedItem("id").value = record.id;
  form.elements.namedItem("user_id").value = record.user_id;
  form.elements.namedItem("course_code").value = record.course_code;
  form.elements.namedItem("subject_name").value = record.subject_name;
  form.elements.namedItem("attended_classes").value = record.attended_classes;
  form.elements.namedItem("total_classes").value = record.total_classes;
  adminElement("[data-admin-attendance-submit]").textContent = "Update attendance";
  adminElement("[data-admin-attendance-cancel]").hidden = false;
  form.scrollIntoView({ behavior: "smooth", block: "center" });
}

function resetAttendanceForm() {
  const form = adminElement("[data-admin-attendance-form]");
  form.reset();
  form.elements.namedItem("id").value = "";
  adminElement("[data-admin-attendance-submit]").textContent = "Save attendance";
  adminElement("[data-admin-attendance-cancel]").hidden = true;
  adminElement("[data-admin-attendance-status]").textContent = "";
}

function renderAdminAssignments() {
  const studentsById = new Map(adminStudents.map((student) => [student.id, student]));
  const submittedIds = new Set(adminSubmissions.map((submission) => submission.assignment_id));
  const rows = adminAssignments.map((assignment) => [
    assignment.title,
    studentsById.get(assignment.user_id)?.full_name || "Student unavailable",
    assignment.subject_name,
    assignment.faculty_name || "—",
    adminFormatDate(assignment.due_at),
    submittedIds.has(assignment.id) ? "Submitted" : "Pending"
  ]);
  adminRenderTable(
    "[data-admin-assignments-state]",
    "[data-admin-assignments]",
    ["Assignment", "Student", "Subject", "Faculty", "Due", "Status"],
    rows,
    "No assignments have been created."
  );
}

function renderAdminSchedule() {
  const studentId = adminElement("[data-admin-schedule-filter-student]").value;
  const query = adminElement("[data-admin-schedule-filter-subject]").value.trim().toLowerCase();
  const studentsById = new Map(adminStudents.map((student) => [student.id, student]));
  const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const rows = adminSchedule
    .filter((record) => !studentId || record.user_id === studentId)
    .filter((record) => !query || `${record.subject_name} ${record.faculty_name} ${record.classroom}`.toLowerCase().includes(query))
    .map((record) => {
      const actions = adminNode("div", "admin-table-actions");
      actions.append(
        adminActionButton("Edit", () => beginScheduleEdit(record)),
        adminActionButton("Delete", () => deleteScheduleRecord(record))
      );
      return [
        studentsById.get(record.user_id)?.full_name || "Student unavailable",
        weekdays[record.weekday] || "Unknown",
        record.subject_name,
        record.faculty_name,
        record.classroom,
        `${String(record.start_time).slice(0, 5)}–${String(record.end_time).slice(0, 5)}`,
        actions
      ];
    });
  adminRenderTable(
    "[data-admin-schedule-state]",
    "[data-admin-schedule]",
    ["Student", "Day", "Subject", "Faculty", "Room", "Time", "Actions"],
    rows,
    "No timetable records match these filters."
  );
}

function beginScheduleEdit(record) {
  const form = adminElement("[data-admin-schedule-form]");
  form.elements.namedItem("id").value = record.id;
  form.elements.namedItem("user_id").value = record.user_id;
  form.elements.namedItem("weekday").value = String(record.weekday);
  form.elements.namedItem("subject_name").value = record.subject_name;
  form.elements.namedItem("faculty_name").value = record.faculty_name;
  form.elements.namedItem("classroom").value = record.classroom;
  form.elements.namedItem("start_time").value = String(record.start_time).slice(0, 5);
  form.elements.namedItem("end_time").value = String(record.end_time).slice(0, 5);
  adminElement("[data-admin-schedule-submit]").textContent = "Update class";
  adminElement("[data-admin-schedule-cancel]").hidden = false;
  form.scrollIntoView({ behavior: "smooth", block: "center" });
}

function resetScheduleForm() {
  const form = adminElement("[data-admin-schedule-form]");
  form.reset();
  form.elements.namedItem("id").value = "";
  adminElement("[data-admin-schedule-submit]").textContent = "Save class";
  adminElement("[data-admin-schedule-cancel]").hidden = true;
  adminElement("[data-admin-schedule-status]").textContent = "";
}

async function deleteScheduleRecord(record) {
  if (!window.confirm(`Delete ${record.subject_name} from this timetable?`)) {
    return;
  }
  try {
    const { error } = await adminClient.from("class_schedule").delete().eq("id", record.id);
    if (error) {
      throw new Error("The timetable record could not be deleted.");
    }
    adminSchedule = adminSchedule.filter((row) => row.id !== record.id);
    renderAdminSchedule();
    setAdminStatus("[data-admin-schedule-status]", "Timetable class deleted.", "success");
    await reloadAdminAuditLog();
  } catch (error) {
    setAdminStatus("[data-admin-schedule-status]", adminOperationError(error, "The timetable record could not be deleted."), "error");
  }
}

function renderAdminAuditLog() {
  const studentsById = new Map(adminStudents.map((student) => [student.id, student]));
  const rows = adminAuditLog.map((entry) => [
    `${entry.operation} · ${entry.entity_table.replace(/_/g, " ")}`,
    entry.entity_id ? entry.entity_id.slice(0, 8) : "Record unavailable",
    studentsById.get(entry.actor_id)?.full_name || (entry.actor_id === adminUserId ? "You" : "Administrator"),
    adminFormatDate(entry.occurred_at)
  ]);
  adminRenderTable(
    "[data-admin-audit-state]",
    "[data-admin-audit]",
    ["Action", "Record", "Administrator", "When"],
    rows,
    "No administrator actions have been recorded yet."
  );
}

function populateStudentOptions() {
  const assignmentSelect = adminElement('[data-admin-assignment-form] select[name="user_id"]');
  const activeStudents = activeAdminStudents();
  populateStudentSelect(assignmentSelect, activeStudents);
  adminElement('[data-admin-assignment-form] button[type="submit"]').disabled = activeStudents.length === 0;
  [adminElement("[data-admin-attendance-student]"), adminElement("[data-admin-schedule-student]")].forEach((select) => {
    populateStudentSelect(select, adminStudents);
  });
  if (!activeStudents.length) {
    setAdminStatus("[data-admin-assignment-status]", "No student profiles are available to assign work to.", "error");
  }
}

function populateAnnouncementDepartments() {
  const select = adminElement("[data-admin-announcement-department]");
  const selected = select.value;
  select.replaceChildren(new Option("All campus", ""));
  [...new Set(adminStudents.map((student) => student.department).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right))
    .forEach((department) => select.append(new Option(department, department)));
  if ([...select.options].some((option) => option.value === selected)) {
    select.value = selected;
  }
}

function announcementAudience(row) {
  return row.department || "All campus";
}

function renderAdminAnnouncements() {
  const list = adminElement("[data-admin-announcements]");
  if (!adminSetListState(
    "[data-admin-announcements-state]",
    "[data-admin-announcements]",
    adminAnnouncements,
    "No announcements have been published."
  )) {
    return;
  }

  adminAnnouncements.forEach((announcement) => {
    const card = adminNode("article", "admin-content-card");
    const heading = adminNode("div", "admin-content-heading");
    const copy = adminNode("div", "admin-content-copy");
    copy.append(
      adminNode("strong", "", announcement.title),
      adminNode("span", "", `${announcementAudience(announcement)} · ${adminFormatDate(announcement.published_at)}${announcement.is_important ? " · Important" : ""}`)
    );
    heading.append(
      copy,
      adminNode("span", `admin-record-badge${announcement.is_important ? " is-important" : ""}`, announcement.is_important ? "Important" : "Standard")
    );
    const body = adminNode("p", "admin-content-description", announcement.body);
    const actions = adminNode("div", "admin-content-actions");
    actions.append(
      adminActionButton("Edit", () => beginAnnouncementEdit(announcement)),
      adminActionButton("Delete", () => deleteAnnouncement(announcement))
    );
    card.append(heading, body, actions);
    list.append(card);
  });
}

function beginAnnouncementEdit(announcement) {
  const form = adminElement("[data-admin-announcement-form]");
  const departmentSelect = form.elements.namedItem("department");
  if (announcement.department && ![...departmentSelect.options].some((option) => option.value === announcement.department)) {
    departmentSelect.append(new Option(announcement.department, announcement.department));
  }
  form.elements.namedItem("id").value = announcement.id;
  form.elements.namedItem("title").value = announcement.title;
  departmentSelect.value = announcement.department || "";
  form.elements.namedItem("body").value = announcement.body;
  form.elements.namedItem("published_at").value = adminToLocalDateTime(announcement.published_at);
  form.elements.namedItem("is_important").checked = Boolean(announcement.is_important);
  adminElement("[data-admin-announcement-submit-label]").textContent = "Save announcement";
  adminElement("[data-admin-announcement-cancel]").hidden = false;
  form.scrollIntoView({ behavior: "smooth", block: "center" });
}

function resetAnnouncementForm() {
  const form = adminElement("[data-admin-announcement-form]");
  form.reset();
  form.elements.namedItem("id").value = "";
  adminElement("[data-admin-announcement-submit-label]").textContent = "Publish announcement";
  adminElement("[data-admin-announcement-cancel]").hidden = true;
  adminElement("[data-admin-announcement-status]").textContent = "";
}

async function deleteAnnouncement(announcement) {
  if (!window.confirm(`Delete the announcement "${announcement.title}"?`)) {
    return;
  }
  try {
    const { error } = await adminClient
      .from("announcements")
      .delete()
      .eq("id", announcement.id);
    if (error) {
      throw new Error("The announcement could not be deleted.");
    }
    adminAnnouncements = adminAnnouncements.filter((row) => row.id !== announcement.id);
    renderAdminAnnouncements();
    await reloadAdminAuditLog();
  } catch (error) {
    setAdminStatus("[data-admin-announcement-status]", adminOperationError(error, "The announcement could not be deleted."), "error");
  }
}

function renderAdminEvents() {
  const list = adminElement("[data-admin-events]");
  populateRegistrationEventFilter();
  if (!adminSetListState(
    "[data-admin-events-state]",
    "[data-admin-events]",
    adminEvents,
    "No campus events have been created."
  )) {
    return;
  }

  adminEvents.forEach((eventRow) => {
    const card = adminNode("article", "admin-content-card");
    const heading = adminNode("div", "admin-content-heading");
    const copy = adminNode("div", "admin-content-copy");
    copy.append(
      adminNode("strong", "", eventRow.title),
      adminNode("span", "", `${eventRow.category} · ${adminFormatDate(eventRow.starts_at)} · ${eventRow.venue}`)
    );
    heading.append(
      copy,
      adminNode("span", `admin-record-badge${eventRow.registration_open ? "" : " is-closed"}`, eventRow.registration_open ? "Registration open" : "Registration closed")
    );
    const actions = adminNode("div", "admin-content-actions");
    actions.append(
      adminActionButton("Edit", () => beginEventEdit(eventRow)),
      adminActionButton("View registrations", () => {
        adminElement("[data-admin-registration-filter]").value = eventRow.id;
        renderAdminRegistrations();
        adminElement("#admin-event-registrations").scrollIntoView({ behavior: "smooth", block: "start" });
      }),
      adminActionButton("Delete", () => deleteEvent(eventRow))
    );
    card.append(heading, adminNode("p", "admin-content-description", eventRow.description), actions);
    list.append(card);
  });
}

function beginEventEdit(eventRow) {
  const form = adminElement("[data-admin-event-form]");
  form.elements.namedItem("id").value = eventRow.id;
  form.elements.namedItem("title").value = eventRow.title;
  form.elements.namedItem("category").value = eventRow.category;
  form.elements.namedItem("starts_at").value = adminToLocalDateTime(eventRow.starts_at);
  form.elements.namedItem("venue").value = eventRow.venue;
  form.elements.namedItem("registration_deadline").value = eventRow.registration_deadline
    ? adminToLocalDateTime(eventRow.registration_deadline)
    : "";
  form.elements.namedItem("description").value = eventRow.description;
  form.elements.namedItem("registration_open").checked = Boolean(eventRow.registration_open);
  adminElement("[data-admin-event-submit-label]").textContent = "Save event";
  adminElement("[data-admin-event-cancel]").hidden = false;
  form.scrollIntoView({ behavior: "smooth", block: "center" });
}

function resetEventForm() {
  const form = adminElement("[data-admin-event-form]");
  form.reset();
  form.elements.namedItem("id").value = "";
  adminElement("[data-admin-event-submit-label]").textContent = "Create event";
  adminElement("[data-admin-event-cancel]").hidden = true;
  adminElement("[data-admin-event-status]").textContent = "";
}

async function deleteEvent(eventRow) {
  if (!window.confirm(`Delete "${eventRow.title}" and its registrations?`)) {
    return;
  }
  try {
    const { error } = await adminClient
      .from("campus_events")
      .delete()
      .eq("id", eventRow.id);
    if (error) {
      throw new Error("The event could not be deleted.");
    }
    adminEvents = adminEvents.filter((row) => row.id !== eventRow.id);
    adminEventRegistrations = adminEventRegistrations.filter((row) => row.event_id !== eventRow.id);
    renderAdminEvents();
    renderAdminRegistrations();
    renderAdminOverview();
    renderAdminReports();
    await reloadAdminAuditLog();
  } catch (error) {
    setAdminStatus("[data-admin-event-status]", adminOperationError(error, "The event could not be deleted."), "error");
  }
}

function populateRegistrationEventFilter() {
  const select = adminElement("[data-admin-registration-filter]");
  if (!select) {
    return;
  }
  const selected = select.value;
  select.replaceChildren(new Option("All events", ""));
  adminEvents.forEach((eventRow) => select.append(new Option(eventRow.title, eventRow.id)));
  if ([...select.options].some((option) => option.value === selected)) {
    select.value = selected;
  }
}

function renderAdminRegistrations() {
  const list = adminElement("[data-admin-registrations]");
  const selectedEvent = adminElement("[data-admin-registration-filter]").value;
  const rows = selectedEvent
    ? adminEventRegistrations.filter((row) => row.event_id === selectedEvent)
    : adminEventRegistrations;
  if (!adminSetListState(
    "[data-admin-registrations-state]",
    "[data-admin-registrations]",
    rows,
    selectedEvent ? "No registrations for this event." : "There are no event registrations yet."
  )) {
    return;
  }

  const studentsById = new Map(adminStudents.map((student) => [student.id, student]));
  const eventsById = new Map(adminEvents.map((eventRow) => [eventRow.id, eventRow]));
  rows.forEach((registration) => {
    const student = studentsById.get(registration.user_id);
    const eventRow = eventsById.get(registration.event_id);
    const card = adminNode("article", "admin-registration-card");
    const copy = adminNode("div", "admin-content-copy");
    copy.append(
      adminNode("strong", "", eventRow ? eventRow.title : "Deleted event"),
      adminNode("span", "", `${student ? student.full_name : "Student"} · ${student ? student.student_id : "ID unavailable"} · ${student ? student.department : "Department unavailable"}`),
      adminNode("span", "", `Registered ${adminFormatDate(registration.registered_at)}${eventRow ? ` · Event ${adminFormatDate(eventRow.starts_at)}` : ""}`)
    );
    const actions = adminNode("div", "admin-content-actions");
    actions.append(adminNode("span", `event-registration-status is-${registration.status}`, registration.status));
    if (registration.status === "registered") {
      actions.append(
        adminActionButton("Mark attended", () => updateAdminRegistration(registration, "attended")),
        adminActionButton("Cancel registration", () => updateAdminRegistration(registration, "cancelled"))
      );
    }
    card.append(copy, actions);
    list.append(card);
  });
}

async function updateAdminRegistration(registration, status) {
  try {
    const { data, error } = await adminClient
      .from("event_registrations")
      .update({ status })
      .eq("id", registration.id)
      .select("id, event_id, user_id, status, registered_at")
      .single();
    if (error) {
      throw new Error("The registration status could not be updated.");
    }
    const index = adminEventRegistrations.findIndex((row) => row.id === registration.id);
    if (index >= 0) {
      adminEventRegistrations[index] = data;
    }
    renderAdminRegistrations();
    renderAdminReports();
    await reloadAdminAuditLog();
  } catch (error) {
    const state = adminElement("[data-admin-registrations-state]");
    state.hidden = false;
    state.dataset.kind = "error";
    state.textContent = adminOperationError(error, "The registration status could not be updated.");
  }
}

function renderAdminSubmissions() {
  const state = adminElement("[data-admin-submissions-state]");
  const list = adminElement("[data-admin-submissions]");
  list.replaceChildren();

  if (!adminSubmissions.length) {
    state.hidden = false;
    state.dataset.kind = "empty";
    state.textContent = "No assignment files have been submitted yet.";
    list.hidden = true;
    return;
  }

  state.hidden = true;
  list.hidden = false;
  const studentsById = new Map(adminStudents.map((student) => [student.id, student]));
  const assignmentsById = new Map(adminAssignments.map((assignment) => [assignment.id, assignment]));

  adminSubmissions.forEach((submission) => {
    const student = studentsById.get(submission.user_id);
    const assignment = assignmentsById.get(submission.assignment_id);
    const card = adminNode("article", "admin-submission-card");
    const heading = adminNode("div", "admin-submission-heading");
    const info = adminNode("div", "admin-submission-info");
    info.append(
      adminNode("strong", "", assignment ? assignment.title : "Assignment no longer available"),
      adminNode("span", "", `${student ? student.full_name : "Student"} · ${student ? student.student_id : "ID unavailable"}`)
    );
    heading.append(
      info,
      adminNode("span", `assignment-status is-${submission.status}`, submission.status === "reviewed" ? "Reviewed" : "Submitted")
    );
    const fileDetails = adminNode("p", "admin-submission-file", `${submission.file_name} · ${adminFormatSize(Number(submission.file_size))} · ${adminFormatDate(submission.submitted_at)}`);
    const downloadStatus = adminNode("span", "admin-action-status");
    downloadStatus.setAttribute("role", "status");
    downloadStatus.setAttribute("aria-live", "polite");
    const download = adminNode("button", "small-action-button", "Download privately");
    download.type = "button";
    download.addEventListener("click", async () => {
      download.disabled = true;
      downloadStatus.textContent = "Preparing a secure download…";
      try {
        const { data, error } = await adminClient
          .storage
          .from("campusflow-submissions")
          .createSignedUrl(submission.storage_path, 60, { download: submission.file_name });
        if (error) {
          throw new Error("This private file could not be downloaded.");
        }
        const link = adminNode("a");
        link.href = data.signedUrl;
        link.download = submission.file_name;
        link.rel = "noopener";
        document.body.append(link);
        link.click();
        link.remove();
        downloadStatus.textContent = "Secure download started.";
      } catch (error) {
        downloadStatus.textContent = adminOperationError(error, "The secure download could not be prepared.");
      } finally {
        download.disabled = false;
      }
    });

    const reviewForm = adminNode("form", "admin-review-form");
    const feedbackLabel = adminNode("label", "", "Review feedback");
    const feedback = adminNode("textarea");
    feedback.name = "review_feedback";
    feedback.maxLength = 4000;
    feedback.rows = 2;
    feedback.value = submission.review_feedback || "";
    feedbackLabel.append(feedback);
    const reviewStatus = adminNode("p", "admin-action-status");
    reviewStatus.setAttribute("role", "status");
    reviewStatus.setAttribute("aria-live", "polite");
    const reviewButton = adminNode("button", "small-action-button", submission.status === "reviewed" ? "Update review" : "Mark reviewed");
    reviewButton.type = "submit";
    reviewForm.append(feedbackLabel, reviewButton, reviewStatus);
    reviewForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      reviewButton.disabled = true;
      reviewStatus.textContent = "Saving review…";
      try {
        const { error } = await adminClient
          .from("assignment_submissions")
          .update({
            status: "reviewed",
            review_feedback: feedback.value.trim() || null,
            reviewed_at: new Date().toISOString()
          })
          .eq("id", submission.id);
        if (error) {
          throw new Error("The review could not be saved. Check your connection and try again.");
        }
        submission.status = "reviewed";
        submission.review_feedback = feedback.value.trim() || null;
        submission.reviewed_at = new Date().toISOString();
        renderAdminSubmissions();
        renderAdminOverview();
        renderAdminReports();
        await reloadAdminAuditLog();
      } catch (error) {
        reviewStatus.textContent = adminOperationError(error, "The review could not be saved. Check your connection and try again.");
        reviewButton.disabled = false;
      }
    });

    card.append(heading, fileDetails, download, downloadStatus, reviewForm);
    list.append(card);
  });
}

async function loadAdminWorkspace() {
  adminLoadErrors.clear();
  const [
    studentsResult,
    assignmentsResult,
    submissionsResult,
    attendanceResult,
    scheduleResult,
    announcementsResult,
    eventsResult,
    registrationsResult,
    auditResult
  ] = await Promise.all([
    adminClient
      .from("profiles")
      .select("id, full_name, student_id, department, current_semester, is_active, role")
      .eq("role", "student")
      .order("full_name")
      .limit(1000),
    adminClient
      .from("student_assignments")
      .select("id, user_id, title, description, subject_name, due_at, faculty_name, status, created_at")
      .order("created_at", { ascending: false })
      .limit(1000),
    adminClient
      .from("assignment_submissions")
      .select("id, assignment_id, user_id, storage_path, file_name, file_size, status, review_feedback, submitted_at, reviewed_at")
      .order("submitted_at", { ascending: false })
      .limit(1000),
    adminClient
      .from("course_attendance")
      .select("id, user_id, course_code, subject_name, attended_classes, total_classes, updated_at")
      .order("subject_name")
      .limit(2000),
    adminClient
      .from("class_schedule")
      .select("id, user_id, weekday, subject_name, faculty_name, classroom, start_time, end_time")
      .order("weekday")
      .order("start_time")
      .limit(2000),
    adminClient
      .from("announcements")
      .select("id, title, body, department, is_important, published_at, created_at")
      .order("published_at", { ascending: false })
      .limit(500),
    adminClient
      .from("campus_events")
      .select("id, title, description, starts_at, venue, category, registration_open, registration_deadline, created_at, updated_at")
      .order("starts_at", { ascending: false })
      .limit(500),
    adminClient
      .from("event_registrations")
      .select("id, event_id, user_id, status, registered_at")
      .order("registered_at", { ascending: false })
      .limit(1000),
    adminClient
      .from("admin_audit_log")
      .select("id, actor_id, entity_table, entity_id, operation, occurred_at")
      .order("occurred_at", { ascending: false })
      .limit(100)
  ]);

  if (studentsResult.error) {
    adminLoadErrors.add("students");
    adminStudents = [];
    setAdminStatus("[data-admin-assignment-status]", "Student accounts could not be loaded. Check the database policies.", "error");
    const state = adminElement("[data-admin-students-state]");
    state.hidden = false;
    state.dataset.kind = "error";
    state.textContent = "Student accounts could not be loaded. Check administrator profile permissions.";
  } else {
    adminStudents = studentsResult.data || [];
    populateStudentOptions();
    populateStudentFilters();
    populateAnnouncementDepartments();
    renderAdminStudents();
  }

  if (assignmentsResult.error) {
    adminLoadErrors.add("assignments");
    adminAssignments = [];
    const state = adminElement("[data-admin-assignments-state]");
    state.hidden = false;
    state.dataset.kind = "error";
    state.textContent = "Assignment records could not be loaded. Check the database setup and try again.";
  } else {
    adminAssignments = assignmentsResult.data || [];
    renderAdminAssignments();
  }

  if (submissionsResult.error) {
    adminLoadErrors.add("submissions");
    adminSubmissions = [];
    const state = adminElement("[data-admin-submissions-state]");
    state.hidden = false;
    state.dataset.kind = "error";
    state.textContent = "Submissions could not be loaded. Check the database setup and try again.";
  } else {
    adminSubmissions = submissionsResult.data || [];
    renderAdminSubmissions();
  }

  if (attendanceResult.error) {
    adminLoadErrors.add("attendance");
    adminAttendance = [];
    const state = adminElement("[data-admin-attendance-state]");
    state.hidden = false;
    state.dataset.kind = "error";
    state.textContent = "Attendance records could not be loaded. Check the database setup and try again.";
  } else {
    adminAttendance = attendanceResult.data || [];
    renderAdminAttendance();
  }

  if (scheduleResult.error) {
    adminSchedule = [];
    const state = adminElement("[data-admin-schedule-state]");
    state.hidden = false;
    state.dataset.kind = "error";
    state.textContent = "Timetable records could not be loaded. Check the database setup and try again.";
  } else {
    adminSchedule = scheduleResult.data || [];
    renderAdminSchedule();
  }

  if (announcementsResult.error) {
    const state = adminElement("[data-admin-announcements-state]");
    state.hidden = false;
    state.dataset.kind = "error";
    state.textContent = "Announcements could not be loaded. Check the database setup and try again.";
  } else {
    adminAnnouncements = announcementsResult.data || [];
    renderAdminAnnouncements();
  }

  if (eventsResult.error) {
    adminLoadErrors.add("events");
    adminEvents = [];
    const state = adminElement("[data-admin-events-state]");
    state.hidden = false;
    state.dataset.kind = "error";
    state.textContent = "Events could not be loaded. Check the database setup and try again.";
  } else {
    adminEvents = eventsResult.data || [];
    renderAdminEvents();
  }

  if (registrationsResult.error) {
    adminLoadErrors.add("registrations");
    adminEventRegistrations = [];
    const state = adminElement("[data-admin-registrations-state]");
    state.hidden = false;
    state.dataset.kind = "error";
    state.textContent = "Event registrations could not be loaded. Check the database setup and try again.";
  } else {
    adminEventRegistrations = registrationsResult.data || [];
    renderAdminRegistrations();
  }

  if (auditResult.error) {
    adminAuditLog = [];
    const state = adminElement("[data-admin-audit-state]");
    state.hidden = false;
    state.dataset.kind = "error";
    state.textContent = "Administrative activity could not be loaded. Check audit-log permissions.";
  } else {
    adminAuditLog = auditResult.data || [];
    renderAdminAuditLog();
  }

  renderAdminOverview();
  renderAdminReports();
}

function configureAdminAssignmentForm() {
  const form = adminElement("[data-admin-assignment-form]");
  const submit = form.querySelector('button[type="submit"]');
  const label = adminElement("[data-admin-submit-label]", submit);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) {
      return;
    }

    const values = new FormData(form);
    const dueAt = new Date(String(values.get("due_at") || ""));
    if (Number.isNaN(dueAt.getTime())) {
      setAdminStatus("[data-admin-assignment-status]", "Enter a valid due date and time.", "error");
      return;
    }

    submit.disabled = true;
    label.textContent = "Creating…";
    setAdminStatus("[data-admin-assignment-status]", "Saving assignment…", "info");
    try {
      const { data, error } = await adminClient
        .from("student_assignments")
        .insert({
          user_id: String(values.get("user_id")),
          title: String(values.get("title") || "").trim(),
          description: String(values.get("description") || "").trim(),
          subject_name: String(values.get("subject_name") || "").trim(),
          faculty_name: String(values.get("faculty_name") || "").trim(),
          due_at: dueAt.toISOString(),
          status: "pending"
        })
        .select("id, user_id, title, description, subject_name, due_at, faculty_name, status, created_at")
        .single();
      if (error) {
        throw new Error("The assignment could not be created. Check your connection and try again.");
      }
      adminAssignments.unshift(data);
      renderAdminAssignments();
      renderAdminOverview();
      renderAdminReports();
      await reloadAdminAuditLog();
      form.reset();
      setAdminStatus("[data-admin-assignment-status]", "Assignment created for the selected student.", "success");
    } catch (error) {
      setAdminStatus("[data-admin-assignment-status]", adminOperationError(error, "The assignment could not be created. Check your connection and try again."), "error");
    } finally {
      submit.disabled = false;
      label.textContent = "Create assignment";
    }
  });
}

function configureAdminFilters() {
  adminElement("[data-admin-student-search]").addEventListener("input", renderAdminStudents);
  adminElement("[data-admin-student-department]").addEventListener("change", renderAdminStudents);
  adminElement("[data-admin-student-status]").addEventListener("change", renderAdminStudents);
  adminElement("[data-admin-attendance-filter-student]").addEventListener("change", renderAdminAttendance);
  adminElement("[data-admin-attendance-filter-subject]").addEventListener("input", renderAdminAttendance);
  adminElement("[data-admin-schedule-filter-student]").addEventListener("change", renderAdminSchedule);
  adminElement("[data-admin-schedule-filter-subject]").addEventListener("input", renderAdminSchedule);
}

function configureAttendanceForm() {
  const form = adminElement("[data-admin-attendance-form]");
  const submit = form.querySelector('button[type="submit"]');
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) {
      return;
    }

    const values = new FormData(form);
    const id = String(values.get("id") || "");
    const attended = Number(values.get("attended_classes"));
    const total = Number(values.get("total_classes"));
    if (!Number.isInteger(attended) || !Number.isInteger(total) || attended > total) {
      setAdminStatus("[data-admin-attendance-status]", "Enter whole class counts and ensure attended classes do not exceed total classes.", "error");
      return;
    }

    const row = {
      user_id: String(values.get("user_id") || ""),
      course_code: String(values.get("course_code") || "").trim(),
      subject_name: String(values.get("subject_name") || "").trim(),
      attended_classes: attended,
      total_classes: total,
      updated_at: new Date().toISOString()
    };
    submit.disabled = true;
    setAdminStatus("[data-admin-attendance-status]", id ? "Updating attendance…" : "Saving attendance…", "info");
    try {
      const request = id
        ? adminClient.from("course_attendance").update(row).eq("id", id)
        : adminClient.from("course_attendance").upsert(row, { onConflict: "user_id,course_code" });
      const { data, error } = await request
        .select("id, user_id, course_code, subject_name, attended_classes, total_classes, updated_at")
        .single();
      if (error || !data) {
        throw new Error("The attendance record could not be saved.");
      }
      const existingIndex = adminAttendance.findIndex((record) =>
        record.id === data.id || (record.user_id === data.user_id && record.course_code === data.course_code)
      );
      if (existingIndex >= 0) {
        adminAttendance[existingIndex] = data;
      } else {
        adminAttendance.push(data);
      }
      adminAttendance.sort((left, right) => left.subject_name.localeCompare(right.subject_name));
      resetAttendanceForm();
      renderAdminAttendance();
      renderAdminOverview();
      renderAdminReports();
      setAdminStatus("[data-admin-attendance-status]", "Attendance record saved.", "success");
      await reloadAdminAuditLog();
    } catch (error) {
      setAdminStatus("[data-admin-attendance-status]", adminOperationError(error, "The attendance record could not be saved."), "error");
    } finally {
      submit.disabled = false;
    }
  });
  adminElement("[data-admin-attendance-cancel]").addEventListener("click", resetAttendanceForm);
}

function configureScheduleForm() {
  const form = adminElement("[data-admin-schedule-form]");
  const submit = form.querySelector('button[type="submit"]');
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) {
      return;
    }

    const values = new FormData(form);
    const id = String(values.get("id") || "");
    const startTime = String(values.get("start_time") || "");
    const endTime = String(values.get("end_time") || "");
    if (endTime <= startTime) {
      setAdminStatus("[data-admin-schedule-status]", "The end time must be later than the start time.", "error");
      return;
    }

    const row = {
      user_id: String(values.get("user_id") || ""),
      weekday: Number(values.get("weekday")),
      subject_name: String(values.get("subject_name") || "").trim(),
      faculty_name: String(values.get("faculty_name") || "").trim(),
      classroom: String(values.get("classroom") || "").trim(),
      start_time: startTime,
      end_time: endTime
    };
    submit.disabled = true;
    setAdminStatus("[data-admin-schedule-status]", id ? "Updating class…" : "Saving class…", "info");
    try {
      const request = id
        ? adminClient.from("class_schedule").update(row).eq("id", id)
        : adminClient.from("class_schedule").insert(row);
      const { data, error } = await request
        .select("id, user_id, weekday, subject_name, faculty_name, classroom, start_time, end_time")
        .single();
      if (error || !data) {
        throw new Error("The timetable class could not be saved.");
      }
      const index = adminSchedule.findIndex((record) => record.id === data.id);
      if (index >= 0) {
        adminSchedule[index] = data;
      } else {
        adminSchedule.push(data);
      }
      adminSchedule.sort((left, right) =>
        left.weekday - right.weekday || String(left.start_time).localeCompare(String(right.start_time))
      );
      resetScheduleForm();
      renderAdminSchedule();
      setAdminStatus("[data-admin-schedule-status]", "Timetable class saved.", "success");
      await reloadAdminAuditLog();
    } catch (error) {
      setAdminStatus("[data-admin-schedule-status]", adminOperationError(error, "The timetable class could not be saved."), "error");
    } finally {
      submit.disabled = false;
    }
  });
  adminElement("[data-admin-schedule-cancel]").addEventListener("click", resetScheduleForm);
}

async function reloadAdminAuditLog() {
  const { data, error } = await adminClient
    .from("admin_audit_log")
    .select("id, actor_id, entity_table, entity_id, operation, occurred_at")
    .order("occurred_at", { ascending: false })
    .limit(100);
  if (error) {
    const state = adminElement("[data-admin-audit-state]");
    state.hidden = false;
    state.dataset.kind = "error";
    state.textContent = "The change succeeded, but the activity log could not be refreshed. Check audit-log permissions.";
    return;
  }
  adminAuditLog = data || [];
  renderAdminAuditLog();
}

function configureAnnouncementForm() {
  const form = adminElement("[data-admin-announcement-form]");
  const submit = form.querySelector('button[type="submit"]');
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) {
      return;
    }

    const values = new FormData(form);
    const id = String(values.get("id") || "");
    const publishedAtValue = String(values.get("published_at") || "");
    const publishedAt = publishedAtValue ? new Date(publishedAtValue) : new Date();
    if (Number.isNaN(publishedAt.getTime())) {
      setAdminStatus("[data-admin-announcement-status]", "Enter a valid publication date and time.", "error");
      return;
    }

    const row = {
      title: String(values.get("title") || "").trim(),
      body: String(values.get("body") || "").trim(),
      department: String(values.get("department") || "") || null,
      is_important: form.elements.namedItem("is_important").checked,
      published_at: publishedAt.toISOString()
    };
    submit.disabled = true;
    setAdminStatus("[data-admin-announcement-status]", id ? "Saving announcement…" : "Publishing announcement…", "info");
    try {
      const request = id
        ? adminClient.from("announcements").update(row).eq("id", id)
        : adminClient.from("announcements").insert({ ...row, created_by: adminUserId });
      const { data, error } = await request.select("id, title, body, department, is_important, published_at, created_at").single();
      if (error) {
        throw new Error("The announcement could not be saved.");
      }
      const index = adminAnnouncements.findIndex((announcement) => announcement.id === data.id);
      if (index >= 0) {
        adminAnnouncements[index] = data;
      } else {
        adminAnnouncements.unshift(data);
      }
      adminAnnouncements.sort((left, right) => new Date(right.published_at) - new Date(left.published_at));
      resetAnnouncementForm();
      setAdminStatus("[data-admin-announcement-status]", "Announcement saved.", "success");
      renderAdminAnnouncements();
      await reloadAdminAuditLog();
    } catch (error) {
      setAdminStatus("[data-admin-announcement-status]", adminOperationError(error, "The announcement could not be saved."), "error");
    } finally {
      submit.disabled = false;
    }
  });
  adminElement("[data-admin-announcement-cancel]").addEventListener("click", resetAnnouncementForm);
}

function configureEventForm() {
  const form = adminElement("[data-admin-event-form]");
  const submit = form.querySelector('button[type="submit"]');
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) {
      return;
    }

    const values = new FormData(form);
    const id = String(values.get("id") || "");
    const startsAt = new Date(String(values.get("starts_at") || ""));
    const deadlineValue = String(values.get("registration_deadline") || "");
    const registrationDeadline = deadlineValue ? new Date(deadlineValue) : null;
    if (Number.isNaN(startsAt.getTime()) || (!id && startsAt <= new Date())) {
      setAdminStatus("[data-admin-event-status]", "Choose a future event date and time.", "error");
      return;
    }
    if (registrationDeadline && (
      Number.isNaN(registrationDeadline.getTime())
      || registrationDeadline > startsAt
    )) {
      setAdminStatus("[data-admin-event-status]", "The registration deadline must be before the event starts.", "error");
      return;
    }

    const row = {
      title: String(values.get("title") || "").trim(),
      category: String(values.get("category") || "").trim(),
      starts_at: startsAt.toISOString(),
      venue: String(values.get("venue") || "").trim(),
      registration_deadline: registrationDeadline ? registrationDeadline.toISOString() : null,
      description: String(values.get("description") || "").trim(),
      registration_open: form.elements.namedItem("registration_open").checked,
      updated_at: new Date().toISOString()
    };
    submit.disabled = true;
    setAdminStatus("[data-admin-event-status]", id ? "Saving event…" : "Creating event…", "info");
    try {
      const request = id
        ? adminClient.from("campus_events").update(row).eq("id", id)
        : adminClient.from("campus_events").insert({ ...row, created_by: adminUserId });
      const { data, error } = await request
        .select("id, title, description, starts_at, venue, category, registration_open, registration_deadline, created_at, updated_at")
        .single();
      if (error) {
        throw new Error("The event could not be saved.");
      }
      const index = adminEvents.findIndex((eventRow) => eventRow.id === data.id);
      if (index >= 0) {
        adminEvents[index] = data;
      } else {
        adminEvents.push(data);
      }
      adminEvents.sort((left, right) => new Date(left.starts_at) - new Date(right.starts_at));
      resetEventForm();
      setAdminStatus("[data-admin-event-status]", "Event saved.", "success");
      renderAdminEvents();
      renderAdminRegistrations();
      renderAdminOverview();
      renderAdminReports();
      await reloadAdminAuditLog();
    } catch (error) {
      setAdminStatus("[data-admin-event-status]", adminOperationError(error, "The event could not be saved."), "error");
    } finally {
      submit.disabled = false;
    }
  });
  adminElement("[data-admin-event-cancel]").addEventListener("click", resetEventForm);
  adminElement("[data-admin-registration-filter]").addEventListener("change", renderAdminRegistrations);
}

if (adminAuth && adminAuth.ready) {
  configureAdminAssignmentForm();
  configureAdminFilters();
  configureAttendanceForm();
  configureScheduleForm();
  configureAnnouncementForm();
  configureEventForm();
  adminAuth.ready
    .then((context) => {
      if (!context || !adminAuth.client) {
        return null;
      }
      adminClient = adminAuth.client;
      adminUserId = context.user.id;
      return loadAdminWorkspace();
    })
    .catch((error) => {
      const state = adminElement("[data-admin-submissions-state]");
      state.hidden = false;
      state.dataset.kind = "error";
      state.textContent = adminOperationError(error, "Administrator tools could not be loaded. Reload to try again.");
    });
}
