import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { esc, formatINR, slugify, toast, compressImage, uploadProductImage, uploadShopLogo as uploadShopLogoFile, shopMonogram } from "./utils.js";
import { resolveAutoProductImage } from "./foodImages.js";

const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const app = document.querySelector("#superadmin-app");
const temporaryPasswords = new Map();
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
  document.querySelector("#superadmin-change-password").addEventListener("click", openPasswordChange);
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) return location.href = "login.html";
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", sessionData.session.user.id).maybeSingle();
  if (profile?.role !== "super_admin") return location.href = "login.html";
  render();
}

async function logout() {
  const { error } = await supabase.auth.signOut();
  if (error) return toast(error.message, "error");
  app.replaceChildren();
  window.location.replace("login.html");
}

function openPasswordChange() {
  const backdrop = document.createElement("div");
  backdrop.className = "bottom-sheet-backdrop";
  backdrop.innerHTML = `<section class="bottom-sheet" role="dialog" aria-modal="true" aria-labelledby="password-change-title">
    <div class="sheet-grip"></div>
    <div class="sheet-head"><h3 id="password-change-title">Change My Password</h3><button class="icon-btn sheet-close" type="button" aria-label="Close"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <form id="change-password-form" class="form-grid">
      <label>New Password<input type="password" name="password" required minlength="6" autocomplete="new-password"></label>
      <label>Confirm Password<input type="password" name="confirm_password" required minlength="6" autocomplete="new-password"></label>
      <button class="btn btn-primary" type="submit">Update Password</button>
    </form>
  </section>`;
  document.body.appendChild(backdrop);
  backdrop.querySelectorAll(".sheet-close").forEach((button) => button.addEventListener("click", () => backdrop.remove()));
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) backdrop.remove();
  });
  backdrop.querySelector("#change-password-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password"));
    if (password !== String(form.get("confirm_password"))) {
      return toast("Passwords do not match.", "error");
    }
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw new Error(error.message);
      backdrop.remove();
      toast("Super-admin password updated");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Unable to update password.", "error");
      button.disabled = false;
    }
  });
}

