"use strict";

const dashboardAuth = window.CampusFlowAuth;
let dashboardClient = null;
let studentUser = null;
let attendanceChart = null;
let taskRows = [];
let currentAssignments = [];
let currentSubmissions = [];
let currentExaminations = [];
let currentAnnouncements = [];
let currentEvents = [];
let currentEventRegistrations = [];
let currentNotifications = [];
let currentNotes = [];
let studentProfile = null;
let notificationSourcesFailed = false;
let notificationFilter = "all";
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const UPLOAD_BUCKETS = Object.freeze({
  submission: "campusflow-submissions",
  notes: "campusflow-study-materials"
});
const ALLOWED_FILE_TYPES = Object.freeze({
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  txt: "text/plain",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg"
});

function element(selector, root) {
  return (root || document).querySelector(selector);
}

function makeElement(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function localDateKey(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")
  ].join("-");
}

function formatDate(value, options) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Date not set";
  }
  return new Intl.DateTimeFormat(undefined, options || {
    month: "short",
    day: "numeric",
    year: "numeric"
  }).format(date);
}

function formatTime(value) {
  const parts = String(value || "").split(":");
  if (parts.length < 2) {
    return "Time not set";
  }

  const date = new Date();
  date.setHours(Number(parts[0]), Number(parts[1]), 0, 0);
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit"
  }).format(date);
}

function formatDateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Date and time not set";
  }
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(date);
}

function getFileExtension(fileName) {
  const separator = fileName.lastIndexOf(".");
  return separator < 0 ? "" : fileName.slice(separator + 1).toLowerCase();
}

function validateUploadFile(file) {
  if (!file) {
    return "Choose a file to upload.";
  }
  if (file.size < 1 || file.size > MAX_UPLOAD_BYTES) {
    return "Files must be between 1 byte and 10 MB.";
  }
  if (!file.name || file.name.length > 255) {
    return "File names must be between 1 and 255 characters.";
  }

  const extension = getFileExtension(file.name);
  if (!ALLOWED_FILE_TYPES[extension] || file.type.toLowerCase() !== ALLOWED_FILE_TYPES[extension]) {
    return "Use a matching PDF, DOCX, PPTX, XLSX, TXT, PNG or JPEG file.";
  }
  return "";
}

function formatFileSize(size) {
  if (size < 1024 * 1024) {
    return `${Math.max(1, Math.round(size / 1024))} KB`;
  }
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function operationErrorMessage(error, fallback) {
  return error instanceof Error && error.name === "Error" && error.message
    ? error.message
    : fallback;
}

function newStorageFileId() {
  if (!window.crypto || typeof window.crypto.randomUUID !== "function") {
    throw new Error("Secure file uploads require a browser with crypto.randomUUID support.");
  }
  return window.crypto.randomUUID();
}

async function insertUploadedRecord(bucketName, path, file, tableName, row) {
  const bucket = dashboardClient.storage.from(bucketName);
  const { error: uploadError } = await bucket.upload(path, file, {
    contentType: file.type,
    upsert: false
  });
  if (uploadError) {
    throw new Error("The file could not be uploaded. Check your connection and try again.");
  }

  try {
    const { data, error } = await dashboardClient
      .from(tableName)
      .insert(row)
      .select("*")
      .single();
    if (error) {
      throw new Error("The file uploaded, but its record could not be saved.");
    }
    return data;
  } catch (error) {
    const { error: cleanupError } = await bucket.remove([path]);
    if (cleanupError) {
      throw new Error("The upload could not be confirmed. Refresh before retrying; the file remains private.");
    }
    throw error;
  }
}

async function insertRecord(tableName, row) {
  const { data, error } = await dashboardClient
    .from(tableName)
    .insert(row)
    .select("*")
    .single();
  if (error) {
    throw new Error("The record could not be saved. Check your connection and try again.");
  }
  return data;
}

async function startSecureDownload(bucketName, path, fileName, statusElement) {
  statusElement.textContent = "Preparing a secure download…";
  try {
    const { data, error } = await dashboardClient
      .storage
      .from(bucketName)
      .createSignedUrl(path, 60, { download: fileName });
    if (error) {
      throw new Error("This file is not available to your account.");
    }

    const link = makeElement("a");
    link.href = data.signedUrl;
    link.download = fileName;
    link.rel = "noopener";
    document.body.append(link);
    link.click();
    link.remove();
    statusElement.textContent = "Secure download started.";
  } catch (error) {
    statusElement.textContent = operationErrorMessage(error, "The secure download could not be prepared.");
  }
}

function stateElement(selector, message, kind) {
  const state = element(selector);
  if (!state) {
    return;
  }
  state.textContent = message;
  state.dataset.kind = kind || "empty";
  state.hidden = false;
}

function hideState(selector) {
  const state = element(selector);
  if (state) {
    state.hidden = true;
  }
}

function setStat(name, value, caption) {
  const valueElement = element(`[data-stat="${name}"]`);
  const captionElement = element(`[data-stat-caption="${name}"]`);
  if (valueElement) {
    valueElement.textContent = value;
  }
  if (captionElement) {
    captionElement.textContent = caption;
  }
}

function setStatError(name) {
  setStat(name, "—", "Couldn't load this statistic.");
}

function updateProfileDetails(profile) {
  document.querySelectorAll("[data-auth-student-id]").forEach((node) => {
    node.textContent = profile.student_id || "Not set";
  });
  document.querySelectorAll("[data-auth-department]").forEach((node) => {
    node.textContent = profile.department || "Not set";
  });
  document.querySelectorAll("[data-auth-semester]").forEach((node) => {
    node.textContent = profile.current_semester || "Not set";
  });

  const initial = (profile.full_name || "S").trim().slice(0, 1).toLocaleUpperCase();
  document.querySelectorAll("[data-profile-avatar]").forEach((node) => {
    node.textContent = initial || "S";
  });
}

function renderAttendance(rows) {
  const stateSelector = "[data-attendance-state]";
  const list = element("[data-attendance-subjects]");
  const warnings = element("[data-low-attendance]");
  const chartWrap = element("[data-attendance-chart-wrap]");
  const summaryValue = element("[data-attendance-overall]");
  const summary = element("[data-attendance-summary]");

  list.replaceChildren();
  warnings.replaceChildren();
  warnings.hidden = true;
  chartWrap.hidden = true;
  if (attendanceChart) {
    attendanceChart.destroy();
    attendanceChart = null;
  }

  if (!rows.length) {
    stateElement(stateSelector, "No attendance records have been added to your account yet.", "empty");
    summaryValue.textContent = "—";
    summary.textContent = "No attendance records yet";
    setStat("attendance", "—", "No attendance records yet");
    return;
  }

  const validRows = rows.filter((row) => Number(row.total_classes) > 0);
  if (!validRows.length) {
    stateElement(stateSelector, "Your subjects are listed, but class attendance has not been recorded yet.", "empty");
    rows.forEach((row) => {
      const item = makeElement("div", "attendance-subject-row");
      const copy = makeElement("div", "attendance-subject-copy");
      copy.append(makeElement("span", "", row.subject_name), makeElement("strong", "", "No classes recorded"));
      item.append(copy);
      list.append(item);
    });
    summaryValue.textContent = "—";
    summary.textContent = "No classes recorded";
    setStat("attendance", "—", "No classes recorded");
    return;
  }

  const attendedTotal = validRows.reduce((total, row) => total + Number(row.attended_classes), 0);
  const classTotal = validRows.reduce((total, row) => total + Number(row.total_classes), 0);
  const overall = Math.round((attendedTotal / classTotal) * 100);
  const threshold = 75;
  summaryValue.textContent = `${overall}%`;
  summary.textContent = `Across ${validRows.length} subject${validRows.length === 1 ? "" : "s"}`;
  setStat("attendance", `${overall}%`, `${attendedTotal} of ${classTotal} classes attended`);
  hideState(stateSelector);

  validRows.forEach((row) => {
    const percent = Math.round((Number(row.attended_classes) / Number(row.total_classes)) * 100);
    const item = makeElement("div", `attendance-subject-row${percent < threshold ? " is-low" : ""}`);
    const copy = makeElement("div", "attendance-subject-copy");
    copy.append(
      makeElement("span", "", row.subject_name),
      makeElement("strong", "", `${percent}%`)
    );
    const track = makeElement("div", "subject-progress");
    track.setAttribute("role", "progressbar");
    track.setAttribute("aria-label", `${row.subject_name} attendance`);
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "100");
    track.setAttribute("aria-valuenow", String(percent));
    const fill = makeElement("span");
    fill.style.width = `${percent}%`;
    track.append(fill);
    item.append(copy, track);
    list.append(item);

    if (percent < threshold) {
      const warning = makeElement("li");
      const icon = makeElement("span", "warning-symbol", "!");
      const message = makeElement("span", "", `${row.subject_name}: ${percent}% attendance, below the ${threshold}% target.`);
      warning.append(icon, message);
      warnings.append(warning);
    }
  });

  warnings.hidden = warnings.children.length === 0;
  if (!window.Chart) {
    stateElement(stateSelector, "The attendance chart couldn't load. Your subject percentages are listed below.", "error");
    return;
  }

  const canvas = element("#attendance-chart");
  chartWrap.hidden = false;
  attendanceChart = new window.Chart(canvas, {
    type: "bar",
    data: {
      labels: validRows.map((row) => row.subject_name),
      datasets: [{
        data: validRows.map((row) => Math.round((Number(row.attended_classes) / Number(row.total_classes)) * 100)),
        backgroundColor: validRows.map((row) =>
          Number(row.attended_classes) / Number(row.total_classes) * 100 < threshold
            ? "rgba(228, 139, 103, 0.82)"
            : "rgba(112, 99, 218, 0.82)"
        ),
        borderRadius: 5,
        borderSkipped: false,
        barThickness: 13
      }]
    },
    options: {
      indexAxis: "y",
      maintainAspectRatio: false,
      responsive: true,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (context) => `${context.parsed.x}% attendance`
          }
        }
      },
      scales: {
        x: {
          beginAtZero: true,
          max: 100,
          grid: { color: "rgba(111, 124, 151, 0.11)" },
          ticks: {
            color: "#8994a8",
            font: { size: 9 },
            callback: (value) => `${value}%`
          }
        },
        y: {
          grid: { display: false },
          ticks: { color: "#657187", font: { size: 9 } }
        }
      }
    }
  });
}

