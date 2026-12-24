import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { esc, formatINR, slugify, toast, compressImage, shopMonogram } from "./utils.js";

const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const app = document.querySelector("#superadmin-app");
const shopThemes = [
  ["zomato-coral", "Classic Coral", "Coral red"],
  ["blinkit-green", "Fresh Green", "Grocery green"],
  ["diwali-gold", "Diwali Gold", "Maroon & gold"],
  ["christmas-eve", "Christmas Eve", "Pine green"],
  ["holi-fest", "Holi Fest", "Vibrant magenta"],
  ["eid-emerald", "Eid Emerald", "Emerald & gold"],
  ["midnight-canteen", "Midnight Canteen", "Night mode"]
];
const duplicateOwnerEmailMessage = "This owner email is already assigned to another shop. Please use a different email.";

async function init() {
  document.querySelector("#superadmin-logout").addEventListener("click", logout);
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) return location.href = "login.html";
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", sessionData.session.user.id).maybeSingle();
  if (profile?.role !== "super_admin") return location.href = "admin.html";
  render();
}

async function logout() {
  const { error } = await supabase.auth.signOut();
  if (error) return toast(error.message, "error");
  app.replaceChildren();
  window.location.replace("login.html");
}

async function render() {
  app.innerHTML = `
    <header class="admin-head"><div><small>DukanFlow</small><h1>Super Admin</h1></div><button class="btn btn-primary" id="onboard">+ 5-Minute Onboard</button></header>
    <div id="kpis" class="kpi-grid"><div class="kpi"><small>Loading</small><strong>—</strong></div></div>
    <div id="shops-list" style="margin-top:14px"><div class="skeleton"></div></div>`;
  document.querySelector("#onboard").addEventListener("click", openOnboard);
  const [{ data: shops }, { count: orderCount }] = await Promise.all([
    supabase.from("shops").select("*").order("created_at", { ascending: false }),
    supabase.from("orders").select("id", { count: "exact", head: true })
  ]);
  const rows = shops || [];
  const active = rows.filter((shop) => shop.subscription_status === "active").length;
  const trial = rows.filter((shop) => shop.subscription_status === "trial").length;
  const paused = rows.filter((shop) => shop.subscription_status === "paused").length;
  document.querySelector("#kpis").innerHTML = `
    <div class="kpi"><small>Total Shops</small><strong>${rows.length}</strong></div>
    <div class="kpi"><small>Active / Trial</small><strong>${active} / ${trial}</strong></div>
    <div class="kpi"><small>Paused</small><strong>${paused}</strong></div>
    <div class="kpi"><small>Total Orders</small><strong>${orderCount || 0}</strong></div>`;
  document.querySelector("#shops-list").innerHTML = rows.map((shop) => `
    <article class="panel-card" data-shop="${esc(shop.id)}">
      <header class="super-shop-header">${shopLogoMarkup(shop, "super-shop-logo")}<strong>${esc(shop.name)}</strong><span class="status-badge ${esc(shop.subscription_status)}">${esc(shop.subscription_status[0].toUpperCase() + shop.subscription_status.slice(1))}</span></header>
      <small>${esc(shop.owner_email || "")} · Renews ${esc(shop.subscription_ends_at ? new Date(shop.subscription_ends_at).toLocaleDateString("en-IN") : "—")}</small>
      <div class="activation-pin-row"><div><small>SHOP ACTIVATION PIN</small><code>${esc(shop.activation_pin || "Not set")}</code></div><button class="btn btn-outline" type="button" data-copy-activation-pin="${esc(shop.activation_pin || "")}" ${shop.activation_pin ? "" : "disabled"}>Copy PIN</button></div>
      <div class="order-actions">
        <button class="btn btn-outline" data-edit> Edit Shop</button>
        <button class="btn btn-outline" data-pause>${shop.subscription_status === "paused" ? "Activate" : "Pause"}</button>
        <button class="btn btn-outline" data-extend>Extend +30 Days</button>
        <a class="btn btn-outline" style="text-align:center;text-decoration:none" href="index.html?shop=${encodeURIComponent(shop.slug)}" target="_blank">Open Storefront</a>
        <a class="btn btn-primary" style="text-align:center;text-decoration:none" href="admin.html?shop=${encodeURIComponent(shop.id)}">Manage Stock / Scan Bill</a>
      </div>
    </article>`).join("") || `<div class="empty-state">No shops onboarded</div>`;
  document.querySelectorAll("[data-shop]").forEach((card) => {
    card.querySelector("[data-edit]").addEventListener("click", () => openEditShop(rows.find((item) => item.id === card.dataset.shop)));
    card.querySelector("[data-pause]").addEventListener("click", () => togglePause(card.dataset.shop));
    card.querySelector("[data-extend]").addEventListener("click", () => extendShop(card.dataset.shop));
  });
  document.querySelectorAll("[data-copy-activation-pin]").forEach((button) => button.addEventListener("click", () => {
    copyActivationPin(button.dataset.copyActivationPin);
  }));
  bindLogoFallbacks(document.querySelector("#shops-list"), rows);
}

