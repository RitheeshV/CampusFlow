"use strict";

const authConfig = window.CAMPUSFLOW_CONFIG || {};
let supabaseClient = null;
let clientSetupMessage = "";
const missingSettings = [];

if (!authConfig.supabaseUrl) {
  missingSettings.push("project URL");
}
if (!authConfig.supabaseAnonKey) {
  missingSettings.push("publishable/anon key");
}

if (missingSettings.length) {
  clientSetupMessage = `Supabase is not connected yet. Add the ${missingSettings.join(" and ")} in js/config.js.`;
} else if (!window.supabase || typeof window.supabase.createClient !== "function") {
  clientSetupMessage = "The Supabase library did not load. Check your internet connection and reload the page.";
} else {
  try {
    supabaseClient = window.supabase.createClient(
      authConfig.supabaseUrl,
      authConfig.supabaseAnonKey,
      {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          storage: window.sessionStorage
        }
      }
    );
  } catch {
    clientSetupMessage = "Supabase settings could not be initialized. Check the project URL and publishable/anon key.";
  }
}

function setFormStatus(form, message, kind) {
  const status = form.querySelector(".form-status");
  if (!status) {
    return;
  }

  status.textContent = message;
  status.dataset.kind = kind || "info";
}

function setGuardStatus(message) {
  const status = document.querySelector("[data-guard-status]");
  if (status) {
    status.textContent = message;
  }
}

function friendlyAuthError(error) {
  const code = String(error && (error.code || error.message) || "").toLowerCase();

  if (code.includes("invalid_credentials") || code.includes("invalid login credentials")) {
    return "That email and password combination wasn't recognized. Check your details and try again.";
  }
  if (code.includes("email_not_confirmed")) {
    return "Please verify your email using the link we sent before logging in.";
  }
  if (code.includes("user_already_exists") || code.includes("email_exists") || code.includes("already registered")) {
    return "An account with that email already exists. Try logging in instead.";
  }
  if (code.includes("weak_password")) {
    return "Choose a stronger password that meets the password requirements.";
  }
  if (code.includes("over_email_send_rate_limit") || code.includes("rate limit")) {
    return "Too many email requests were made. Please wait a little before trying again.";
  }
  if (code.includes("student_id") || code.includes("duplicate key")) {
    return "That student ID is already associated with an account. Check it or contact campus support.";
  }
  if (code.includes("profile_inactive")) {
    return "This account has been deactivated by a campus administrator. Contact campus support for help.";
  }
  if (code.includes("failed to fetch") || (error && error.name === "TypeError")) {
    return "We couldn't reach CampusFlow right now. Check your connection and try again.";
  }

  return "We couldn't complete that request. Please try again, or contact campus support if it continues.";
}

function unavailableMessage() {
  return clientSetupMessage || "Authentication is temporarily unavailable. Please try again later.";
}

function routeForProfile(profile) {
  if (profile.role === "admin") {
    return "./admin.html";
  }
  if (profile.role === "student") {
    return "./dashboard.html";
  }
  throw new Error("PROFILE_ROLE_INVALID");
}

async function getProfile(userId) {
  if (!supabaseClient) {
    throw new Error("SUPABASE_NOT_CONFIGURED");
  }

  const { data, error } = await supabaseClient
    .from("profiles")
    .select("id, full_name, student_id, department, current_semester, role, is_active")
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    throw error;
  }
  if (!data) {
    throw new Error("PROFILE_NOT_FOUND");
  }
  if (!data.is_active) {
    const { error: signOutError } = await supabaseClient.auth.signOut();
    if (signOutError) {
      throw signOutError;
    }
    throw new Error("PROFILE_INACTIVE");
  }

  return data;
}

function updateAuthLabels(profile, user) {
  document.querySelectorAll("[data-auth-name]").forEach((element) => {
    element.textContent = profile.full_name;
  });
  document.querySelectorAll("[data-auth-email]").forEach((element) => {
    element.textContent = user.email || "";
  });
}

function setSubmitting(form, isSubmitting, busyText) {
  const button = form.querySelector('button[type="submit"]');
  if (!button) {
    return;
  }

  const label = button.querySelector("[data-button-label]");
  const spinner = button.querySelector("[data-spinner]");
  if (!button.dataset.defaultLabel && label) {
    button.dataset.defaultLabel = label.textContent;
  }

  button.disabled = isSubmitting;
  button.setAttribute("aria-busy", String(isSubmitting));
  if (label) {
    label.textContent = isSubmitting ? busyText : button.dataset.defaultLabel;
  }
  if (spinner) {
    spinner.hidden = !isSubmitting;
  }
}

