import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { slugify, toast } from "./utils.js";

const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const loginForm = document.querySelector("#login-form");
const signupForm = document.querySelector("#signup-form");
const authMessage = document.querySelector("#auth-message");

function selectAuthTab(view) {
  const loginSelected = view === "login";
  document.querySelectorAll("[data-auth-tab]").forEach((tab) => {
    const selected = tab.dataset.authTab === view;
    tab.classList.toggle("active", selected);
    tab.setAttribute("aria-selected", String(selected));
  });
  loginForm.hidden = !loginSelected;
  signupForm.hidden = loginSelected;
  authMessage.textContent = "";
}

document.querySelectorAll("[data-auth-tab]").forEach((tab) => {
  tab.addEventListener("click", () => selectAuthTab(tab.dataset.authTab));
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
  if (data.session) {
    try {
      await redirectForUser(data.session.user);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to load your partner profile.";
      authMessage.textContent = message;
      toast(message, "error");
    }
  }
});

selectAuthTab("login");