function renderTimetable(rows) {
  const stateSelector = "[data-timetable-state]";
  const list = element("[data-timetable-list]");
  list.replaceChildren();

  if (!rows.length) {
    stateElement(stateSelector, "No classes are scheduled for today.", "empty");
    return;
  }

  hideState(stateSelector);
  list.hidden = false;
  rows.forEach((row) => {
    const item = makeElement("li", "timetable-item");
    const time = makeElement("span", "timetable-time", `${formatTime(row.start_time)} – ${formatTime(row.end_time)}`);
    const marker = makeElement("span", "timetable-marker");
    const detail = makeElement("div", "timetable-detail");
    detail.append(makeElement("strong", "", row.subject_name));
    const metadata = makeElement("span");
    const faculty = makeElement("span", "", `Faculty: ${row.faculty_name}`);
    const room = makeElement("span", "", `Room: ${row.classroom}`);
    metadata.append(faculty, room);
    detail.append(metadata);
    item.append(time, marker, detail);
    list.append(item);
  });
  list.hidden = false;
}

function prepareAssignments(assignments, submissions) {
  const submissionsByAssignment = new Map();
  submissions.forEach((submission) => {
    const records = submissionsByAssignment.get(submission.assignment_id) || [];
    records.push(submission);
    submissionsByAssignment.set(submission.assignment_id, records);
  });

  return assignments.map((assignment) => {
    const history = submissionsByAssignment.get(assignment.id) || [];
    const latest = history[0];
    const legacyStatus = assignment.status === "graded" ? "reviewed" : assignment.status;
    return {
      ...assignment,
      submissions: history,
      status: latest ? latest.status : (legacyStatus === "submitted" ? "submitted" : "pending")
    };
  });
}