async function render() {
  app.innerHTML = `
    <header class="admin-head"><div class="admin-brand"><img class="platform-brand-logo" src="assets/dukanava-logo.png.png" alt=""><div><small>Dukanava</small><h1>Super Admin</h1></div></div><button class="btn btn-primary" id="onboard">+ 5-Minute Onboard</button></header>
    <div id="kpis" class="kpi-grid superadmin-kpis"><div class="kpi"><small>Loading</small><strong>—</strong></div></div>
    <div id="shops-list" style="margin-top:14px"><div class="skeleton"></div></div>`;
  document.querySelector("#onboard").addEventListener("click", openOnboard);
  const [shopsResult, orderCountResult] = await Promise.all([
    supabase.from("shops").select("*").order("created_at", { ascending: false }),
    supabase.from("orders").select("id", { count: "exact", head: true })
  ]);
  if (shopsResult.error) {
    toast(shopsResult.error.message, "error");
    document.querySelector("#shops-list").innerHTML = `<div class="empty-state">Unable to load shops.</div>`;
    return;
  }
  if (orderCountResult.error) toast(orderCountResult.error.message, "error");
  const rows = shopsResult.data || [];
  let orderMetrics = new Map();
  let orderMetricsUnavailable = false;
  try {
    orderMetrics = await loadCompletedOrderMetrics();
  } catch (error) {
    orderMetricsUnavailable = true;
    toast(error instanceof Error ? error.message : "Unable to load shop order revenue.", "error");
  }
  const active = rows.filter((shop) => shop.subscription_status === "active").length;
  const trial = rows.filter((shop) => shop.subscription_status === "trial").length;
  const paused = rows.filter((shop) => shop.subscription_status === "paused").length;
  const mrr = rows
    .filter((shop) => shop.subscription_status === "active")
    .reduce((total, shop) => total + Number(shop.monthly_fee ?? 500), 0);
  document.querySelector("#kpis").innerHTML = `
    <div class="kpi"><small>Total Shops</small><strong>${rows.length}</strong></div>
    <div class="kpi"><small>Active / Trial</small><strong>${active} / ${trial}</strong></div>
    <div class="kpi"><small>Paused</small><strong>${paused}</strong></div>
    <div class="kpi"><small>MRR · Active Shops</small><strong>${formatINR(mrr)}</strong></div>
    <div class="kpi"><small>Total Orders</small><strong>${orderCountResult.error ? "—" : orderCountResult.count || 0}</strong></div>`;
  document.querySelector("#shops-list").innerHTML = rows.map((shop) => {
    const metrics = orderMetrics.get(shop.id) || { count: 0, revenue: 0 };
    const revenueValue = orderMetricsUnavailable ? "Unavailable" : formatINR(metrics.revenue);
    const revenueCount = orderMetricsUnavailable ? "Order metrics could not be loaded" : `${metrics.count} completed/delivered orders`;
    const onboarded = shop.created_at ? new Date(shop.created_at) : null;
    const onboardedDate = onboarded && !Number.isNaN(onboarded.getTime())
      ? onboarded.toLocaleDateString("en-IN")
      : "—";
    const tenureDays = onboarded && !Number.isNaN(onboarded.getTime())
      ? Math.max(0, Math.floor((Date.now() - onboarded.getTime()) / 86400000))
      : null;
    return `
    <article class="panel-card" data-shop="${esc(shop.id)}">
      <header class="super-shop-header">${shopLogoMarkup(shop, "super-shop-logo")}<strong>${esc(shop.name)}</strong><span class="status-badge ${esc(shop.subscription_status)}">${esc(shop.subscription_status[0].toUpperCase() + shop.subscription_status.slice(1))}</span></header>
      <small>${esc(shop.owner_email || "")} · Renews ${esc(shop.subscription_ends_at ? new Date(shop.subscription_ends_at).toLocaleDateString("en-IN") : "—")}</small>
      <div class="super-shop-metrics">
        <div><small>SHOP ORDER REVENUE (GMV)</small><strong>${esc(revenueValue)}</strong><span>${esc(revenueCount)}</span></div>
        <div><small>YOUR SERVICE FEE</small><strong>${formatINR(Number(shop.monthly_fee ?? 500))}/mo</strong></div>
        <div><small>ONBOARDED / TENURE</small><strong>${esc(onboardedDate)} · ${tenureDays === null ? "—" : `${tenureDays} days`}</strong></div>
      </div>
      <div class="order-actions">
        <button class="btn btn-outline" data-edit> Edit Shop</button>
        <button class="btn btn-outline" type="button" data-service-fee>Set Service Fee</button>
        <button class="btn btn-outline" type="button" data-set-shop-password>Set / Reset Password</button>
        <button class="btn btn-outline" type="button" data-copy-login-details>Copy WhatsApp Login Details</button>
        <button class="btn ${shop.online_payment_enabled === true ? "btn-success-outline" : "btn-outline"}" type="button" data-online-payment aria-pressed="${shop.online_payment_enabled === true}">Online Payment: ${shop.online_payment_enabled === true ? "ON" : "OFF"}</button>
        <button class="btn ${shop.subscription_status === "paused" ? "btn-success-outline" : ["active", "trial"].includes(shop.subscription_status) ? "btn-danger-outline" : "btn-outline"}" data-pause ${["active", "trial", "paused"].includes(shop.subscription_status) ? "" : "disabled"}>${shop.subscription_status === "paused" ? "Activate Shop" : ["active", "trial"].includes(shop.subscription_status) ? "Deactivate Shop" : "Expired"}</button>
        <button class="btn btn-outline" data-extend>Extend +30 Days</button>
        <a class="btn btn-outline" style="text-align:center;text-decoration:none" href="index.html?shop=${encodeURIComponent(shop.slug)}" target="_blank">Open Storefront</a>
        <button class="btn btn-primary" type="button" data-shop-tools>Manage Stock</button>
      </div>
    </article>`;
  }).join("") || `<div class="empty-state">No shops onboarded</div>`;
  document.querySelectorAll("[data-shop]").forEach((card) => {
    const shop = rows.find((item) => item.id === card.dataset.shop);
    card.querySelector("[data-edit]").addEventListener("click", () => openEditShop(shop));
    card.querySelector("[data-service-fee]").addEventListener("click", () => openServiceFee(shop));
    card.querySelector("[data-set-shop-password]").addEventListener("click", () => openShopPasswordDialog(shop));
    card.querySelector("[data-copy-login-details]").addEventListener("click", () => {
      const password = temporaryPasswords.get(shop.id);
      if (password) copyWhatsAppLoginDetails(shop, password);
      else openShopPasswordDialog(shop, { copyAfterSave: true });
    });
    card.querySelector("[data-online-payment]").addEventListener("click", (event) => toggleOnlinePayment(card.dataset.shop, event.currentTarget));
    card.querySelector("[data-pause]").addEventListener("click", () => togglePause(card.dataset.shop));
    card.querySelector("[data-extend]").addEventListener("click", () => extendShop(card.dataset.shop));
    card.querySelector("[data-shop-tools]").addEventListener("click", () => openShopTools(shop));
  });
  bindLogoFallbacks(document.querySelector("#shops-list"), rows);
}

function openServiceFee(shop) {
  if (!shop) return;
  const backdrop = document.createElement("div");
  backdrop.className = "bottom-sheet-backdrop";
  backdrop.innerHTML = `<section class="bottom-sheet" role="dialog" aria-modal="true" aria-labelledby="service-fee-title">
    <div class="sheet-grip"></div>
    <div class="sheet-head"><h3 id="service-fee-title">${esc(shop.name)} · Service Fee</h3><button class="icon-btn sheet-close" type="button" aria-label="Close"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <form id="service-fee-form" class="form-grid">
      <label>Monthly Service Fee (₹)<input name="monthly_fee" type="number" min="0" step="0.01" required value="${Number(shop.monthly_fee ?? 500)}"></label>
      <button class="btn btn-primary" type="submit">Save Service Fee</button>
    </form>
  </section>`;
  document.body.appendChild(backdrop);
  backdrop.querySelectorAll(".sheet-close").forEach((button) => button.addEventListener("click", () => backdrop.remove()));
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) backdrop.remove();
  });
  backdrop.querySelector("#service-fee-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = event.currentTarget.elements.monthly_fee;
    const monthlyFee = Number(input.value);
    if (!Number.isFinite(monthlyFee) || monthlyFee < 0) {
      return toast("Enter a valid service fee of zero or more.", "error");
    }
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const { error } = await supabase.from("shops").update({ monthly_fee: monthlyFee }).eq("id", shop.id);
      if (error) throw new Error(error.message);
      backdrop.remove();
      toast("Service fee updated");
      await render();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Unable to update service fee.", "error");
      button.disabled = false;
    }
  });
}