function setCredentialVisibility(button) {
  const input = document.getElementById(button.dataset.passwordTarget);
  if (!input) {
    return;
  }

  const showPassword = input.type === "password";
  input.type = showPassword ? "text" : "password";
  button.textContent = showPassword ? "Hide" : "Show";
  button.setAttribute("aria-label", showPassword ? "Hide password" : "Show password");
  button.setAttribute("aria-pressed", String(showPassword));
}

async function redirectExistingSession() {
  if (!supabaseClient) {
    return;
  }

  const { data, error } = await supabaseClient.auth.getSession();
  if (error) {
    throw error;
  }
  if (data.session) {
    const profile = await getProfile(data.session.user.id);
    window.location.replace(routeForProfile(profile));
  }
}

async function protectPage(requiredRole) {
  if (!supabaseClient) {
    setGuardStatus(unavailableMessage());
    return null;
  }

  try {
    const { data, error } = await supabaseClient.auth.getSession();
    if (error) {
      throw error;
    }
    if (!data.session) {
      window.location.replace("./login.html");
      return null;
    }

    const profile = await getProfile(data.session.user.id);
    const destination = routeForProfile(profile);
    if (profile.role !== requiredRole) {
      window.location.replace(destination);
      return null;
    }

    updateAuthLabels(profile, data.session.user);
    document.body.dataset.authVerified = "true";
    document.querySelectorAll("[data-auth-chrome], [data-protected-content]").forEach((element) => {
      element.hidden = false;
    });
    document.querySelectorAll("[data-sign-out]").forEach((button) => {
      button.hidden = false;
    });
    const guard = document.querySelector("[data-auth-guard]");
    if (guard) {
      guard.hidden = true;
    }
    return { profile, user: data.session.user };
  } catch (error) {
    setGuardStatus(friendlyAuthError(error));
    return null;
  }
}

async function signOut() {
  if (!supabaseClient) {
    throw new Error("SUPABASE_NOT_CONFIGURED");
  }

  const { error } = await supabaseClient.auth.signOut();
  if (error) {
    throw error;
  }
  window.location.replace("./login.html");
}

async function submitLogin(form) {
  const email = String(new FormData(form).get("email") || "").trim().toLowerCase();
  const password = String(new FormData(form).get("password") || "");
  const requestedRole = form.dataset.loginRole || "student";
  const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });

  if (error) {
    throw error;
  }

  const profile = await getProfile(data.user.id);
  if (profile.role !== requestedRole) {
    const { error: signOutError } = await supabaseClient.auth.signOut();
    if (signOutError) {
      throw signOutError;
    }
    const message = requestedRole === "admin"
      ? "This account does not have administrator access. Use an authorized admin account."
      : "This is not a student account. Select administrator access to sign in with this account.";
    setFormStatus(form, message, "error");
    return;
  }

  window.location.replace(routeForProfile(profile));
}

async function submitRegistration(form) {
  const values = new FormData(form);
  const email = String(values.get("email") || "").trim().toLowerCase();
  const password = String(values.get("password") || "");

  const { data, error } = await supabaseClient.auth.signUp({
    email,
    password,
    options: {
      data: {
        full_name: String(values.get("full_name") || "").trim(),
        student_id: String(values.get("student_id") || "").trim(),
        department: String(values.get("department") || "").trim(),
        current_semester: String(values.get("current_semester") || "").trim()
      },
      emailRedirectTo: new URL("./dashboard.html", window.location.href).href
    }
  });

  if (error) {
    throw error;
  }

  if (data.session && data.user) {
    const profile = await getProfile(data.user.id);
    window.location.replace(routeForProfile(profile));
    return;
  }

  setFormStatus(form, "Account created. Check your college email and follow the verification link to finish signing in.", "success");
  form.reset();
}

async function submitPasswordResetRequest(form) {
  const email = String(new FormData(form).get("email") || "").trim().toLowerCase();
  const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
    redirectTo: new URL("./reset-password.html", window.location.href).href
  });

  if (error) {
    throw error;
  }

  setFormStatus(form, "If an account exists for that email, a password reset link is on its way.", "success");
  form.reset();
}

async function submitNewPassword(form) {
  const values = new FormData(form);
  const password = String(values.get("password") || "");

  const { data, error: sessionError } = await supabaseClient.auth.getSession();
  if (sessionError) {
    throw sessionError;
  }
  if (!data.session) {
    setFormStatus(form, "This reset link is missing or expired. Request a new password reset email.", "error");
    return;
  }

  const { error } = await supabaseClient.auth.updateUser({ password });
  if (error) {
    throw error;
  }

  const profile = await getProfile(data.session.user.id);
  setFormStatus(form, "Password updated. Taking you to your CampusFlow dashboard…", "success");
  window.location.replace(routeForProfile(profile));
}