function renderSubmissionHistory(assignment, card) {
  const records = assignment.submissions || [];
  const toggle = makeElement("button", "assignment-history-toggle", `Submission history (${records.length})`);
  toggle.type = "button";
  toggle.setAttribute("aria-expanded", "false");
  const history = makeElement("div", "assignment-history");
  history.hidden = true;
  toggle.addEventListener("click", () => {
    history.hidden = !history.hidden;
    toggle.setAttribute("aria-expanded", String(!history.hidden));
  });

  if (!records.length) {
    history.append(makeElement("p", "assignment-history-empty", "No files have been submitted yet."));
  } else {
    records.forEach((record) => {
      const item = makeElement("article", "submission-history-item");
      const details = makeElement("div", "submission-history-copy");
      details.append(
        makeElement("strong", "", record.file_name),
        makeElement("small", "", `${formatFileSize(Number(record.file_size))} · ${formatDateTime(record.submitted_at)}`)
      );
      if (record.review_feedback) {
        details.append(makeElement("p", "submission-feedback", record.review_feedback));
      }
      const actions = makeElement("div", "submission-history-actions");
      const status = makeElement("span", `assignment-status is-${record.status}`, record.status === "reviewed" ? "Reviewed" : "Submitted");
      const downloadStatus = makeElement("span", "submission-download-status");
      downloadStatus.setAttribute("role", "status");
      downloadStatus.setAttribute("aria-live", "polite");
      actions.append(status);
      if (record.storage_path) {
        const download = makeElement("button", "small-action-button", "Download");
        download.type = "button";
        download.addEventListener("click", () => {
          void startSecureDownload(UPLOAD_BUCKETS.submission, record.storage_path, record.file_name, downloadStatus);
        });
        actions.append(download, downloadStatus);
      }
      item.append(details, actions);
      history.append(item);
    });
  }

  card.append(toggle, history);
}

async function submitAssignmentFile(assignment, input) {
  const file = input.files && input.files[0];
  if (!file) {
    return;
  }

  const card = input.closest(".assignment-card");
  const message = card.querySelector("[data-assignment-message]");
  const validationMessage = validateUploadFile(file);
  if (validationMessage) {
    message.textContent = validationMessage;
    message.dataset.kind = "error";
    input.value = "";
    return;
  }

  input.disabled = true;
  message.textContent = "Uploading your submission…";
  message.dataset.kind = "info";
  const extension = getFileExtension(file.name);
  try {
    const path = `${studentUser.id}/${assignment.id}/${newStorageFileId()}.${extension}`;
    const submission = await insertUploadedRecord(
      UPLOAD_BUCKETS.submission,
      path,
      file,
      "assignment_submissions",
      {
        assignment_id: assignment.id,
        user_id: studentUser.id,
        storage_path: path,
        file_name: file.name,
        content_type: file.type,
        file_size: file.size
      }
    );
    currentSubmissions.unshift(submission);
    currentAssignments = prepareAssignments(currentAssignments, currentSubmissions);
    renderDeadlines(currentAssignments);
  } catch (error) {
    message.textContent = operationErrorMessage(error, "The submission could not be uploaded. Check your connection and try again.");
    message.dataset.kind = "error";
    input.disabled = false;
    input.value = "";
  }
}

function renderDeadlines(rows) {
  const stateSelector = "[data-deadlines-state]";
  const list = element("[data-deadlines-list]");
  const pending = rows.filter((row) => row.status === "pending").length;
  const submitted = rows.filter((row) => row.status === "submitted" || row.status === "reviewed").length;
  setStat("pending", String(pending), pending === 1 ? "1 needs your attention" : `${pending} need your attention`);
  setStat("completed", String(submitted), submitted === 1 ? "1 submitted or reviewed" : `${submitted} submitted or reviewed`);
  element("[data-pending-count]").textContent = String(pending);
  list.replaceChildren();
  list.hidden = true;

  if (!rows.length) {
    stateElement(stateSelector, "No assignments have been assigned to your account yet.", "empty");
    return;
  }

  hideState(stateSelector);
  const displayRows = rows.slice().sort((left, right) => {
    const leftPending = left.status === "pending";
    const rightPending = right.status === "pending";
    if (leftPending !== rightPending) {
      return leftPending ? -1 : 1;
    }
    return new Date(left.due_at) - new Date(right.due_at);
  });
  displayRows.forEach((row) => {
    const item = makeElement("article", "assignment-card");
    const dueDate = new Date(row.due_at);
    const timeToDue = dueDate.getTime() - Date.now();
    const isOverdue = row.status === "pending" && timeToDue < 0;
    const isDueSoon = row.status === "pending" && timeToDue >= 0 && timeToDue <= 24 * 60 * 60 * 1000;
    const heading = makeElement("div", "assignment-card-heading");
    const copy = makeElement("div", "assignment-copy");
    copy.append(
      makeElement("strong", "", row.title),
      makeElement("p", "", row.description || "No assignment description provided.")
    );
    const statusText = row.status === "reviewed" ? "Reviewed" : row.status === "submitted" ? "Submitted" : "Pending";
    const status = makeElement("span", `assignment-status is-${row.status}`, statusText);
    heading.append(copy, status);

    const details = makeElement("div", "assignment-detail-row");
    details.append(
      makeElement("span", "", `Subject: ${row.subject_name}`),
      makeElement("span", "", `Faculty: ${row.faculty_name || "Not set"}`),
      makeElement("span", `assignment-due${isOverdue ? " is-overdue" : isDueSoon ? " is-due-soon" : ""}`, `${isOverdue ? "Overdue · " : isDueSoon ? "Due soon · " : "Due "}${formatDateTime(row.due_at)}`)
    );
    const actions = makeElement("div", "assignment-actions");
    const uploadLabel = makeElement("label", "assignment-upload-button", row.submissions.length ? "Submit another file" : "Submit assignment");
    const inputId = `assignment-file-${row.id}`;
    uploadLabel.htmlFor = inputId;
    const fileInput = makeElement("input", "visually-hidden");
    fileInput.type = "file";
    fileInput.id = inputId;
    fileInput.accept = ".pdf,.docx,.pptx,.xlsx,.txt,.png,.jpg,.jpeg,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/plain,image/png,image/jpeg";
    fileInput.setAttribute("aria-label", `Choose a submission file for ${row.title}`);
    fileInput.addEventListener("change", () => {
      void submitAssignmentFile(row, fileInput);
    });
    const message = makeElement("p", "assignment-upload-status");
    message.dataset.assignmentMessage = "";
    message.setAttribute("role", "status");
    message.setAttribute("aria-live", "polite");
    actions.append(uploadLabel, fileInput, message);
    item.append(heading, details, actions);
    renderSubmissionHistory(row, item);
    list.append(item);
  });
  list.hidden = false;
}