function openShopPasswordDialog(shop, { copyAfterSave = false } = {}) {
  if (!shop) return;
  if (!shop.owner_email) {
    toast("Add an owner email in Edit Shop before setting a password.", "error");
    return;
  }
  const backdrop = document.createElement("div");
  backdrop.className = "bottom-sheet-backdrop";
  backdrop.innerHTML = `<section class="bottom-sheet" role="dialog" aria-modal="true" aria-labelledby="shop-password-title">
    <div class="sheet-grip"></div>
    <div class="sheet-head"><h3 id="shop-password-title">${esc(shop.name)} · Set / Reset Password</h3><button class="icon-btn sheet-close" type="button" aria-label="Close"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <form id="shop-password-form" class="form-grid">
      <label>Temporary Password<input name="password" type="text" required minlength="6" autocomplete="new-password"></label>
      <button class="btn btn-outline" type="button" id="generate-shop-password">Generate Password</button>
      <p id="shop-password-message" class="form-message" role="status" aria-live="polite"></p>
      <button class="btn btn-primary" type="submit">${copyAfterSave ? "Set Password & Copy Login Details" : "Set Temporary Password"}</button>
    </form>
  </section>`;
  document.body.appendChild(backdrop);
  backdrop.querySelectorAll(".sheet-close").forEach((button) => button.addEventListener("click", () => backdrop.remove()));
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) backdrop.remove();
  });
  const form = backdrop.querySelector("#shop-password-form");
  const passwordInput = form.elements.password;
  const message = backdrop.querySelector("#shop-password-message");
  passwordInput.value = generateTemporaryPassword();
  backdrop.querySelector("#generate-shop-password").addEventListener("click", () => {
    passwordInput.value = generateTemporaryPassword();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const password = String(passwordInput.value);
    if (password.length < 6) {
      message.textContent = "Password must be at least 6 characters.";
      return;
    }
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    message.textContent = "";
    try {
      const { data, error } = await supabase.functions.invoke("manage-shop-auth", {
        body: { email: shop.owner_email, password, shop_id: shop.id }
      });
      if (error) throw new Error(error.message);
      if (!data?.ok) throw new Error(data?.error || "Unable to set this shop's password.");
      temporaryPasswords.set(shop.id, password);
      backdrop.remove();
      if (copyAfterSave) await copyWhatsAppLoginDetails(shop, password);
      else toast("Shop password updated");
    } catch (error) {
      message.textContent = error instanceof Error ? error.message : "Unable to set this shop's password.";
      button.disabled = false;
    }
  });
}

function generateTemporaryPassword() {
  const characters = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
  const random = new Uint32Array(12);
  globalThis.crypto.getRandomValues(random);
  return Array.from(random, (value) => characters[value % characters.length]).join("");
}

async function copyWhatsAppLoginDetails(shop, password) {
  const loginUrl = new URL("login.html", window.location.href).href;
  const details = [
    `${shop.name} login details`,
    `Login: ${loginUrl}`,
    `Email: ${shop.owner_email || ""}`,
    `Temporary Password: ${password}`,
    "Please change your password in QR & Profile after signing in."
  ].join("\n");
  let copied = false;
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(details);
      copied = true;
    } catch {
      copied = false;
    }
  }
  if (!copied) {
    const input = document.createElement("textarea");
    input.value = details;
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
  if (!copied) return toast("Could not copy login details. Please copy them manually.", "error");
  toast("Login details copied. Share them with the shopkeeper on WhatsApp.");
}

async function loadCompletedOrderMetrics() {
  const metrics = new Map();
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from("orders")
      .select("shop_id,total_amount")
      .eq("status", "completed")
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(error.message);
    for (const order of data || []) {
      const shopMetrics = metrics.get(order.shop_id) || { count: 0, revenue: 0 };
      shopMetrics.count += 1;
      shopMetrics.revenue += Number(order.total_amount || 0);
      metrics.set(order.shop_id, shopMetrics);
    }
    if (!data || data.length < pageSize) return metrics;
  }
}

async function toggleOnlinePayment(id, button) {
  button.disabled = true;
  const { data: shop, error: fetchError } = await supabase.from("shops")
    .select("name,online_payment_enabled")
    .eq("id", id)
    .single();
  if (fetchError) {
    button.disabled = false;
    return toast(fetchError.message, "error");
  }
  if (!shop) {
    button.disabled = false;
    return toast("Shop not found.", "error");
  }

  const enabled = shop.online_payment_enabled !== true;
  const { error } = await supabase.from("shops")
    .update({ online_payment_enabled: enabled })
    .eq("id", id)
    .select("id")
    .single();
  if (error) {
    button.disabled = false;
    return toast(error.message, "error");
  }
  toast(`${shop.name}: online payments ${enabled ? "enabled" : "disabled"}`);
  await render();
}

async function togglePause(id) {
  const { data: shop, error: fetchError } = await supabase.from("shops").select("name,subscription_status").eq("id", id).single();
  if (fetchError) return toast(fetchError.message, "error");
  if (!shop) return toast("Shop not found.", "error");
  const canDeactivate = ["active", "trial"].includes(shop.subscription_status);
  if (!canDeactivate && shop.subscription_status !== "paused") {
    return toast("Expired shops must be renewed before activation.", "error");
  }
  if (canDeactivate && !confirm(`Deactivate ${shop.name}'s storefront? Customers will no longer be able to order.`)) return;
  const next = canDeactivate ? "paused" : "active";
  const { error } = await supabase.from("shops").update({ subscription_status: next }).eq("id", id);
  if (error) toast(error.message, "error"); else { toast(next === "paused" ? "Shop deactivated" : "Shop activated"); await render(); }
}