async function togglePause(id) {
  const { data: shop } = await supabase.from("shops").select("subscription_status").eq("id", id).single();
  const next = shop.subscription_status === "paused" ? "active" : "paused";
  const { error } = await supabase.from("shops").update({ subscription_status: next }).eq("id", id);
  if (error) toast(error.message, "error"); else { toast(next === "paused" ? "Shop paused" : "Shop activated"); render(); }
}

async function extendShop(id) {
  const { data: shop } = await supabase.from("shops").select("subscription_ends_at").eq("id", id).single();
  const base = shop.subscription_ends_at && new Date(shop.subscription_ends_at) > new Date()
    ? new Date(shop.subscription_ends_at) : new Date();
  base.setDate(base.getDate() + 30);
  const { error } = await supabase.from("shops").update({
    subscription_status: "active", subscription_ends_at: base.toISOString()
  }).eq("id", id);
  if (error) toast(error.message, "error"); else { toast("Subscription extended by 30 days"); render(); }
}

function openOnboard() {
  const backdrop = document.createElement("div");
  backdrop.className = "bottom-sheet-backdrop";
  backdrop.innerHTML = `<section class="bottom-sheet"><div class="sheet-grip"></div>
    <div class="sheet-head"><h3>Quick Onboard</h3><button class="icon-btn" id="close-onboard" aria-label="Close"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <form id="onboard-form" class="form-grid">
      <label>Shop Name<input name="name" required></label>
      <label>Owner Email<input name="email" type="email" required></label>
      <label>Shop Type<select name="type"><option>Kirana Store</option><option>Bakery</option><option>Dairy</option><option>Tiffin</option><option>College Canteen</option></select></label>
      <label>WhatsApp Number<input name="whatsapp" pattern="[0-9]{10,12}"></label>
      <label>Address<textarea name="address"></textarea></label>
      <div class="logo-control"><strong>Shop Logo</strong><div class="logo-control-row"><span id="onboard-logo-preview" class="profile-shop-logo logo-monogram">SH</span><div><label class="btn btn-outline logo-upload-label" for="onboard-logo-file">Upload Logo</label><input id="onboard-logo-file" name="logo" type="file" accept="image/*" hidden><button class="btn btn-outline" type="button" id="onboard-remove-logo" disabled>Remove Logo</button></div></div></div>
      <label><input type="checkbox" name="suffix" checked> Add 4-character slug suffix</label>
      <button class="btn btn-primary" type="submit">Create Shop</button>
    </form><div id="onboard-result"></div></section>`;
  document.body.appendChild(backdrop);
  backdrop.querySelector("#close-onboard").addEventListener("click", () => backdrop.remove());
  backdrop.querySelector("#onboard-logo-file").addEventListener("change", () => {
    const file = backdrop.querySelector("#onboard-logo-file").files?.[0];
    if (!file) return;
    const preview = backdrop.querySelector("#onboard-logo-preview");
    preview.classList.remove("logo-monogram");
    preview.innerHTML = "";
    const image = document.createElement("img");
    image.src = URL.createObjectURL(file);
    image.alt = "Shop logo preview";
    image.onload = () => URL.revokeObjectURL(image.src);
    preview.appendChild(image);
    backdrop.querySelector("#onboard-remove-logo").disabled = false;
  });
  backdrop.querySelector("#onboard-remove-logo").addEventListener("click", () => {
    backdrop.querySelector("#onboard-logo-file").value = "";
    const preview = backdrop.querySelector("#onboard-logo-preview");
    preview.classList.add("logo-monogram");
    preview.textContent = "SH";
    backdrop.querySelector("#onboard-remove-logo").disabled = true;
  });
  backdrop.querySelector("#onboard-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const ownerEmail = String(form.get("email")).trim().toLowerCase();
    const { data: matchingShops, error: ownerEmailError } = await supabase.from("shops")
      .select("id")
      .ilike("owner_email", escapeLikePattern(ownerEmail))
      .limit(1);
    if (ownerEmailError) return toast(ownerEmailError.message, "error");
    if (matchingShops?.length) return toast(duplicateOwnerEmailMessage, "error");
    let slug = slugify(form.get("name"));
    if (form.get("suffix")) slug += `-${crypto.randomUUID().slice(0,4).toLowerCase()}`;
    const end = new Date(); end.setDate(end.getDate() + 30);
    const { data: shop, error } = await supabase.from("shops").insert({
      name: form.get("name"), slug, owner_email: ownerEmail,
      shop_type: form.get("type"), whatsapp_number: form.get("whatsapp"),
      address: form.get("address"), subscription_status: "trial",
      subscription_ends_at: end.toISOString(), is_open: true
    }).select("*").single();
    if (error) return toast(error.message, "error");
    const logoFile = form.get("logo");
    if (logoFile instanceof File && logoFile.size) {
      try {
        shop.logo_url = await uploadShopLogo(shop.id, logoFile);
      } catch (uploadError) {
        toast(uploadError instanceof Error ? uploadError.message : "Logo upload failed", "error");
      }
    }
    const url = `${location.origin}${location.pathname.replace("superadmin.html","")}index.html?shop=${encodeURIComponent(slug)}`;
    backdrop.querySelector("#onboard-result").innerHTML = `
      <div class="panel-card onboard-success-card"><strong>Shop created</strong><p><a href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a></p><div class="activation-pin-row"><div><small>SHOP ACTIVATION PIN</small><code>${esc(shop.activation_pin || "Not set")}</code></div><button class="btn btn-outline" id="copy-onboard-pin" type="button" ${shop.activation_pin ? "" : "disabled"}>Copy PIN</button></div><div id="onboard-qr"></div></div>`;
    new QRCode(backdrop.querySelector("#onboard-qr"), { text: url, width: 180, height: 180 });
    backdrop.querySelector("#copy-onboard-pin").addEventListener("click", () => copyActivationPin(shop.activation_pin));
    toast("Shop onboarded"); render();
  });
}