function renderNotes(rows) {
  const stateSelector = "[data-notes-state]";
  const list = element("[data-notes-list]");
  const search = element("#notes-search").value.trim().toLocaleLowerCase();
  const category = element("#notes-category-filter").value;
  list.replaceChildren();
  list.hidden = true;

  if (!rows.length) {
    stateElement(stateSelector, "Your notes library is empty. Add a note or study material to get started.", "empty");
    return;
  }

  const filtered = rows.filter((note) => {
    const matchesCategory = !category || note.category === category;
    const searchableText = [
      note.title,
      note.subject_name,
      note.category,
      note.note_text,
      note.file_name
    ].join(" ").toLocaleLowerCase();
    return matchesCategory && searchableText.includes(search);
  });

  if (!filtered.length) {
    stateElement(stateSelector, "No notes match your search and category filters.", "empty");
    return;
  }

  hideState(stateSelector);
  list.hidden = false;
  filtered.forEach((note) => {
    const card = makeElement("article", "note-card");
    const heading = makeElement("div", "note-card-heading");
    const title = makeElement("div", "note-card-title");
    title.append(
      makeElement("strong", "", note.title),
      makeElement("span", "", `${note.subject_name} · ${note.category}`)
    );
    const shareLabel = note.is_shared ? "Department shared" : "Private";
    heading.append(title, makeElement("span", `note-visibility${note.is_shared ? " is-shared" : ""}`, shareLabel));
    card.append(heading);

    if (note.note_text) {
      card.append(makeElement("p", "note-text", note.note_text));
    }

    const metadata = makeElement("div", "note-metadata");
    metadata.append(makeElement("span", "", `Added ${formatDate(note.created_at)}`));
    if (note.file_name) {
      metadata.append(makeElement("span", "", `${note.file_name} · ${formatFileSize(Number(note.file_size))}`));
    } else {
      metadata.append(makeElement("span", "", "Text note · no attachment"));
    }
    card.append(metadata);

    if (note.storage_path) {
      const actions = makeElement("div", "note-card-actions");
      const download = makeElement("button", "small-action-button", "Secure download");
      download.type = "button";
      const status = makeElement("span", "note-download-status");
      status.setAttribute("role", "status");
      status.setAttribute("aria-live", "polite");
      download.addEventListener("click", () => {
        void startSecureDownload(UPLOAD_BUCKETS.notes, note.storage_path, note.file_name, status);
      });
      actions.append(download, status);
      card.append(actions);
    }
    list.append(card);
  });
}

function setNoteFormStatus(message, kind) {
  const status = element("[data-note-form-status]");
  status.textContent = message;
  status.dataset.kind = kind || "info";
}

function configureNotesFilters() {
  const form = element("[data-notes-filter]");
  const search = element("#notes-search");
  const category = element("#notes-category-filter");
  form.addEventListener("submit", (event) => event.preventDefault());
  search.addEventListener("input", () => renderNotes(currentNotes));
  category.addEventListener("change", () => renderNotes(currentNotes));
}

function configureNoteForm() {
  const form = element("[data-note-form]");
  const submit = form.querySelector('button[type="submit"]');
  const fileInput = form.querySelector('input[type="file"]');
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) {
      return;
    }

    const values = new FormData(form);
    const file = fileInput.files && fileInput.files[0];
    const noteText = String(values.get("note_text") || "").trim();
    if (!file && !noteText) {
      setNoteFormStatus("Add note text or attach a study material.", "error");
      return;
    }
    if (file) {
      const validationMessage = validateUploadFile(file);
      if (validationMessage) {
        setNoteFormStatus(validationMessage, "error");
        return;
      }
    }

    const isShared = values.get("share_with_department") === "on";
    const row = {
      owner_id: studentUser.id,
      title: String(values.get("title") || "").trim(),
      subject_name: String(values.get("subject_name") || "").trim(),
      category: String(values.get("category") || "").trim(),
      note_text: noteText,
      is_shared: isShared,
      department: isShared ? studentProfile.department : null
    };

    submit.disabled = true;
    setNoteFormStatus(file ? "Uploading your private study material…" : "Saving your note…", "info");
    try {
      let note;
      if (file) {
        const extension = getFileExtension(file.name);
        const path = `${studentUser.id}/${newStorageFileId()}.${extension}`;
        note = await insertUploadedRecord(
          UPLOAD_BUCKETS.notes,
          path,
          file,
          "study_notes",
          {
            ...row,
            storage_path: path,
            file_name: file.name,
            content_type: file.type,
            file_size: file.size
          }
        );
      } else {
        note = await insertRecord("study_notes", row);
      }
      currentNotes.unshift(note);
      form.reset();
      renderNotes(currentNotes);
      setNoteFormStatus("Your note was saved.", "success");
    } catch (error) {
      setNoteFormStatus(operationErrorMessage(error, "Your note could not be saved. Check your connection and try again."), "error");
    } finally {
      submit.disabled = false;
    }
  });
}

function renderExaminations(rows) {
  const stateSelector = "[data-examinations-state]";
  const list = element("[data-examinations-list]");
  setStat("examinations", String(rows.length), rows.length === 1 ? "1 scheduled exam" : `${rows.length} scheduled exams`);
  list.replaceChildren();

  if (!rows.length) {
    stateElement(stateSelector, "No upcoming examinations are scheduled.", "empty");
    return;
  }

  hideState(stateSelector);
  rows.slice(0, 6).forEach((row) => {
    const item = makeElement("article", "examination-item");
    const date = new Date(row.starts_at);
    const dateTag = makeElement("span", "exam-date");
    dateTag.setAttribute("aria-label", formatDate(row.starts_at));
    dateTag.append(
      makeElement("strong", "", String(date.getDate())),
      makeElement("small", "", new Intl.DateTimeFormat(undefined, { month: "short" }).format(date).toUpperCase())
    );
    const copy = makeElement("span", "exam-copy");
    copy.append(
      makeElement("strong", "", row.title),
      makeElement("small", "", row.subject_name)
    );
    const room = makeElement("span", "exam-classroom", row.classroom);
    item.append(dateTag, copy, room);
    list.append(item);
  });
  list.hidden = false;
}