function openShopTools(shop) {
  if (!shop) return;
  const backdrop = document.createElement("div");
  backdrop.className = "bottom-sheet-backdrop";
  backdrop.innerHTML = `<section class="bottom-sheet super-shop-tools" role="dialog" aria-modal="true" aria-labelledby="shop-tools-title">
    <div class="sheet-grip"></div>
    <div class="sheet-head"><h3 id="shop-tools-title">${esc(shop.name)} · Manage Stock</h3><button class="icon-btn" id="close-shop-tools" type="button" aria-label="Close"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <div class="super-tools-options">
      <section class="panel-card super-tool-option">
        <div><strong>Upload CSV File</strong><p>Product, Category, Subcategory, Tags, Variant, Price, Stock, ImageURL</p></div>
        <label class="btn btn-outline super-tool-upload">Choose CSV File<input id="shop-tools-csv" type="file" accept=".csv,text/csv"></label>
        <p id="shop-tools-csv-status" class="super-tool-status" role="status" aria-live="polite"></p>
        <div id="shop-tools-csv-review"></div>
      </section>
      <section class="panel-card super-tool-option">
        <div><strong>AI Bill Scanner</strong><p>Capture or upload a stock bill, review the extracted items, then confirm.</p></div>
        <label class="btn btn-outline super-tool-upload">Capture / Upload Bill<input id="shop-tools-bill" type="file" accept="image/*" capture="environment"></label>
        <p id="shop-tools-ai-status" class="super-tool-status" role="status" aria-live="polite"></p>
        <div id="shop-tools-ai-review"></div>
      </section>
    </div>
    <section class="panel-card super-tool-photos">
      <div class="super-tool-photos-head">
        <div><strong>Existing Products · Quick Photo Upload</strong><p>Attach or replace real product photos in 1 click.</p></div>
        <span id="shop-tools-photos-count" class="live-stock-count">Loading…</span>
      </div>
      <button class="btn btn-outline" id="shop-tools-auto-fill" type="button">Auto-Fill Missing Photos</button>
      <p id="shop-tools-auto-fill-status" class="super-tool-status" role="status" aria-live="polite"></p>
      <div id="shop-tools-products-photos" class="super-products-photo-list"><div class="skeleton" style="height:80px"></div></div>
    </section>
  </section>`;
  document.body.appendChild(backdrop);
  backdrop.querySelector("#close-shop-tools").addEventListener("click", () => backdrop.remove());
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) backdrop.remove();
  });
  backdrop.querySelector("#shop-tools-csv").addEventListener("change", async (event) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (file) await importShopCsv(file, shop, backdrop);
    input.value = "";
  });
  backdrop.querySelector("#shop-tools-bill").addEventListener("change", async (event) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (file) await scanShopBill(file, shop, backdrop);
    input.value = "";
  });
  loadShopProductPhotos(shop, backdrop);
}

function superPhotoThumbMarkup(imageUrl, name) {
  return imageUrl
    ? `<img src="${esc(imageUrl)}" alt="${esc(name || "Product")}" loading="lazy">`
    : `<span class="super-photo-empty" aria-hidden="true">No photo</span>`;
}

async function loadShopProductPhotos(shop, modal) {
  const listEl = modal.querySelector("#shop-tools-products-photos");
  const countEl = modal.querySelector("#shop-tools-photos-count");
  if (!listEl) return;
  const { data: products, error } = await supabase
    .from("products")
    .select("id,name,category,image_url")
    .eq("shop_id", shop.id)
    .order("created_at", { ascending: false });
  if (error) {
    if (countEl) countEl.textContent = "Error";
    listEl.innerHTML = `<p class="super-tool-status error">${esc(error.message)}</p>`;
    return;
  }
  const rows = products || [];
  if (countEl) countEl.textContent = `${rows.length} product${rows.length === 1 ? "" : "s"}`;
  const autoFillButton = modal.querySelector("#shop-tools-auto-fill");
  if (autoFillButton) autoFillButton.onclick = () => autoFillShopPhotos(rows, shop, modal, autoFillButton);
  if (!rows.length) {
    listEl.innerHTML = `<p class="muted-note" style="margin:0">No products in this shop yet. Import via CSV or AI Bill Scanner above.</p>`;
    return;
  }
  listEl.innerHTML = rows.map((product) => `
    <div class="super-photo-row" data-photo-row="${esc(product.id)}">
      <div class="super-photo-thumb">${superPhotoThumbMarkup(product.image_url, product.name)}</div>
      <div class="super-photo-meta">
        <strong>${esc(product.name)}</strong>
        <small>${esc(product.category || "Uncategorized")}</small>
      </div>
      <label class="btn btn-outline super-photo-btn">
        <span>${product.image_url ? "Change Photo" : "Upload Photo"}</span>
        <input type="file" accept="image/*" data-existing-photo="${esc(product.id)}" hidden>
      </label>
    </div>`).join("");
  bindSuperPhotoFallbacks(listEl);

  listEl.querySelectorAll("[data-existing-photo]").forEach((input) => input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file) return;
    const product = rows.find((item) => item.id === input.dataset.existingPhoto);
    if (!product) return;
    const rowEl = input.closest("[data-photo-row]");
    const thumbEl = rowEl?.querySelector(".super-photo-thumb");
    const btnText = input.closest(".super-photo-btn")?.querySelector("span");
    if (btnText) btnText.textContent = "Uploading…";
    input.disabled = true;
    try {
      const publicUrl = await uploadProductImage(file, shop.id, supabase);
      const { error: updateError } = await supabase
        .from("products")
        .update({ image_url: publicUrl })
        .eq("id", product.id)
        .eq("shop_id", shop.id);
      if (updateError) throw new Error(updateError.message);
      product.image_url = publicUrl;
      if (thumbEl) thumbEl.innerHTML = superPhotoThumbMarkup(publicUrl, product.name);
      if (thumbEl) bindSuperPhotoFallbacks(thumbEl);
      if (btnText) btnText.textContent = "Change Photo";
      toast(`Photo updated for ${product.name}`);
    } catch (uploadError) {
      toast(uploadError instanceof Error ? uploadError.message : "Photo upload failed", "error");
      if (btnText) btnText.textContent = product.image_url ? "Change Photo" : "Upload Photo";
    } finally {
      input.disabled = false;
      input.value = "";
    }
  }));
}