function shopLogoMarkup(shop, className) {
  return shop.logo_url
    ? `<img class="${className}" data-logo-shop="${esc(shop.id)}" src="${esc(shop.logo_url)}" alt="${esc(shop.name)} logo">`
    : `<span class="${className} logo-monogram" aria-label="${esc(shop.name)}">${esc(shopMonogram(shop.name))}</span>`;
}

function bindLogoFallbacks(root, shops) {
  root.querySelectorAll("img.super-shop-logo").forEach((image) => {
    image.addEventListener("error", () => {
      const shop = shops.find((item) => item.id === image.dataset.logoShop);
      const fallback = document.createElement("span");
      fallback.className = `${image.className} logo-monogram`;
      fallback.textContent = shopMonogram(shop?.name);
      image.replaceWith(fallback);
    }, { once: true });
  });
}

async function uploadShopLogo(shopId, file) {
  const image = await compressImage(file);
  const path = `${shopId}/logo.jpg`;
  const { error: uploadError } = await supabase.storage.from("product-images").upload(path, image, {
    contentType: "image/jpeg",
    upsert: true
  });
  if (uploadError) throw new Error(uploadError.message);
  const logoUrl = `${supabase.storage.from("product-images").getPublicUrl(path).data.publicUrl}?v=${Date.now()}`;
  const { error: updateError } = await supabase.from("shops").update({ logo_url: logoUrl }).eq("id", shopId);
  if (updateError) throw new Error(updateError.message);
  return logoUrl;
}