function renderAnnouncements(rows) {
  const stateSelector = "[data-announcements-state]";
  const list = element("[data-announcements-list]");
  list.replaceChildren();

  if (!rows.length) {
    stateElement(stateSelector, "There are no current announcements for your campus or department.", "empty");
    return;
  }

  hideState(stateSelector);
  rows.slice(0, 6).forEach((row) => {
    const item = makeElement("article", "announcement-item");
    const icon = makeElement("span", `announcement-icon${row.is_important ? " important" : ""}`);
    const copy = makeElement("div", "announcement-copy");
    const meta = makeElement("span", "announcement-meta");
    if (row.is_important) {
      meta.append(makeElement("strong", "announcement-important", "IMPORTANT"));
    }
    meta.append(makeElement("span", "", formatDate(row.published_at)));
    if (row.department) {
      meta.append(makeElement("span", "", row.department));
    } else {
      meta.append(makeElement("span", "", "Campus-wide"));
    }
    copy.append(
      meta,
      makeElement("strong", "", row.title),
      makeElement("p", "", row.body)
    );
    item.append(icon, copy);
    list.append(item);
  });
  list.hidden = false;
}

function renderEvents(rows) {
  const stateSelector = "[data-events-state]";
  const list = element("[data-events-list]");
  const registrationsByEvent = new Map(currentEventRegistrations.map((row) => [row.event_id, row]));
  list.replaceChildren();

  if (!rows.length) {
    stateElement(stateSelector, "There are no upcoming campus events right now.", "empty");
    return;
  }

  hideState(stateSelector);
  rows.forEach((row) => {
    const registration = registrationsByEvent.get(row.id);
    const card = makeElement("article", "event-card");
    const heading = makeElement("div", "event-card-heading");
    const copy = makeElement("div", "event-card-copy");
    copy.append(
      makeElement("strong", "", row.title),
      makeElement("span", "event-category", row.category)
    );
    heading.append(
      copy,
      makeElement("span", "event-date-badge", formatDate(row.starts_at, { month: "short", day: "numeric" }))
    );
    const description = makeElement("p", "event-description", row.description);
    const details = makeElement("div", "event-details");
    details.append(
      makeElement("span", "", `When: ${formatDateTime(row.starts_at)}`),
      makeElement("span", "", `Venue: ${row.venue}`)
    );
    if (row.registration_deadline) {
      details.append(makeElement("span", "", `Register by: ${formatDateTime(row.registration_deadline)}`));
    }

    const actions = makeElement("div", "event-actions");
    const status = makeElement("span", "event-action-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    const action = makeElement("button", "small-action-button");
    action.type = "button";
    if (registration && registration.status === "registered") {
      action.textContent = "Cancel registration";
      action.addEventListener("click", () => updateEventRegistration(row, registration, action, status, "cancelled"));
    } else if (registration) {
      action.textContent = registration.status === "attended" ? "Attended" : "Registration cancelled";
      action.disabled = true;
    } else if (!row.registration_open || (row.registration_deadline && new Date(row.registration_deadline) < new Date())) {
      action.textContent = "Registration closed";
      action.disabled = true;
    } else {
      action.textContent = "Register";
      action.addEventListener("click", () => updateEventRegistration(row, null, action, status, "registered"));
    }
    actions.append(action, status);
    card.append(heading, description, details, actions);
    list.append(card);
  });
  list.hidden = false;
}

function renderEventHistory(rows) {
  const stateSelector = "[data-event-history-state]";
  const list = element("[data-event-history-list]");
  list.replaceChildren();

  if (!rows.length) {
    stateElement(stateSelector, "You have not registered for an event yet.", "empty");
    return;
  }

  hideState(stateSelector);
  rows.forEach((registration) => {
    const event = Array.isArray(registration.campus_events)
      ? registration.campus_events[0]
      : registration.campus_events;
    const item = makeElement("article", "event-history-item");
    const copy = makeElement("div", "event-history-copy");
    copy.append(
      makeElement("strong", "", event ? event.title : "Campus event"),
      makeElement("span", "", event ? `${formatDateTime(event.starts_at)} · ${event.venue}` : `Registered ${formatDate(registration.registered_at)}`)
    );
    item.append(
      copy,
      makeElement("span", `event-registration-status is-${registration.status}`, registration.status)
    );
    list.append(item);
  });
  list.hidden = false;
}

async function updateEventRegistration(eventRow, existingRegistration, button, status, nextStatus) {
  button.disabled = true;
  status.textContent = nextStatus === "registered" ? "Registering…" : "Cancelling registration…";

  try {
    let result;
    if (existingRegistration) {
      result = await dashboardClient
        .from("event_registrations")
        .update({ status: nextStatus })
        .eq("id", existingRegistration.id)
        .eq("user_id", studentUser.id)
        .select("id, event_id, status, registered_at")
        .single();
    } else {
      result = await dashboardClient
        .from("event_registrations")
        .insert({ event_id: eventRow.id, user_id: studentUser.id, status: "registered" })
        .select("id, event_id, status, registered_at")
        .single();
    }
    if (result.error) {
      throw new Error(nextStatus === "registered"
        ? "Registration could not be completed. Check whether registration is still open."
        : "Your registration could not be cancelled. Please try again.");
    }

    const savedRegistration = {
      ...result.data,
      campus_events: existingRegistration
        ? existingRegistration.campus_events
        : {
          id: eventRow.id,
          title: eventRow.title,
          starts_at: eventRow.starts_at,
          venue: eventRow.venue,
          category: eventRow.category
        }
    };
    const oldIndex = currentEventRegistrations.findIndex((row) => row.event_id === eventRow.id);
    if (oldIndex >= 0) {
      currentEventRegistrations[oldIndex] = savedRegistration;
    } else {
      currentEventRegistrations.unshift(savedRegistration);
    }
    renderEvents(currentEvents);
    renderEventHistory(currentEventRegistrations);
    status.textContent = nextStatus === "registered" ? "You are registered." : "Registration cancelled.";
    await loadStudentNotifications();
  } catch (error) {
    status.textContent = operationErrorMessage(error, "The registration update failed. Please try again.");
    button.disabled = false;
  }
}

function renderAchievements(rows) {
  const container = element("[data-achievements]");
  const completed = rows.filter((row) => row.completed).length;
  const badges = [];

  if (completed >= 1) {
    badges.push("First task complete");
  }
  if (completed >= 3) {
    badges.push("Three-task focus");
  }
  if (rows.length > 0 && completed === rows.length) {
    badges.push("Daily finisher");
  }

  container.replaceChildren();
  if (!badges.length) {
    container.append(makeElement("span", "achievement-empty", "Complete a task to earn your first badge."));
    return;
  }

  badges.forEach((badge) => {
    const item = makeElement("span", "achievement-badge");
    const icon = makeElement("span", "", "★");
    icon.setAttribute("aria-hidden", "true");
    item.append(icon, document.createTextNode(badge));
    container.append(item);
  });
}

function renderTasks(rows) {
  const stateSelector = "[data-tasks-state]";
  const list = element("[data-task-list]");
  const completed = rows.filter((row) => row.completed).length;
  const percent = rows.length ? Math.round((completed / rows.length) * 100) : 0;
  element("[data-productivity-percent]").textContent = rows.length ? `${percent}%` : "—";
  element("[data-productivity-progress]").style.width = `${percent}%`;
  element("[data-productivity-summary]").textContent = rows.length
    ? `${completed} of ${rows.length} task${rows.length === 1 ? "" : "s"} completed today`
    : "No tasks for today yet. Add one small goal to get started.";
  list.replaceChildren();

  if (!rows.length) {
    stateElement(stateSelector, "Your daily task list is empty.", "empty");
  } else {
    hideState(stateSelector);
    rows.forEach((task) => {
      const item = makeElement("li", `task-row${task.completed ? " is-complete" : ""}`);
      const checkbox = makeElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = Boolean(task.completed);
      checkbox.id = `task-${task.id}`;
      checkbox.setAttribute("aria-label", `Mark ${task.title} as ${task.completed ? "incomplete" : "complete"}`);
      const label = makeElement("label", "", task.title);
      label.htmlFor = checkbox.id;
      checkbox.addEventListener("change", () => updateTask(task.id, checkbox));
      item.append(checkbox, label);
      list.append(item);
    });
    list.hidden = false;
  }

  renderAchievements(rows);
}

function notificationDestination(type) {
  const destinations = {
    assignment: ["#deadlines", "notebook-pen"],
    deadline: ["#deadlines", "clock-3"],
    announcement: ["#announcements", "megaphone"],
    event_reminder: ["#events", "calendar-heart"],
    examination: ["#examinations", "clipboard-list"]
  };
  return destinations[type] || ["#notifications", "bell"];
}

function renderNotificationItems(container, rows, limit) {
  container.replaceChildren();
  rows.slice(0, limit).forEach((notification) => {
    const [href, iconName] = notificationDestination(notification.notification_type);
    const item = makeElement("article", `notification-entry${notification.read_at ? "" : " is-unread"}`);
    const link = makeElement("a", "notification-entry-link");
    link.href = href;
    const icon = makeElement("i");
    icon.setAttribute("data-lucide", iconName);
    icon.setAttribute("aria-hidden", "true");
    const copy = makeElement("span", "notification-entry-copy");
    copy.append(
      makeElement("strong", "", notification.title),
      makeElement("span", "", notification.body),
      makeElement("small", "", formatDateTime(notification.created_at))
    );
    link.append(icon, copy);
    link.addEventListener("click", () => {
      if (!notification.read_at) {
        markNotificationRead(notification);
      }
      closeNotifications();
    });
    item.append(link);

    if (!notification.read_at) {
      const readButton = makeElement("button", "notification-mark-read", "Mark read");
      readButton.type = "button";
      readButton.addEventListener("click", () => markNotificationRead(notification, readButton));
      item.append(readButton);
    }
    container.append(item);
  });
  if (window.lucide) {
    window.lucide.createIcons();
  }
}

function renderNotifications() {
  const panelList = element("[data-notification-list]");
  const centerList = element("[data-notification-history]");
  const count = element("[data-notification-count]");
  const sidebarCount = element("[data-notification-sidebar-count]");
  const unreadCount = currentNotifications.filter((row) => !row.read_at).length;
  const filtered = notificationFilter === "unread"
    ? currentNotifications.filter((row) => !row.read_at)
    : currentNotifications;

  count.hidden = unreadCount === 0;
  count.textContent = unreadCount > 9 ? "9+" : String(unreadCount);
  sidebarCount.hidden = unreadCount === 0;
  sidebarCount.textContent = unreadCount > 9 ? "9+" : String(unreadCount);

  if (!currentNotifications.length) {
    stateElement(
      "[data-notifications-state]",
      notificationSourcesFailed
        ? "Notifications couldn't be loaded. Check the database setup and try again."
        : "Your notification history is empty. New updates will appear here.",
      notificationSourcesFailed ? "error" : "empty"
    );
    centerList.hidden = true;
    panelList.replaceChildren(makeElement(
      "p",
      `module-state${notificationSourcesFailed ? " notification-load-warning" : ""}`,
      notificationSourcesFailed ? "Notifications couldn't be loaded." : "You're all caught up."
    ));
    return;
  }

  hideState("[data-notifications-state]");
  centerList.hidden = filtered.length === 0;
  if (filtered.length) {
    renderNotificationItems(centerList, filtered, 200);
  } else {
    stateElement("[data-notifications-state]", "There are no unread notifications.", "empty");
  }
  renderNotificationItems(panelList, currentNotifications, 5);
}

async function markNotificationRead(notification, button) {
  if (notification.read_at) {
    return;
  }
  if (button) {
    button.disabled = true;
  }
  const status = element("[data-notifications-status]");
  status.textContent = "";
  try {
    const { error } = await dashboardClient
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("id", notification.id)
      .eq("user_id", studentUser.id);
    if (error) {
      throw new Error("This notification could not be marked as read.");
    }
    notification.read_at = new Date().toISOString();
    renderNotifications();
  } catch (error) {
    status.textContent = operationErrorMessage(error, "This notification could not be marked as read.");
    if (button) {
      button.disabled = false;
    }
  }
}

async function markAllNotificationsRead() {
  const button = element("[data-mark-all-notifications]");
  button.disabled = true;
  const status = element("[data-notifications-status]");
  status.textContent = "Marking notifications as read…";
  try {
    const { error } = await dashboardClient
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("user_id", studentUser.id)
      .is("read_at", null)
      .lte("scheduled_for", new Date().toISOString());
    if (error) {
      throw new Error("Notifications could not be updated.");
    }
    currentNotifications.forEach((notification) => {
      if (!notification.read_at) {
        notification.read_at = new Date().toISOString();
      }
    });
    status.textContent = "All visible notifications are read.";
    renderNotifications();
  } catch (error) {
    status.textContent = operationErrorMessage(error, "Notifications could not be updated.");
  } finally {
    button.disabled = false;
  }
}

async function loadStudentNotifications() {
  try {
    const { data, error } = await dashboardClient
      .from("notifications")
      .select("id, notification_type, title, body, related_id, scheduled_for, read_at, created_at")
      .eq("user_id", studentUser.id)
      .lte("scheduled_for", new Date().toISOString())
      .order("scheduled_for", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) {
      throw new Error("Notifications could not be loaded.");
    }
    notificationSourcesFailed = false;
    currentNotifications = data || [];
  } catch {
    notificationSourcesFailed = true;
    currentNotifications = [];
  }
  renderNotifications();
}

function closeNotifications() {
  const panel = element("[data-notification-panel]");
  const toggle = element("[data-notification-toggle]");
  if (panel && toggle) {
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
  }
}

function configureNotifications() {
  const toggle = element("[data-notification-toggle]");
  const panel = element("[data-notification-panel]");
  if (!toggle || !panel) {
    return;
  }

  toggle.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute("aria-expanded", String(!panel.hidden));
  });

  document.querySelectorAll("[data-notification-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      notificationFilter = button.dataset.notificationFilter === "unread" ? "unread" : "all";
      document.querySelectorAll("[data-notification-filter]").forEach((filterButton) => {
        filterButton.setAttribute("aria-pressed", String(filterButton === button));
      });
      renderNotifications();
    });
  });
  element("[data-mark-all-notifications]").addEventListener("click", markAllNotificationsRead);
  element(".notification-center-link").addEventListener("click", closeNotifications);

  document.addEventListener("click", (event) => {
    const wrap = element(".notification-wrap");
    if (wrap && !wrap.contains(event.target)) {
      closeNotifications();
    }
  });
}