async function handleAuthFormSubmit(form) {
  if (!form.reportValidity()) {
    return;
  }

  const action = form.dataset.authForm;
  if (action === "register" || action === "reset-password") {
    const values = new FormData(form);
    if (values.get("password") !== values.get("confirm_password")) {
      setFormStatus(form, "The passwords don't match. Check both fields and try again.", "error");
      return;
    }
  }

  if (!supabaseClient) {
    setFormStatus(form, unavailableMessage(), "error");
    return;
  }

  const busyText = {
    login: "Signing in…",
    register: "Creating account…",
    "forgot-password": "Sending email…",
    "reset-password": "Updating password…"
  }[action] || "Working…";

  setSubmitting(form, true, busyText);
  setFormStatus(form, "", "info");

  try {
    if (action === "login") {
      await submitLogin(form);
    } else if (action === "register") {
      await submitRegistration(form);
    } else if (action === "forgot-password") {
      await submitPasswordResetRequest(form);
    } else if (action === "reset-password") {
      await submitNewPassword(form);
    }
  } catch (error) {
    setFormStatus(form, friendlyAuthError(error), "error");
  } finally {
    setSubmitting(form, false, busyText);
  }
}

function configureLoginModes() {
  const form = document.querySelector("[data-login-form]");
  const title = document.querySelector("[data-login-title]");
  const subtitle = document.querySelector("[data-login-subtitle]");
  const registerLink = document.querySelector("[data-student-register]");
  const adminNote = document.querySelector("[data-admin-note]");

  document.querySelectorAll("[data-login-mode]").forEach((button) => {
    button.addEventListener("click", () => {
      const role = button.dataset.loginMode;
      if (!form || (role !== "student" && role !== "admin")) {
        return;
      }

      form.dataset.loginRole = role;
      document.querySelectorAll("[data-login-mode]").forEach((modeButton) => {
        const selected = modeButton === button;
        modeButton.setAttribute("aria-pressed", String(selected));
      });

      const isAdmin = role === "admin";
      if (title) {
        title.textContent = isAdmin ? "Administrator access" : "Student login";
      }
      if (subtitle) {
        subtitle.textContent = isAdmin
          ? "Sign in with an administrator account assigned by your campus."
          : "Use your college email and password to continue.";
      }
      if (registerLink) {
        registerLink.hidden = isAdmin;
      }
      if (adminNote) {
        adminNote.hidden = !isAdmin;
      }
      setFormStatus(form, "", "info");
    });
  });
}

function configureForgotPassword() {
  const loginPanel = document.querySelector("[data-login-panel]");
  const forgotPanel = document.querySelector("[data-forgot-panel]");
  const showForgot = document.querySelector("[data-show-forgot]");
  const returnToLogin = document.querySelector("[data-return-to-login]");

  if (!loginPanel || !forgotPanel) {
    return;
  }

  showForgot?.addEventListener("click", () => {
    loginPanel.hidden = true;
    forgotPanel.hidden = false;
    forgotPanel.querySelector('input[type="email"]')?.focus();
  });
  returnToLogin?.addEventListener("click", () => {
    forgotPanel.hidden = true;
    loginPanel.hidden = false;
    loginPanel.querySelector('input[type="email"]')?.focus();
  });
}

document.querySelectorAll("[data-password-toggle]").forEach((button) => {
  button.addEventListener("click", () => setCredentialVisibility(button));
});

document.querySelectorAll("[data-auth-form]").forEach((form) => {
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void handleAuthFormSubmit(form);
  });
});

document.querySelectorAll("[data-sign-out]").forEach((button) => {
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      await signOut();
    } catch (error) {
      button.disabled = false;
      const status = document.querySelector("[data-sign-out-status]");
      if (status) {
        status.textContent = friendlyAuthError(error);
      }
    }
  });
});

configureLoginModes();
configureForgotPassword();

const requiredRole = document.body.dataset.authRequired;
const authReady = requiredRole ? protectPage(requiredRole) : Promise.resolve(null);

if (requiredRole && supabaseClient) {
  supabaseClient.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT" && !session) {
      window.location.replace("./login.html");
    }
  });
}

window.CampusFlowAuth = Object.freeze({
  client: supabaseClient,
  ready: authReady,
  getProfile,
  routeForProfile,
  signOut
});

if (!requiredRole && (document.body.dataset.authPage === "login" || document.body.dataset.authPage === "register")) {
  redirectExistingSession().catch((error) => {
    const form = document.querySelector("[data-auth-form]");
    if (form) {
      setFormStatus(form, friendlyAuthError(error), "error");
    }
  });
}

document.querySelectorAll("[data-auth-form]").forEach((form) => {
  if (!supabaseClient) {
    setFormStatus(form, unavailableMessage(), "error");
  }
});