function openEditShop(shop) {
  if (!shop) return;
  const backdrop = document.createElement("div");
  backdrop.className = "bottom-sheet-backdrop";
  backdrop.innerHTML = `<section class="bottom-sheet"><div class="sheet-grip"></div>
    <div class="sheet-head"><h3>Edit Shop</h3><button class="icon-btn" id="close-edit-shop" aria-label="Close"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <form id="edit-shop-form" class="form-grid">
      <label>Shop Name<input name="name" value="${esc(shop.name)}" required></label>
      <label>Owner Email<input name="owner_email" type="email" value="${esc(shop.owner_email || "")}"></label>
      <label>UPI ID<input name="upi_id" value="${esc(shop.upi_id || "")}"></label>
      <label>WhatsApp Number<input name="whatsapp_number" value="${esc(shop.whatsapp_number || "")}" pattern="[0-9]{10,12}"></label>
      <label>Address<textarea name="address">${esc(shop.address || "")}</textarea></label>
      <div class="logo-control"><strong>Shop Logo</strong><div class="logo-control-row"><span id="edit-logo-preview">${shopLogoMarkup(shop, "profile-shop-logo")}</span><div><label class="btn btn-outline logo-upload-label" for="edit-shop-logo">Upload / Change Logo</label><input id="edit-shop-logo" name="logo" type="file" accept="image/*" hidden><button class="btn btn-outline" type="button" id="edit-remove-logo">${shop.logo_url ? "Remove Logo" : "Logo Removed"}</button></div></div></div>
      ${themeChooserMarkup(shop.theme_key)}
      <label class="theme-banner-field">Festive Banner<input name="festive_banner" value="${esc(shop.festive_banner || "")}" maxlength="120" placeholder="e.g. Diwali special — free delivery today"></label>
      <button class="btn btn-primary" type="submit">Save Shop</button>
    </form></section>`;
  document.body.appendChild(backdrop);
  const form = backdrop.querySelector("#edit-shop-form");
  bindThemeChooser(form);
  backdrop.querySelector("#close-edit-shop").addEventListener("click", () => backdrop.remove());
  const preview = backdrop.querySelector("#edit-logo-preview");
  backdrop.querySelector("#edit-shop-logo").addEventListener("change", (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    form.dataset.removeLogo = "false";
    const image = document.createElement("img");
    image.className = "profile-shop-logo";
    image.alt = `${shop.name} logo`;
    image.src = URL.createObjectURL(file);
    image.onload = () => URL.revokeObjectURL(image.src);
    preview.replaceChildren(image);
    backdrop.querySelector("#edit-remove-logo").textContent = "Remove Logo";
  });
  backdrop.querySelector("#edit-remove-logo").addEventListener("click", () => {
    form.dataset.removeLogo = form.dataset.removeLogo === "true" ? "false" : "true";
    const removing = form.dataset.removeLogo === "true";
    if (removing) backdrop.querySelector("#edit-shop-logo").value = "";
    preview.innerHTML = removing
      ? `<span class="profile-shop-logo logo-monogram">${esc(shopMonogram(shop.name))}</span>`
      : shopLogoMarkup(shop, "profile-shop-logo");
    backdrop.querySelector("#edit-remove-logo").textContent = removing ? "Keep Current Logo" : "Remove Logo";
    bindLogoFallbacks(preview, [shop]);
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = new FormData(form);
    const ownerEmail = String(values.get("owner_email") || "").trim().toLowerCase();
    if (ownerEmail) {
      const { data: matchingShops, error: ownerEmailError } = await supabase.from("shops")
        .select("id")
        .ilike("owner_email", escapeLikePattern(ownerEmail))
        .neq("id", shop.id)
        .limit(1);
      if (ownerEmailError) return toast(ownerEmailError.message, "error");
      if (matchingShops?.length) return toast(duplicateOwnerEmailMessage, "error");
    }
    const payload = {
      name: values.get("name"),
      owner_email: ownerEmail || null,
      upi_id: values.get("upi_id") || null,
      whatsapp_number: values.get("whatsapp_number") || null,
      address: values.get("address") || null,
      theme_key: values.get("theme_key"),
      festive_banner: String(values.get("festive_banner") || "").trim() || null
    };
    const logoFile = values.get("logo");
    try {
      if (logoFile instanceof File && logoFile.size) payload.logo_url = await uploadShopLogo(shop.id, logoFile);
      else if (form.dataset.removeLogo === "true") {
        const { error: updateError } = await supabase.from("shops").update({ logo_url: null }).eq("id", shop.id);
        if (updateError) throw new Error(updateError.message);
        payload.logo_url = null;
        const { error: removeError } = await supabase.storage.from("product-images").remove([`${shop.id}/logo.jpg`]);
        if (removeError) toast(`Logo link removed, but stored image cleanup failed: ${removeError.message}`, "error");
      }
      const { error } = await supabase.from("shops").update(payload).eq("id", shop.id);
      if (error) throw new Error(error.message);
      backdrop.remove();
      toast("Shop details updated");
      render();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Shop update failed", "error");
    }
  });
}