function configureSidebar() {
  const toggle = element("[data-sidebar-toggle]");
  const closeButton = element("[data-sidebar-close]");
  const sidebar = element("#student-sidebar");
  const closeSidebar = () => {
    document.body.classList.remove("sidebar-open");
    if (toggle) {
      toggle.setAttribute("aria-expanded", "false");
      toggle.setAttribute("aria-label", "Open dashboard navigation");
    }
    if (closeButton) {
      closeButton.hidden = true;
    }
  };

  if (toggle && sidebar) {
    toggle.addEventListener("click", () => {
      const isOpen = document.body.classList.toggle("sidebar-open");
      toggle.setAttribute("aria-expanded", String(isOpen));
      toggle.setAttribute("aria-label", isOpen ? "Close dashboard navigation" : "Open dashboard navigation");
      if (closeButton) {
        closeButton.hidden = !isOpen;
      }
    });
  }

  closeButton?.addEventListener("click", closeSidebar);
  document.querySelectorAll("[data-dashboard-nav]").forEach((link) => {
    link.addEventListener("click", () => {
      document.querySelectorAll("[data-dashboard-nav]").forEach((item) => item.classList.remove("is-active"));
      link.classList.add("is-active");
      closeSidebar();
    });
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeSidebar();
      closeNotifications();
    }
  });
}