async function autoFillShopPhotos(products, shop, modal, button) {
  const status = modal.querySelector("#shop-tools-auto-fill-status");
  const missing = products.filter((product) => !String(product.image_url || "").trim());
  if (!missing.length) {
    status.textContent = "All products already have photos.";
    return;
  }

  button.disabled = true;
  status.classList.remove("error");
  let updated = 0;
  let unresolved = 0;
  const failures = [];
  for (let offset = 0; offset < missing.length; offset += 4) {
    const batch = missing.slice(offset, offset + 4);
    status.textContent = `Finding photos… ${Math.min(offset + batch.length, missing.length)}/${missing.length}`;
    await Promise.all(batch.map(async (product) => {
      try {
        const imageUrl = await resolveAutoProductImage(product.name, product.category);
        if (!imageUrl) {
          unresolved++;
          return;
        }
        const { data, error } = await supabase.from("products")
          .update({ image_url: imageUrl })
          .eq("id", product.id)
          .eq("shop_id", shop.id)
          .or("image_url.is.null,image_url.eq.")
          .select("id");
        if (error) throw new Error(error.message);
        if (data?.length) {
          product.image_url = imageUrl;
          updated++;
        } else {
          unresolved++;
        }
      } catch (error) {
        failures.push(`${product.name}: ${error instanceof Error ? error.message : "Unable to save photo."}`);
      }
    }));
  }
  button.disabled = false;
  status.classList.toggle("error", failures.length > 0);
  status.textContent = `Added photos to ${updated} product(s).${unresolved ? ` ${unresolved} skipped.` : ""}${failures.length ? ` ${failures.length} failed: ${failures[0]}` : ""}`;
  if (modal.isConnected) await loadShopProductPhotos(shop, modal);
}

function bindSuperPhotoFallbacks(root) {
  root.querySelectorAll(".super-photo-thumb img").forEach((image) => image.addEventListener("error", () => {
    image.parentElement.innerHTML = superPhotoThumbMarkup("", image.alt);
  }, { once: true }));
}

