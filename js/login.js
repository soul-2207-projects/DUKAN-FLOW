import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { slugify, toast } from "./utils.js";

const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const loginForm = document.querySelector("#login-form");
const signupForm = document.querySelector("#signup-form");

document.querySelectorAll("[data-auth-tab]").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll("[data-auth-tab]").forEach((item) => item.classList.remove("active"));
    tab.classList.add("active");
    loginForm.hidden = tab.dataset.authTab !== "login";
    signupForm.hidden = tab.dataset.authTab !== "signup";
  });
});

async function redirectForUser(user) {
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  location.href = profile?.role === "super_admin" ? "superadmin.html" : "admin.html";
}

loginForm.addEventListener("submit", async (event) => {
  event.preventEvent?.();
  event.preventDefault();
  const form = new FormData(loginForm);
  const { data, error } = await supabase.auth.signInWithPassword({
    email: String(form.get("email")).trim(),
    password: String(form.get("password"))
  });
  if (error) return toast(error.message, "error");
  await redirectForUser(data.user);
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
  if (data.session) await redirectForUser(data.session.user);
});