async function updateTask(taskId, checkbox) {
  const task = taskRows.find((row) => row.id === taskId);
  if (!task) {
    return;
  }

  const previousValue = task.completed;
  checkbox.disabled = true;
  let updateError;
  try {
    const result = await dashboardClient
      .from("productivity_tasks")
      .update({ completed: checkbox.checked, updated_at: new Date().toISOString() })
      .eq("id", taskId)
      .eq("user_id", studentUser.id);
    updateError = result.error;
  } catch {
    updateError = true;
  }

  checkbox.disabled = false;
  if (updateError) {
    checkbox.checked = previousValue;
    setTaskMessage("Couldn't save that change. Please try again.");
    return;
  }

  task.completed = checkbox.checked;
  setTaskMessage("");
  renderTasks(taskRows);
}

function setTaskMessage(message) {
  const status = element("[data-task-form-status]");
  status.textContent = message;
}

function configureTaskForm() {
  const form = element("[data-task-form]");
  const input = element("#new-task");
  const submit = form.querySelector('button[type="submit"]');

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) {
      return;
    }

    const title = input.value.trim();
    if (!title) {
      input.setCustomValidity("Enter a task before adding it.");
      input.reportValidity();
      input.setCustomValidity("");
      return;
    }

    submit.disabled = true;
    setTaskMessage("");
    let result;
    try {
      result = await dashboardClient
        .from("productivity_tasks")
        .insert({
          user_id: studentUser.id,
          task_date: localDateKey(new Date()),
          title
        })
        .select("id, title, completed, created_at")
        .single();
    } catch {
      submit.disabled = false;
      setTaskMessage("Couldn't add your task. Check your connection and try again.");
      return;
    }

    submit.disabled = false;
    if (result.error) {
      setTaskMessage("Couldn't add your task. Check your connection and try again.");
      return;
    }

    taskRows.push(result.data);
    taskRows.sort((left, right) => new Date(left.created_at) - new Date(right.created_at));
    input.value = "";
    renderTasks(taskRows);
    input.focus();
  });
}

function setAllModuleErrors() {
  notificationSourcesFailed = true;
  stateElement("[data-attendance-state]", "Attendance records couldn't be loaded. Please reload to try again.", "error");
  stateElement("[data-timetable-state]", "Today's timetable couldn't be loaded. Please reload to try again.", "error");
  stateElement("[data-deadlines-state]", "Assignments couldn't be loaded. Please reload to try again.", "error");
  stateElement("[data-examinations-state]", "Examinations couldn't be loaded. Please reload to try again.", "error");
  stateElement("[data-announcements-state]", "Announcements couldn't be loaded. Please reload to try again.", "error");
  stateElement("[data-events-state]", "Events couldn't be loaded. Please reload to try again.", "error");
  stateElement("[data-event-history-state]", "Your event registrations couldn't be loaded. Please reload to try again.", "error");
  stateElement("[data-notifications-state]", "Notifications couldn't be loaded. Please reload to try again.", "error");
  stateElement("[data-tasks-state]", "Your tasks couldn't be loaded. Please reload to try again.", "error");
  stateElement("[data-notes-state]", "Your notes couldn't be loaded. Please reload to try again.", "error");
  element("[data-notification-list]")?.replaceChildren(makeElement("p", "notification-load-warning", "Notifications couldn't be loaded."));
  ["attendance", "pending", "completed", "examinations"].forEach(setStatError);
}

