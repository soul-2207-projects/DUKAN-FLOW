import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { toast } from "./utils.js";

const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const loginForm = document.querySelector("#login-form");
const authMessage = document.querySelector("#auth-message");
const loginView = document.querySelector("#login-view");
const resetView = document.querySelector("#reset-view");
const resetForm = document.querySelector("#reset-form");
const resetMessage = document.querySelector("#reset-message");
const recoveryView = document.querySelector("#recovery-view");
const recoveryForm = document.querySelector("#recovery-form");
const recoveryMessage = document.querySelector("#recovery-message");
let recoveryMode = hasRecoveryMarker();
const pausedAccountMessage = "Your shop account is currently paused. Please renew your subscription to reactivate access.";
const adminOrderReturnPathKey = "dukanflow_admin_order_return_to";

supabase.auth.onAuthStateChange((event) => {
  if (event === "PASSWORD_RECOVERY" || hasRecoveryMarker()) showRecoveryView();
});

function showAuthView(view) {
  loginView.hidden = view !== "login";
  resetView.hidden = view !== "reset";
  recoveryView.hidden = view !== "recovery";
  authMessage.textContent = "";
  authMessage.classList.remove("error-box");
}

function showPausedAccountMessage() {
  showAuthView("login");
  authMessage.classList.add("error-box");
  authMessage.textContent = pausedAccountMessage;
}

function hasRecoveryMarker() {
  return window.location.hash.includes("type=recovery") ||
    new URLSearchParams(window.location.search).get("recovery") === "1";
}

function showResetView() {
  showAuthView("reset");
  resetMessage.textContent = "";
  const loginEmail = loginForm.elements.email.value.trim();
  if (loginEmail) resetForm.elements.email.value = loginEmail;
  resetForm.elements.email.focus();
}

function showRecoveryView() {
  recoveryMode = true;
  showAuthView("recovery");
  recoveryMessage.textContent = "";
  recoveryForm.elements.password.focus();
}

document.querySelector("#forgot-password").addEventListener("click", showResetView);
document.querySelector("#reset-back").addEventListener("click", () => showAuthView("login"));

document.querySelector("#toggle-login-password").addEventListener("click", (event) => {
  const button = event.currentTarget;
  const passwordInput = loginForm.elements.password;
  const showing = passwordInput.type === "password";
  passwordInput.type = showing ? "text" : "password";
  button.setAttribute("aria-pressed", String(showing));
  button.setAttribute("aria-label", showing ? "Hide password" : "Show password");
  button.innerHTML = showing
    ? `<svg class="svg-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8"/><path d="M9.9 5.2A11 11 0 0112 5c6.5 0 10 7 10 7a15 15 0 01-3 3.9M6.2 6.2C3.5 8 2 12 2 12s3.5 7 10 7a10 10 0 004.1-.9"/></svg>`
    : `<svg class="svg-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>`;
});

async function redirectForUser(user) {
  const { data: profile, error } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (error) throw error;
  if (!profile) throw new Error("Your partner profile is not available yet. Please contact support.");
  if (profile.role === "shopkeeper") {
    let shopQuery = supabase.from("shops").select("subscription_status");
    shopQuery = user.email
      ? shopQuery.or(`owner_id.eq.${user.id},owner_email.ilike.${escapeLikePattern(user.email)}`)
      : shopQuery.eq("owner_id", user.id);
    const { data: shops, error: shopError } = await shopQuery;
    if (shopError) throw shopError;
    if (!(shops || []).some((shop) => ["active", "trial"].includes(shop.subscription_status))) {
      const { error: signOutError } = await supabase.auth.signOut();
      showPausedAccountMessage();
      if (signOutError) toast(signOutError.message, "error");
      return;
    }
  }
  if (profile?.role === "super_admin") {
    try {
      sessionStorage.removeItem(adminOrderReturnPathKey);
    } catch (error) {
      console.error("Could not clear the requested admin order link.", error);
    }
    location.href = "/superadmin";
    return;
  }
  location.href = profile?.role === "shopkeeper" ? consumeAdminOrderReturnPath() : "/admin";
}

function consumeAdminOrderReturnPath() {
  let returnPath;
  try {
    returnPath = sessionStorage.getItem(adminOrderReturnPathKey);
    sessionStorage.removeItem(adminOrderReturnPathKey);
  } catch (error) {
    console.error("Could not restore the requested admin order link.", error);
    return "/admin";
  }
  if (!returnPath) return "/admin";

  const destination = new URL(returnPath, window.location.origin);
  if (destination.origin !== window.location.origin ||
      destination.pathname !== "/admin" ||
      !destination.searchParams.has("order")) return "/admin";
  return `${destination.pathname}${destination.search}`;
}

function escapeLikePattern(value) {
  return value.replace(/[\\%_]/g, "\\$&");
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = loginForm.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Signing in…";
  authMessage.textContent = "";
  authMessage.classList.remove("error-box");
  try {
    const form = new FormData(loginForm);
    const { data, error } = await supabase.auth.signInWithPassword({
      email: String(form.get("email")).trim().toLowerCase(),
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
      redirectTo: `${window.location.origin}/login?recovery=1`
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
    recoveryMode = false;
    const url = new URL(window.location.href);
    url.searchParams.delete("recovery");
    if (url.hash.includes("type=recovery")) url.hash = "";
    window.history.replaceState(null, "", url);
    toast("Password updated successfully. Please sign in with your new password.");
    showAuthView("login");
  } catch (error) {
    recoveryMessage.textContent = error instanceof Error ? error.message : "Unable to update your password.";
    button.disabled = false;
    button.textContent = "Update Password";
  }
});

supabase.auth.getSession().then(async ({ data }) => {
  if (data.session && !recoveryMode && new URLSearchParams(location.search).get("reason") !== "paused") {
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
else showAuthView("login");
if (!recoveryMode && new URLSearchParams(location.search).get("reason") === "paused") {
  showPausedAccountMessage();
}