async function importShopCsv(file, shop, modal) {
  const status = modal.querySelector("#shop-tools-csv-status");
  status.classList.remove("error");
  status.textContent = "Reading CSV…";
  let records;
  try {
    records = parseCsvRecords(await file.text());
  } catch (error) {
    status.classList.add("error");
    status.textContent = error instanceof Error ? error.message : "Unable to read this CSV file.";
    return;
  }
  if (records.length < 2) {
    status.classList.add("error");
    status.textContent = "CSV must include a header row and at least one product row.";
    return;
  }

  const headers = records.shift().map((value) => value.replace(/^\uFEFF/, "").trim().toLowerCase());
  const column = (...names) => headers.findIndex((header) => names.includes(header));
  const columns = {
    product: column("product", "product name"),
    category: column("category"),
    subcategory: column("subcategory"),
    tags: column("tags", "search tags"),
    variant: column("variant", "variant label"),
    price: column("price"),
    stock: column("stock"),
    image: column("imageurl", "image url")
  };
  if (columns.product < 0 || columns.variant < 0 || columns.price < 0) {
    status.classList.add("error");
    status.textContent = "CSV headers must include Product, Variant, and Price.";
    return;
  }

  status.textContent = "Loading this shop’s products…";
  const { data: products, error: productsError } = await supabase.from("products")
    .select("*, product_variants(*)")
    .eq("shop_id", shop.id);
  if (productsError) {
    status.classList.add("error");
    status.textContent = productsError.message;
    return;
  }
  const knownProducts = products || [];
  let added = 0;
  let updated = 0;
  const errors = [];

  for (let index = 0; index < records.length; index++) {
    const record = records[index];
    const value = (key) => columns[key] < 0 ? "" : String(record[columns[key]] || "").trim();
    const rowNumber = index + 2;
    const name = value("product");
    const label = value("variant") || "Standard";
    const priceText = value("price");
    const price = Number(priceText);
    const stockText = value("stock");
    const stockQty = stockText === "" ? null : Number(stockText);
    if (!name) {
      errors.push(`Row ${rowNumber}: Product is required.`);
      continue;
    }
    if (!priceText || !Number.isFinite(price) || price < 0) {
      errors.push(`Row ${rowNumber}: Price must be a valid amount of 0 or more.`);
      continue;
    }
    if (stockQty !== null && (!Number.isInteger(stockQty) || stockQty < 0)) {
      errors.push(`Row ${rowNumber}: Stock must be a whole number of 0 or more, or blank for unlimited.`);
      continue;
    }

    try {
      let product = knownProducts.find((item) => item.name.trim().toLowerCase() === name.toLowerCase());
      const productFields = {
        name,
        category: value("category") || null,
        subcategory: value("subcategory") || null,
        search_tags: value("tags") || null
      };
      let imageUrl = value("image");
      if (!imageUrl && !String(product?.image_url || "").trim()) {
        imageUrl = await resolveAutoProductImage(name, productFields.category || product?.category);
      }
      if (imageUrl) productFields.image_url = imageUrl;
      if (product) {
        const updateFields = { name };
        for (const key of ["category", "subcategory", "search_tags", "image_url"]) {
          if (productFields[key] !== null && productFields[key] !== undefined) updateFields[key] = productFields[key];
        }
        const { error } = await supabase.from("products").update(updateFields)
          .eq("id", product.id).eq("shop_id", shop.id);
        if (error) throw new Error(error.message);
        Object.assign(product, updateFields);
      } else {
        const { data, error } = await supabase.from("products").insert({
          shop_id: shop.id,
          ...productFields
        }).select("*, product_variants(*)").single();
        if (error) throw new Error(error.message);
        product = { ...data, product_variants: data.product_variants || [] };
        knownProducts.push(product);
      }

      const productVariants = product.product_variants || (product.product_variants = []);
      const variant = productVariants.find((item) => item.label.trim().toLowerCase() === label.toLowerCase());
      const variantFields = {
        label,
        price,
        stock_qty: stockQty,
        in_stock: stockQty === null || stockQty > 0
      };
      if (variant) {
        const { error } = await supabase.from("product_variants").update(variantFields)
          .eq("id", variant.id).eq("shop_id", shop.id).eq("product_id", product.id);
        if (error) throw new Error(error.message);
        Object.assign(variant, variantFields);
        updated++;
      } else {
        const { data, error } = await supabase.from("product_variants").insert({
          shop_id: shop.id,
          product_id: product.id,
          ...variantFields
        }).select("*").single();
        if (error) throw new Error(error.message);
        productVariants.push(data);
        added++;
      }
    } catch (error) {
      errors.push(`Row ${rowNumber}: ${error instanceof Error ? error.message : "Unable to save this row."}`);
    }
  }

  const processed = added + updated;
  status.classList.toggle("error", errors.length > 0);
  status.textContent = `Processed ${processed} variants: ${added} added, ${updated} updated.${errors.length ? ` ${errors.length} row(s) need attention: ${errors.slice(0, 4).join(" ")}` : ""}`;
}

function parseCsvRecords(text) {
  const source = text.replace(/\r\n?/g, "\n");
  const records = [];
  let record = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (character === '"') {
      if (quoted && source[index + 1] === '"') {
        value += '"';
        index++;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      record.push(value);
      value = "";
    } else if (character === "\n" && !quoted) {
      record.push(value);
      if (record.some((field) => field.trim())) records.push(record);
      record = [];
      value = "";
    } else {
      value += character;
    }
  }
  if (quoted) throw new Error("CSV contains an unclosed quoted field.");
  record.push(value);
  if (record.some((field) => field.trim())) records.push(record);
  return records;
}

async function scanShopBill(file, shop, modal) {
  const status = modal.querySelector("#shop-tools-ai-status");
  status.classList.remove("error");
  status.textContent = "Compressing bill image…";
  modal.querySelector("#shop-tools-ai-review").replaceChildren();
  try {
    const image = await compressImage(file);
    const imageBase64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Unable to read the compressed bill image."));
      reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(image);
    });
    if (typeof imageBase64 !== "string" || !imageBase64.startsWith("data:image/")) {
      throw new Error("The uploaded file is not a readable image.");
    }
    status.textContent = "Scanning bill…";
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw new Error(sessionError.message);
    if (!sessionData.session) throw new Error("Your session expired. Sign in again to scan a bill.");
    const response = await fetch(`${SUPABASE_URL}/functions/v1/scan-bill`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sessionData.session.access_token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ image_base64: imageBase64, shop_id: shop.id })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Bill scan failed.");
    if (!Array.isArray(result.items)) throw new Error("Bill scanner returned an invalid item list.");
    if (!result.items.length) {
      status.textContent = "No items were detected. Try a clearer bill photo.";
      return;
    }
    await renderShopScanReview(result.items, shop, modal);
  } catch (error) {
    status.classList.add("error");
    status.textContent = error instanceof Error ? error.message : "Unable to scan this bill.";
  }
}