async function loadStudentDashboard(context) {
  dashboardClient = dashboardAuth.client;
  studentUser = context.user;
  studentProfile = context.profile;
  updateProfileDetails(context.profile);
  configureNotifications();
  configureSidebar();
  configureTaskForm();
  configureNotesFilters();
  configureNoteForm();

  const now = new Date();
  const todayLabel = element("[data-today-label]");
  const timetableDate = element("[data-timetable-date]");
  const formattedToday = new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric"
  }).format(now);
  todayLabel.textContent = formattedToday;
  timetableDate.textContent = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(now);

  const queries = [
    dashboardClient.from("course_attendance")
      .select("course_code, subject_name, attended_classes, total_classes")
      .eq("user_id", studentUser.id)
      .order("subject_name")
      .limit(100),
    dashboardClient.from("student_assignments")
      .select("id, title, description, subject_name, faculty_name, due_at, status")
      .eq("user_id", studentUser.id)
      .order("due_at")
      .limit(500),
    dashboardClient.from("assignment_submissions")
      .select("id, assignment_id, user_id, storage_path, file_name, content_type, file_size, status, review_feedback, submitted_at, reviewed_at")
      .eq("user_id", studentUser.id)
      .order("submitted_at", { ascending: false })
      .limit(1000),
    dashboardClient.from("student_examinations")
      .select("id, title, subject_name, starts_at, classroom")
      .eq("user_id", studentUser.id)
      .gte("starts_at", now.toISOString())
      .order("starts_at")
      .limit(100),
    dashboardClient.from("class_schedule")
      .select("id, subject_name, faculty_name, classroom, start_time, end_time")
      .eq("user_id", studentUser.id)
      .eq("weekday", now.getDay())
      .order("start_time")
      .limit(40),
    dashboardClient.from("announcements")
      .select("id, title, body, department, is_important, published_at")
      .order("is_important", { ascending: false })
      .order("published_at", { ascending: false })
      .limit(8),
    dashboardClient.from("productivity_tasks")
      .select("id, title, completed, created_at")
      .eq("user_id", studentUser.id)
      .eq("task_date", localDateKey(now))
      .order("created_at")
      .limit(100),
    dashboardClient.from("study_notes")
      .select("id, owner_id, title, subject_name, category, note_text, storage_path, file_name, content_type, file_size, is_shared, department, created_at")
      .order("created_at", { ascending: false })
      .limit(500),
    dashboardClient.from("campus_events")
      .select("id, title, description, starts_at, venue, category, registration_open, registration_deadline")
      .gte("starts_at", now.toISOString())
      .order("starts_at")
      .limit(100),
    dashboardClient.from("event_registrations")
      .select("id, event_id, status, registered_at, campus_events(id, title, starts_at, venue, category)")
      .eq("user_id", studentUser.id)
      .order("registered_at", { ascending: false })
      .limit(500),
    dashboardClient.from("notifications")
      .select("id, notification_type, title, body, related_id, scheduled_for, read_at, created_at")
      .eq("user_id", studentUser.id)
      .lte("scheduled_for", now.toISOString())
      .order("scheduled_for", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(200)
  ];

  try {
    const [
      attendanceResult,
      assignmentsResult,
      submissionsResult,
      examinationsResult,
      timetableResult,
      announcementsResult,
      tasksResult,
      notesResult,
      eventsResult,
      eventRegistrationsResult,
      notificationsResult
    ] = await Promise.all(queries);

    if (attendanceResult.error) {
      stateElement("[data-attendance-state]", "Attendance records couldn't be loaded. Check the database setup and try again.", "error");
      setStatError("attendance");
    } else {
      renderAttendance(attendanceResult.data || []);
    }

    if (assignmentsResult.error || submissionsResult.error) {
      stateElement("[data-deadlines-state]", "Assignments couldn't be loaded. Check the database setup and try again.", "error");
      setStatError("pending");
      setStatError("completed");
    } else {
      currentSubmissions = submissionsResult.data || [];
      currentAssignments = prepareAssignments(assignmentsResult.data || [], currentSubmissions);
      renderDeadlines(currentAssignments);
    }

    if (examinationsResult.error) {
      stateElement("[data-examinations-state]", "Examinations couldn't be loaded. Check the database setup and try again.", "error");
      setStatError("examinations");
    } else {
      currentExaminations = examinationsResult.data || [];
      renderExaminations(currentExaminations);
    }

    if (timetableResult.error) {
      stateElement("[data-timetable-state]", "Today's timetable couldn't be loaded. Check the database setup and try again.", "error");
    } else {
      renderTimetable(timetableResult.data || []);
    }

    if (announcementsResult.error) {
      stateElement("[data-announcements-state]", "Announcements couldn't be loaded. Check the database setup and try again.", "error");
    } else {
      currentAnnouncements = announcementsResult.data || [];
      renderAnnouncements(currentAnnouncements);
    }
    if (tasksResult.error) {
      stateElement("[data-tasks-state]", "Your tasks couldn't be loaded. Check the database setup and try again.", "error");
    } else {
      taskRows = tasksResult.data || [];
      element("#new-task").disabled = false;
      element('[data-task-form] button[type="submit"]').disabled = false;
      renderTasks(taskRows);
    }

    if (notesResult.error) {
      stateElement("[data-notes-state]", "Your notes couldn't be loaded. Check the database setup and try again.", "error");
    } else {
      currentNotes = notesResult.data || [];
      renderNotes(currentNotes);
    }

    if (eventsResult.error) {
      stateElement("[data-events-state]", "Events couldn't be loaded. Check the database setup and try again.", "error");
    } else {
      currentEvents = eventsResult.data || [];
      renderEvents(currentEvents);
    }

    if (eventRegistrationsResult.error) {
      stateElement("[data-event-history-state]", "Your event registrations couldn't be loaded. Check the database setup and try again.", "error");
    } else {
      currentEventRegistrations = eventRegistrationsResult.data || [];
      renderEventHistory(currentEventRegistrations);
      if (!eventsResult.error) {
        renderEvents(currentEvents);
      }
    }

    if (notificationsResult.error) {
      notificationSourcesFailed = true;
      currentNotifications = [];
    } else {
      notificationSourcesFailed = false;
      currentNotifications = notificationsResult.data || [];
    }
    renderNotifications();
  } catch {
    setAllModuleErrors();
  }
}

if (dashboardAuth && dashboardAuth.ready) {
  dashboardAuth.ready
    .then((context) => {
      if (context && dashboardAuth.client) {
        return loadStudentDashboard(context);
      }
      return null;
    })
    .catch(() => {
      setAllModuleErrors();
    });
}
