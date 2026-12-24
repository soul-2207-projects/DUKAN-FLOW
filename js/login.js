import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { slugify, toast } from "./utils.js";

const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const loginForm = document.querySelector("#login-form");
const signupForm = document.querySelector("#signup-form");
const authMessage = document.querySelector("#auth-message");
const authTabs = document.querySelector("#auth-tabs");
const resetView = document.querySelector("#reset-view");
const resetForm = document.querySelector("#reset-form");
const resetMessage = document.querySelector("#reset-message");
const recoveryView = document.querySelector("#recovery-view");
const recoveryForm = document.querySelector("#recovery-form");
const recoveryMessage = document.querySelector("#recovery-message");
let recoveryMode = hasRecoveryMarker();

function selectAuthTab(view) {
  const loginSelected = view === "login";
  authTabs.hidden = false;
  document.querySelectorAll("[data-auth-tab]").forEach((tab) => {
    const selected = tab.dataset.authTab === view;
    tab.classList.toggle("active", selected);
    tab.setAttribute("aria-selected", String(selected));
  });
  loginForm.hidden = !loginSelected;
  signupForm.hidden = loginSelected;
  resetView.hidden = true;
  recoveryView.hidden = true;
  authMessage.textContent = "";
}

function hasRecoveryMarker() {
  const hash = new URLSearchParams(location.hash.slice(1));
  const query = new URLSearchParams(location.search);
  return hash.get("type") === "recovery" || query.get("type") === "recovery";
}

function showResetView() {
  authTabs.hidden = true;
  loginForm.hidden = true;
  signupForm.hidden = true;
  recoveryView.hidden = true;
  resetView.hidden = false;
  resetMessage.textContent = "";
  const loginEmail = loginForm.elements.email.value.trim();
  if (loginEmail) resetForm.elements.email.value = loginEmail;
  resetForm.elements.email.focus();
}

function showRecoveryView() {
  recoveryMode = true;
  authTabs.hidden = true;
  loginForm.hidden = true;
  signupForm.hidden = true;
  resetView.hidden = true;
  recoveryView.hidden = false;
  recoveryMessage.textContent = "";
  recoveryForm.elements.password.focus();
}

document.querySelectorAll("[data-auth-tab]").forEach((tab) => {
  tab.addEventListener("click", () => selectAuthTab(tab.dataset.authTab));
});

document.querySelector("#forgot-password").addEventListener("click", showResetView);
document.querySelector("#reset-back").addEventListener("click", () => selectAuthTab("login"));

supabase.auth.onAuthStateChange((event) => {
  if (event === "PASSWORD_RECOVERY") showRecoveryView();
});

async function redirectForUser(user) {
  const { data: profile, error } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (error) throw error;
  if (!profile) throw new Error("Your partner profile is not available yet. Please contact support.");
  location.href = profile?.role === "super_admin" ? "superadmin.html" : "admin.html";
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = loginForm.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Signing in…";
  authMessage.textContent = "";
  try {
    const form = new FormData(loginForm);
    const { data, error } = await supabase.auth.signInWithPassword({
      email: String(form.get("email")).trim(),
      password: String(form.get("password"))
    });
    if (error) throw error;
    if (!data.user) throw new Error("Login completed without a user session.");
    await redirectForUser(data.user);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to sign in.";
    authMessage.textContent = message;
    toast(message, "error");
  } finally {
    button.disabled = false;
    button.textContent = "Login";
  }
});

resetForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = resetForm.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Sending...";
  resetMessage.classList.remove("success");
  resetMessage.textContent = "";
  try {
    const email = String(new FormData(resetForm).get("email")).trim();
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin + "/login.html"
    });
    if (error) throw error;
    resetMessage.classList.add("success");
    resetMessage.textContent = "Password reset link sent! Check your email inbox or spam folder.";
  } catch (error) {
    resetMessage.textContent = error instanceof Error ? error.message : "Unable to send a reset link.";
  } finally {
    button.disabled = false;
    button.textContent = "Send Reset Link";
  }
});

recoveryForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = recoveryForm.querySelector('button[type="submit"]');
  const form = new FormData(recoveryForm);
  const password = String(form.get("password"));
  const confirmPassword = String(form.get("confirm_password"));
  recoveryMessage.classList.remove("success");
  if (password !== confirmPassword) {
    recoveryMessage.textContent = "Passwords do not match.";
    return;
  }
  button.disabled = true;
  button.textContent = "Updating...";
  recoveryMessage.textContent = "";
  try {
    const { data, error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
    if (!data.user) throw new Error("Password updated without an active user session.");
    recoveryMessage.classList.add("success");
    recoveryMessage.textContent = "Password updated successfully. Redirecting to your dashboard...";
    window.setTimeout(async () => {
      try {
        await redirectForUser(data.user);
      } catch (redirectError) {
        recoveryMessage.classList.remove("success");
        recoveryMessage.textContent = redirectError instanceof Error
          ? `Password updated, but ${redirectError.message}`
          : "Password updated, but unable to load your dashboard.";
        button.disabled = false;
        button.textContent = "Update Password";
      }
    }, 900);
  } catch (error) {
    recoveryMessage.textContent = error instanceof Error ? error.message : "Unable to update your password.";
    button.disabled = false;
    button.textContent = "Update Password";
  }
});

signupForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(signupForm);
  const email = String(form.get("email")).trim();
  const shopName = String(form.get("shop_name")).trim();
  const { data, error } = await supabase.auth.signUp({
    email,
    password: String(form.get("password"))
  });
  if (error) return toast(error.message, "error");
  toast("Activation submitted. Confirm your email if required.");
  if (data.user) {
    const slug = `${slugify(shopName)}-${crypto.randomUUID().slice(0, 4)}`;
    await supabase.from("shops").insert({
      name: shopName,
      slug,
      owner_email: email,
      owner_id: data.user.id,
      subscription_status: "trial",
      is_open: true
    });
    await redirectForUser(data.user);
  }
});

supabase.auth.getSession().then(async ({ data }) => {
  if (data.session && !recoveryMode) {
    try {
      await redirectForUser(data.session.user);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to load your partner profile.";
      authMessage.textContent = message;
      toast(message, "error");
    }
  }
});

if (recoveryMode) showRecoveryView();
else selectAuthTab("login");