async function renderShopScanReview(items, shop, modal) {
  const status = modal.querySelector("#shop-tools-ai-status");
  const target = modal.querySelector("#shop-tools-ai-review");
  status.textContent = "Review the extracted items before updating stock.";
  const { data: products, error } = await supabase.from("products")
    .select("*, product_variants(*)")
    .eq("shop_id", shop.id);
  if (error) {
    status.classList.add("error");
    status.textContent = error.message;
    return;
  }
  const validItems = items.filter((item) => item && typeof item.product_name === "string" && item.product_name.trim());
  if (!validItems.length) {
    status.textContent = "No readable product names were detected. Try a clearer bill photo.";
    return;
  }
  const knownProducts = products || [];
  const rows = validItems.map((item) => {
    const matched = knownProducts.find((product) => product.name.trim().toLowerCase() === item.product_name.trim().toLowerCase());
    const variantLabel = String(item.variant_label || "Standard").trim();
    const matchedVariant = matched?.product_variants?.find((variant) => variant.label.trim().toLowerCase() === variantLabel.toLowerCase());
    return {
      productName: item.product_name.trim(),
      category: String(item.category || "").trim(),
      subcategory: String(item.subcategory || "").trim(),
      tags: String(item.search_tags || "").trim(),
      variantLabel,
      matched,
      matchedVariant,
      quantity: Number.isInteger(Number(item.qty_to_add)) && Number(item.qty_to_add) >= 0 ? Number(item.qty_to_add) : 0,
      suggestedPrice: Number.isFinite(Number(item.suggested_price)) && Number(item.suggested_price) >= 0
        ? Number(item.suggested_price)
        : Number(matchedVariant?.price ?? matched?.product_variants?.[0]?.price ?? 0)
    };
  });
  target.innerHTML = `<div class="table-wrap"><table class="data-table"><thead><tr><th>Item</th><th>Match</th><th>Qty</th><th>Price</th></tr></thead><tbody>${rows.map((row, index) => `
    <tr><td>${esc(row.productName)}<small class="super-scan-variant">${esc(row.variantLabel)}</small></td><td>${row.matched ? "Matched" : "New"}</td><td><input type="number" min="1" step="1" data-ai-qty="${index}" value="${esc(row.quantity)}" aria-label="Quantity for ${esc(row.productName)}"></td><td><input type="number" min="0" step=".01" data-ai-price="${index}" value="${esc(row.suggestedPrice)}" aria-label="Price for ${esc(row.productName)}"></td></tr>`).join("")}</tbody></table></div><button class="btn btn-primary btn-wide" id="shop-tools-confirm-stock" type="button">Confirm &amp; Update Stock</button>`;
  target.querySelector("#shop-tools-confirm-stock").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    status.classList.remove("error");
    status.textContent = "Updating this shop’s stock…";
    let updatedCount = 0;
    try {
      for (let index = 0; index < rows.length; index++) {
        const row = rows[index];
        const quantityInput = target.querySelector(`[data-ai-qty="${index}"]`);
        const priceInput = target.querySelector(`[data-ai-price="${index}"]`);
        const quantity = Number(quantityInput.value);
        const price = Number(priceInput.value);
        if (!Number.isInteger(quantity) || quantity < 1 || !Number.isFinite(price) || price < 0) {
          throw new Error(`Enter a valid quantity and price for ${row.productName}.`);
        }
        let product = row.matched || knownProducts.find((item) => item.name.trim().toLowerCase() === row.productName.toLowerCase());
        const imageUrl = product?.image_url
          ? null
          : await resolveAutoProductImage(row.productName, row.category || product?.category);
        if (!product) {
          const { data, error: insertProductError } = await supabase.from("products").insert({
            shop_id: shop.id,
            name: row.productName,
            category: row.category || null,
            subcategory: row.subcategory || null,
            search_tags: row.tags || null,
            image_url: imageUrl || null
          }).select("*, product_variants(*)").single();
          if (insertProductError) throw new Error(insertProductError.message);
          product = { ...data, product_variants: data.product_variants || [] };
          knownProducts.push(product);
        } else if (imageUrl) {
          const { error: updateProductError } = await supabase.from("products")
            .update({ image_url: imageUrl })
            .eq("id", product.id)
            .eq("shop_id", shop.id);
          if (updateProductError) throw new Error(updateProductError.message);
          product.image_url = imageUrl;
        }

        const productVariants = product.product_variants || (product.product_variants = []);
        const variant = row.matchedVariant || productVariants.find((item) => item.label.trim().toLowerCase() === row.variantLabel.toLowerCase());
        if (variant) {
          const stockQty = (Number(variant.stock_qty) || 0) + quantity;
          const { error: updateError } = await supabase.from("product_variants").update({
            stock_qty: stockQty,
            in_stock: stockQty > 0
          }).eq("id", variant.id).eq("shop_id", shop.id).eq("product_id", product.id);
          if (updateError) throw new Error(updateError.message);
          variant.stock_qty = stockQty;
          variant.in_stock = stockQty > 0;
        } else {
          const { data: newVariant, error: insertVariantError } = await supabase.from("product_variants").insert({
            shop_id: shop.id,
            product_id: product.id,
            label: row.variantLabel,
            price,
            stock_qty: quantity,
            in_stock: quantity > 0
          }).select("*").single();
          if (insertVariantError) throw new Error(insertVariantError.message);
          productVariants.push(newVariant);
        }
        updatedCount++;
      }
      status.textContent = `Stock updated for ${updatedCount} item(s) in ${shop.name}.`;
      button.textContent = "Stock Updated";
    } catch (error) {
      status.classList.add("error");
      status.textContent = updatedCount
        ? `Updated ${updatedCount} item(s) before stopping: ${error instanceof Error ? error.message : "Stock update failed."}`
        : error instanceof Error ? error.message : "Stock update failed.";
      if (updatedCount) {
        button.textContent = "Partial Update — Scan Again";
      } else {
        button.disabled = false;
      }
    }
  });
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
      <div class="starter-password-field">
        <label>Starter Password<input name="starter_password" type="text" required minlength="6" autocomplete="new-password"></label>
        <button class="btn btn-outline" type="button" id="generate-starter-password">Generate</button>
      </div>
      <label>Shop Type<select name="type"><option>Kirana Store</option><option>Bakery</option><option>Dairy</option><option>Tiffin</option><option>College Canteen</option></select></label>
      <label>WhatsApp Number<input name="whatsapp" pattern="[0-9]{10,12}"></label>
      <label>Address<textarea name="address"></textarea></label>
      <div class="logo-control"><strong>Shop Logo</strong><div class="logo-control-row"><span id="onboard-logo-preview" class="profile-shop-logo logo-monogram">SH</span><div><label class="btn btn-outline logo-upload-label" for="onboard-logo-file">Upload Logo</label><input id="onboard-logo-file" name="logo" type="file" accept="image/*" hidden><button class="btn btn-outline" type="button" id="onboard-remove-logo" disabled>Remove Logo</button></div></div></div>
      <label><input type="checkbox" name="suffix" checked> Add 4-character slug suffix</label>
      <button class="btn btn-primary" type="submit">Create Shop</button>
    </form><div id="onboard-result"></div></section>`;
  document.body.appendChild(backdrop);
  const starterPasswordInput = backdrop.querySelector('[name="starter_password"]');
  starterPasswordInput.value = generateTemporaryPassword();
  backdrop.querySelector("#generate-starter-password").addEventListener("click", () => {
    starterPasswordInput.value = generateTemporaryPassword();
  });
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
    const formElement = event.currentTarget;
    const submitButton = formElement.querySelector('[type="submit"]');
    const form = new FormData(formElement);
    const ownerEmail = String(form.get("email")).trim().toLowerCase();
    const starterPassword = String(form.get("starter_password"));
    if (starterPassword.length < 6) return toast("Starter password must be at least 6 characters.", "error");
    submitButton.disabled = true;
    try {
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
        subscription_ends_at: end.toISOString(), monthly_fee: 500, is_open: true
      }).select("*").single();
      if (error) return toast(error.message, "error");
      let authSetupError = "";
      try {
        const { data: authSetup, error: authError } = await supabase.functions.invoke("manage-shop-auth", {
          body: { email: ownerEmail, password: starterPassword, shop_id: shop.id }
        });
        if (authError) throw new Error(authError.message);
        if (!authSetup?.ok) throw new Error(authSetup?.error || "Shop login could not be set up.");
        temporaryPasswords.set(shop.id, starterPassword);
      } catch (authError) {
        authSetupError = authError instanceof Error ? authError.message : "Shop login could not be set up.";
      }
      const logoFile = form.get("logo");
      if (logoFile instanceof File && logoFile.size) {
        try {
          shop.logo_url = await uploadShopLogoFile(logoFile, shop.id, supabase);
        } catch (uploadError) {
          toast(uploadError instanceof Error ? uploadError.message : "Logo upload failed", "error");
        }
      }
      const url = `${location.origin}${location.pathname.replace("superadmin.html","")}index.html?shop=${encodeURIComponent(slug)}`;
      backdrop.querySelector("#onboard-result").innerHTML = `
        <div class="panel-card onboard-success-card"><strong>Shop created</strong><p><a href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a></p><p class="${authSetupError ? "form-message" : "form-message success"}">${authSetupError ? `Shop created, but login setup failed: ${esc(authSetupError)}. Use Set / Reset Password on the shop card to retry.` : "Shopkeeper login is ready. Share the starter password securely."}</p>${authSetupError ? "" : `<button class="btn btn-outline" id="copy-onboard-login" type="button">Copy WhatsApp Login Details</button>`}<div id="onboard-qr"></div></div>`;
      new QRCode(backdrop.querySelector("#onboard-qr"), { text: url, width: 180, height: 180 });
      backdrop.querySelector("#copy-onboard-login")?.addEventListener("click", () => {
        copyWhatsAppLoginDetails(shop, starterPassword);
      });
      if (authSetupError) toast(authSetupError, "error");
      else toast("Shop onboarded and login is ready");
      render();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Shop creation failed.", "error");
    } finally {
      submitButton.disabled = false;
    }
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
      if (logoFile instanceof File && logoFile.size) {
        payload.logo_url = await uploadShopLogoFile(logoFile, shop.id, supabase);
      }
      else if (form.dataset.removeLogo === "true") {
        const { error: updateError } = await supabase.from("shops").update({ logo_url: null }).eq("id", shop.id);
        if (updateError) throw new Error(updateError.message);
        payload.logo_url = null;
        const logoPath = shop.logo_url?.split("/product-images/")[1]?.split("?")[0];
        const paths = [logoPath && decodeURIComponent(logoPath), `${shop.id}/logo.jpg`].filter(Boolean);
        const { error: removeError } = await supabase.storage.from("product-images").remove([...new Set(paths)]);
        if (removeError) toast(`Logo link removed, but stored image cleanup failed: ${removeError.message}`, "error");
      }
      const { error } = await supabase.from("shops").update(payload).eq("id", shop.id);
      if (error) throw new Error(error.message);
      if (ownerEmail !== String(shop.owner_email || "").trim().toLowerCase()) {
        temporaryPasswords.delete(shop.id);
      }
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

init();
