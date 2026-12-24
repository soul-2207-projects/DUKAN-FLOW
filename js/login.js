import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { toast } from "./utils.js";

const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const loginForm = document.querySelector("#login-form");
const signupForm = document.querySelector("#signup-form");
const authMessage = document.querySelector("#auth-message");
const loginView = document.querySelector("#login-view");
const resetView = document.querySelector("#reset-view");
const resetForm = document.querySelector("#reset-form");
const resetMessage = document.querySelector("#reset-message");
const recoveryView = document.querySelector("#recovery-view");
const recoveryForm = document.querySelector("#recovery-form");
const recoveryMessage = document.querySelector("#recovery-message");
const activationView = document.querySelector("#activation-view");
const activationVerifyForm = document.querySelector("#activation-verify-form");
const activationVerifyMessage = document.querySelector("#activation-verify-message");
const activationAccountMessage = document.querySelector("#activation-account-message");
const authFooter = document.querySelector("#auth-footer");
let recoveryMode = hasRecoveryMarker();
let verifiedActivation = null;
const pausedAccountMessage = "Your shop account is currently paused. Please renew your subscription to reactivate access.";

function showAuthView(view) {
  loginView.hidden = view !== "login";
  resetView.hidden = view !== "reset";
  recoveryView.hidden = view !== "recovery";
  activationView.hidden = view !== "activation";
  authFooter.hidden = view !== "login";
  authMessage.textContent = "";
  authMessage.classList.remove("error-box");
}

function showPausedAccountMessage() {
  showAuthView("login");
  authMessage.classList.add("error-box");
  authMessage.textContent = pausedAccountMessage;
}

function hasRecoveryMarker() {
  const hash = new URLSearchParams(location.hash.slice(1));
  const query = new URLSearchParams(location.search);
  return hash.get("type") === "recovery" || query.get("type") === "recovery";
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

function showActivationView() {
  verifiedActivation = null;
  activationVerifyForm.hidden = false;
  signupForm.hidden = true;
  activationVerifyMessage.textContent = "";
  activationAccountMessage.textContent = "";
  showAuthView("activation");
  activationVerifyForm.elements.email.focus();
}

document.querySelector("#forgot-password").addEventListener("click", showResetView);
document.querySelector("#reset-back").addEventListener("click", () => showAuthView("login"));
document.querySelector("#open-activation").addEventListener("click", showActivationView);
document.querySelector("#activation-back").addEventListener("click", () => showAuthView("login"));
document.querySelector("#activation-edit").addEventListener("click", () => {
  verifiedActivation = null;
  activationVerifyForm.hidden = false;
  signupForm.hidden = true;
  activationAccountMessage.textContent = "";
  activationVerifyForm.elements.email.focus();
});
activationVerifyForm.elements.pin.addEventListener("input", (event) => {
  event.currentTarget.value = event.currentTarget.value.replace(/\D/g, "").slice(0, 6);
});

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

supabase.auth.onAuthStateChange((event) => {
  if (event === "PASSWORD_RECOVERY") showRecoveryView();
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
  location.href = profile?.role === "super_admin" ? "superadmin.html" : "admin.html";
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

activationVerifyForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = activationVerifyForm.querySelector('button[type="submit"]');
  const values = new FormData(activationVerifyForm);
  const email = String(values.get("email")).trim();
  const pin = String(values.get("pin")).trim();
  button.disabled = true;
  button.textContent = "Verifying...";
  activationVerifyMessage.classList.remove("success");
  activationVerifyMessage.textContent = "";
  try {
    const { data, error } = await supabase.rpc("verify_shop_activation_pin", {
      p_email: email,
      p_pin: pin
    });
    if (error) throw error;
    const result = Array.isArray(data) ? data[0] : data;
    if (!result?.valid) throw new Error(result?.reason || "Email or activation PIN is invalid.");
    if (!result.activation_token || !result.shop_name) {
      throw new Error("PIN verification did not return the required shop activation details.");
    }
    verifiedActivation = {
      email,
      shopName: result.shop_name,
      activationToken: result.activation_token
    };
    document.querySelector("#verified-shop-name").textContent = result.shop_name;
    activationVerifyForm.hidden = true;
    signupForm.hidden = false;
    activationAccountMessage.textContent = "";
    signupForm.elements.full_name.focus();
  } catch (error) {
    activationVerifyMessage.textContent = error instanceof Error
      ? error.message
      : "Unable to verify this activation PIN.";
  } finally {
    button.disabled = false;
    button.textContent = "Verify PIN";
  }
});

signupForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = signupForm.querySelector('button[type="submit"]');
  const values = new FormData(signupForm);
  const ownerName = String(values.get("full_name")).trim();
  const password = String(values.get("password"));
  activationAccountMessage.classList.remove("success");
  activationAccountMessage.textContent = "";
  if (!verifiedActivation) {
    activationAccountMessage.textContent = "Verify your shop PIN before creating an account.";
    signupForm.hidden = true;
    activationVerifyForm.hidden = false;
    return;
  }
  button.disabled = true;
  button.textContent = "Activating...";
  try {
    const { data, error } = await supabase.auth.signUp({
      email: verifiedActivation.email,
      password,
      options: { data: { full_name: ownerName, activation_token: verifiedActivation.activationToken } }
    });
    if (error) throw error;
    if (!data.user) throw new Error("Account creation did not return a user.");
    if (data.session) {
      await redirectForUser(data.user);
      return;
    }
    const { data: loginData, error: loginError } = await supabase.auth.signInWithPassword({
      email: verifiedActivation.email,
      password
    });
    if (loginError) {
      if (loginError.code === "email_not_confirmed" || /email not confirmed/i.test(loginError.message)) {
        activationAccountMessage.textContent = "Account created. Check your email for a confirmation link, then return here to log in.";
        return;
      }
      throw loginError;
    }
    if (!loginData.user) throw new Error("Account created, but automatic sign-in did not return a user.");
    await redirectForUser(loginData.user);
  } catch (error) {
    activationAccountMessage.textContent = error instanceof Error
      ? error.message
      : "Unable to activate this shop.";
  } finally {
    button.disabled = false;
    button.textContent = "Activate Shop";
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