function themeChooserMarkup(currentTheme = "zomato-coral") {
  const selectedTheme = shopThemes.some(([key]) => key === currentTheme) ? currentTheme : "zomato-coral";
  return `<fieldset class="theme-settings"><legend>Storefront Theme</legend><div class="theme-choice-grid">${shopThemes.map(([key, name, detail]) => `
    <button class="theme-choice ${key === selectedTheme ? "active" : ""}" type="button" data-theme-choice="${key}" aria-pressed="${key === selectedTheme}">
      <span class="theme-preview theme-preview-${key}" aria-hidden="true"><i></i><b></b></span><strong>${esc(name)}</strong><small>${esc(detail)}</small>
    </button>`).join("")}</div><input type="hidden" name="theme_key" value="${selectedTheme}"></fieldset>`;
}

function bindThemeChooser(form) {
  const themeInput = form.elements.theme_key;
  form.querySelectorAll("[data-theme-choice]").forEach((button) => button.addEventListener("click", () => {
    themeInput.value = button.dataset.themeChoice;
    form.querySelectorAll("[data-theme-choice]").forEach((choice) => {
      const selected = choice === button;
      choice.classList.toggle("active", selected);
      choice.setAttribute("aria-pressed", String(selected));
    });
  }));
}

function escapeLikePattern(value) {
  return value.replace(/[\\%_]/g, "\\$&");
}

async function copyActivationPin(pin) {
  if (!pin) return toast("No activation PIN is available.", "error");
  let copied = false;
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(pin);
      copied = true;
    } catch {
      copied = false;
    }
  }
  if (!copied) {
    const input = document.createElement("textarea");
    input.value = pin;
    input.style.position = "fixed";
    input.style.opacity = "0";
    document.body.appendChild(input);
    input.select();
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    } finally {
      input.remove();
    }
  }
  if (!copied) return toast("Unable to copy activation PIN. Please copy it manually.", "error");
  toast("Activation PIN copied");
}

init();
