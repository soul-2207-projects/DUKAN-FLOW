import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import {
  esc, formatINR, expandSearchTerm, customerFill, saveCustomerFill,
  buildWhatsAppBill, buildUpiLink, toast, shopMonogram
} from "./utils.js";

const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const app = document.querySelector("#app");
let shop = null;
let products = [];
let variants = [];
let cart = {};
let category = "All";

function getShopSlug() {
  const param = new URLSearchParams(location.search).get("shop");
  if (param) return param;
  const parts = location.pathname.split("/").filter(Boolean);
  return parts.length === 1 ? parts[0] : null;
}

function renderLanding() {
  app.innerHTML = `
    <main class="landing"><section class="landing-card">
      <span class="brand-mark" style="margin:auto">D</span>
      <h1>DukanFlow</h1>
      <p>Your neighborhood shop, now just a tap away.</p>
      <a class="btn btn-primary" href="login.html" style="display:inline-block;text-decoration:none">Partner Portal</a>
    </section></main>`;
}

async function loadShop() {
  const slug = getShopSlug();
  if (!slug) return renderLanding();
  app.innerHTML = `<main class="store-main"><div class="skeleton"></div></main>`;
  const { data, error } = await supabase
    .from("shops")
    .select("*")
    .eq("slug", slug)
    .maybeSingle();
  if (error || !data) {
    app.innerHTML = `<main class="landing"><section class="landing-card"><h1>Shop unavailable</h1><p>This store could not be found.</p></section></main>`;
    return;
  }
  if (!["trial", "active"].includes(data.subscription_status) || data.subscription_status === "paused") {
    app.innerHTML = `<main class="landing"><section class="landing-card"><h1>Store Temporarily Unavailable</h1><p>Please check back shortly.</p></section></main>`;
    return;
  }
  shop = data;
  document.title = shop.name;
  document.documentElement.style.setProperty("--primary", "#E23744");
  document.documentElement.style.setProperty("--primary-dark", "#C81E2B");
  await loadCatalog();
  renderStore();
}

async function loadCatalog() {
  const { data: productRows } = await supabase
    .from("products")
    .select("*, product_variants(*)")
    .eq("shop_id", shop.id)
    .order("created_at", { ascending: false });
  products = productRows || [];
  variants = products.flatMap((product) =>
    (product.product_variants || []).map((variant) => ({ ...variant, product }))
  );
}

function getVisibleVariants() {
  let rows = variants.slice();
  if (category !== "All") rows = rows.filter((row) => row.product.category === category);
  return rows;
}

function shopLogoMarkup(className = "shop-logo") {
  return shop.logo_url
    ? `<img class="${className}" src="${esc(shop.logo_url)}" alt="${esc(shop.name)} logo">`
    : `<span class="${className} logo-monogram" aria-label="${esc(shop.name)}">${esc(shopMonogram(shop.name))}</span>`;
}

function renderStore() {
  const categories = ["All", ...new Set(products.map((product) => product.category).filter(Boolean))];
  app.innerHTML = `
    <header class="topbar"><div class="shop-head">
      <div class="shop-brand">${shopLogoMarkup("brand-icon shop-logo")}
      <div class="brand-copy"><strong>${esc(shop.name)}</strong>
      <div class="shop-status-row"><span class="status-badge storefront-open"><i class="status-dot ${shop.is_open ? "open" : ""}"></i>${shop.is_open ? "Open" : "Closed"}</span><span class="delivery-pill">15–20 mins · Direct Order</span></div>
      <small><svg class="svg-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1116 0z"/><circle cx="12" cy="10" r="2.5"/></svg>${esc(shop.address || shop.shop_type || "Local Store")}</small></div></div>
    </div></header>
    <div class="search-wrap"><div class="search-inner">
      <span class="search-icon" aria-hidden="true"><svg class="svg-icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.2 4.2"/></svg></span>
      <input id="search-input" class="search-bar" placeholder='Search "atta", "surf", "maggi", "soap"...'>
      <div id="search-results" class="search-results"></div>
    </div></div>
    <main class="store-main">
      <div class="category-strip">${categories.map((item) => `<button class="chip ${item === category ? "active" : ""}" data-category="${esc(item)}">${esc(item)}</button>`).join("")}</div>
      <div id="subcategory-strip" class="category-strip"></div>
      <div class="section-title"><h2>${category === "All" ? "Popular products" : esc(category)}</h2></div>
      <div id="product-grid" class="product-grid">${renderProducts()}</div>
    </main>
    <div id="cart-bar"></div>`;

  document.querySelectorAll("[data-category]").forEach((button) => button.addEventListener("click", () => {
    category = button.dataset.category;
    renderStore();
  }));
  document.querySelector("#search-input").addEventListener("input", onSearch);
  app.querySelectorAll("img.shop-logo").forEach((image) => image.addEventListener("error", () => {
    const fallback = document.createElement("span");
    fallback.className = `${image.className} logo-monogram`;
    fallback.textContent = shopMonogram(shop.name);
    image.replaceWith(fallback);
  }, { once: true }));
  renderCartBar();
}

function renderProducts(list = getVisibleVariants()) {
  if (!list.length) return `<div class="empty-state" style="grid-column:1/-1">No products found</div>`;
  return list.map((variant) => {
    const product = variant.product;
    const quantity = cart[variant.id]?.quantity || 0;
    const recent = Date.now() - new Date(product.created_at).getTime() < 7 * 86400000;
    const low = variant.stock_qty != null && variant.stock_qty > 0 && variant.stock_qty <= 5;
    const replacement = products.find((item) => item.id === product.replacement_product_id);
    return `<article class="product-card ${!variant.in_stock ? "out-stock" : ""}" id="product-${esc(product.id)}">
      ${recent ? `<span class="badge new-badge">NEW</span>` : ""}
      ${low ? `<span class="badge stock-badge">Only ${esc(variant.stock_qty)} left</span>` : ""}
      <div class="product-image">${product.image_url
        ? `<img src="${esc(product.image_url)}" alt="${esc(product.name)}">`
        : `<svg class="category-fallback" viewBox="0 0 64 64" aria-label="Product placeholder">
            <rect x="10" y="20" width="44" height="34" rx="5"/>
            <path d="M18 20l6-10h16l6 10M24 20v34M40 20v34"/>
            <path d="M29 31h6v6h-6z"/>
          </svg>`}</div>
      <div class="product-body">
        <div class="product-name">${esc(product.name)}${!variant.in_stock ? ` <span class="badge out-badge">Out of Stock</span>` : ""}</div>
        <div class="product-price">${formatINR(variant.price)}</div>
        <div class="variant-pills">
          ${(product.product_variants || []).map((item) => `<button class="variant-pill ${item.id === variant.id ? "active" : ""}" data-variant="${esc(item.id)}">${esc(item.label)}</button>`).join("")}
        </div>
        <div class="add-row">${!variant.in_stock ? "" : quantity
          ? `<div class="stepper"><button data-minus="${esc(variant.id)}">−</button><span>${quantity}</span><button data-plus="${esc(variant.id)}">+</button></div>`
          : `<button class="add-btn" data-add="${esc(variant.id)}">ADD</button>`}</div>
        ${replacement ? `<button class="replacement" data-jump="${esc(replacement.id)}">Available instead: ${esc(replacement.name)} →</button>` : ""}
      </div>
    </article>`;
  }).join("");
}

function onSearch(event) {
  const query = event.target.value.trim();
  const results = document.querySelector("#search-results");
  if (!query) {
    results.classList.remove("show");
    document.querySelector("#product-grid").innerHTML = renderProducts();
    return;
  }
  const terms = expandSearchTerm(query).toLowerCase().split(/\s+/).filter(Boolean);
  const matches = variants.filter((variant) => {
    const text = [variant.product.name, variant.product.category, variant.product.subcategory, variant.product.search_tags]
      .join(" ").toLower().toLowerCase();
    return terms.some((term) => text.includes(term));
  });
  results.innerHTML = matches.slice(0, 8).map((variant) =>
    `<button class="search-result" data-result="${esc(variant.id)}"><strong>${esc(variant.product.name)}</strong><br><small>${esc(variant.label)} · ${formatINR(variant.price)}</small></button>`
  ).join("") || `<div class="search-result">No matching products</div>`;
  results.classList.add("show");
  document.querySelector("#product-grid").innerHTML = renderProducts(matches);
  results.querySelectorAll("[data-result]").forEach((button) => button.addEventListener("click", () => {
    document.querySelector("#search-input").value = button.textContent.trim();
    results.classList.remove("show");
  }));
}

function bindDynamicActions(root = document) {
  root.querySelectorAll("[data-add],[data-plus]").forEach((button) => button.addEventListener("click", () => changeQuantity(button.dataset.add || button.dataset.plus, 1)));
  root.querySelectorAll("[data-minus]").forEach((button) => button.addEventListener("click", () => changeQuantity(button.dataset.minus, -1)));
  root.querySelectorAll("[data-variant]").forEach((button) => button.addEventListener("click", () => openVariantSheet(button.dataset.variant)));
  root.querySelectorAll("[data-jump]").forEach((button) => button.addEventListener("click", () => {
    const target = document.querySelector(`[id="product-${CSS.escape(button.dataset.jump)}"]`);
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
  }));
}

function changeQuantity(id, delta) {
  const variant = variants.find((item) => item.id === id);
  if (!variant) return;
  if (delta > 0 && variant.stock_qty != null && (cart[id]?.quantity || 0) >= variant.stock_qty) return toast("Maximum available stock reached");
  const quantity = Math.max(0, (cart[id]?.quantity || 0) + delta);
  if (quantity) cart[id] = { variant, quantity };
  else delete cart[id];
  document.querySelector("#product-grid").innerHTML = renderProducts();
  bindDynamicActions(document.querySelector("#product-grid"));
  renderCartBar();
}

function renderCartBar() {
  const count = Object.values(cart).reduce((sum, row) => sum + row.quantity, 0);
  const total = Object.values(cart).reduce((sum, row) => sum + row.quantity * Number(row.variant.price), 0);
  const bar = document.querySelector("#cart-bar");
  bar.innerHTML = count ? `<button class="cart-bar" id="open-cart"><span><strong>${count} item${count === 1 ? "" : "s"}</strong><span>${formatINR(total)}</span></span><b>View Cart →</b></button>` : "";
  bar.querySelector("#open-cart")?.addEventListener("click", openCheckout);
}

function openVariantSheet(id) {
  const variant = variants.find((item) => item.id === id);
  if (!variant) return;
  openSheet(`
    <div class="sheet-head"><h3>${esc(variant.product.name)}</h3><button class="icon-btn sheet-close" aria-label="Close"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    ${variant.product.product_variants.map((item) => `
      <button class="cart-row variant-option" data-pick="${esc(item.id)}" style="width:100%;border:0;background:none;text-align:left">
        <strong>${esc(item.label)}</strong><span>${formatINR(item.price)}</span>
      </button>`).join("")}`);
  document.querySelectorAll("[data-pick]").forEach((button) => button.addEventListener("click", () => {
    changeQuantity(button.dataset.pick, 1);
    closeSheet();
  }));
}

function openSheet(content) {
  let backdrop = document.querySelector(".bottom-sheet-backdrop");
  if (!backdrop) {
    backdrop = document.createElement("div");
    backdrop.className = "bottom-sheet-backdrop";
    document.body.appendChild(backdrop);
  }
  backdrop.innerHTML = `<section class="bottom-sheet"><div class="sheet-grip"></div>${content}</section>`;
  backdrop.style.display = "flex";
  backdrop.querySelectorAll(".sheet-close").forEach((button) => button.addEventListener("click", closeSheet));
  backdrop.addEventListener("click", (event) => { if (event.target === backdrop) closeSheet(); }, { once: true });
}

function closeSheet() {
  const backdrop = document.querySelector(".bottom-sheet-backdrop");
  if (backdrop) backdrop.style.display = "none";
}

function openCheckout() {
  const customer = customerFill();
  const rows = Object.values(cart);
  const subtotal = rows.reduce((sum, row) => sum + row.quantity * Number(row.variant.price), 0);
  openSheet(`
    <div class="sheet-head"><h3>Checkout</h3><button class="icon-btn sheet-close" aria-label="Close"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    ${rows.map((row) => `<div class="cart-row"><div><strong>${esc(row.variant.product.name)}</strong><small>${esc(row.variant.label)} × ${row.quantity}</small></div><strong>${formatINR(row.quantity * row.variant.price)}</strong></div>`).join("")}
    <form id="checkout-form" class="checkout-form">
      <label>Name<input name="name" value="${esc(customer.name || "")}" required></label>
      <label>Phone (10 digits)<input name="phone" value="${esc(customer.phone || "")}" pattern="[0-9]{10}" maxlength="10" required></label>
      <label>Delivery Address / Hostel & Room<textarea name="address" required>${esc(customer.address || "")}</textarea></label>
      <label>Voucher Code<input name="voucher" placeholder="Optional"></label>
      <div class="payment-options">
        <label class="payment-option"><input type="radio" name="payment" value="COD" checked> Cash on Delivery</label>
        <label class="payment-option"><input type="radio" name="payment" value="UPI"> Pay Now via UPI</label>
      </div>
      <div class="receipt-line"><strong>Payable</strong><strong id="payable">${formatINR(subtotal)}</strong></div>
      <button class="btn btn-primary btn-wide" type="submit">Place Order</button>
    </form>`);
  document.querySelector("#checkout-form").addEventListener("submit", placeOrder);
}

async function placeOrder(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const phone = String(form.get("phone"));
  if (!/^\d{10}$/.test(phone)) return toast("Enter a valid 10-digit phone number", "error");
  const items = Object.values(cart).map((row) => ({
    variant_id: row.variant.id,
    quantity: row.quantity
  }));
  saveCustomerFill({ name: form.get("name"), phone, address: form.get("address") });
  const { data, error } = await supabase.rpc("place_order", {
    p_shop_id: shop.id,
    p_customer_name: form.get("name"),
    p_customer_phone: phone,
    p_delivery_note: form.get("address"),
    p_payment_method: form.get("payment"),
    p_voucher_code: form.get("voucher") || null,
    p_items: items
  });
  if (error) return toast(error.message, "error");
  showReceipt(data);
}

function showReceipt(result) {
  const receipt = Array.isArray(result) ? result[0] : result;
  const rows = Object.values(cart);
  const progress = Math.min(100, Number(receipt.loyalty_progress || 0));
  const upiLink = buildUpiLink(shop.upi_id, shop.name, receipt.total_amount, receipt.order_code);
  openSheet(`
    <div class="receipt">
      <div class="sheet-head"><h3>Customer Digital Bill</h3><button class="icon-btn sheet-close" aria-label="Close"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
      <div class="receipt-branding">${shopLogoMarkup("receipt-shop-logo")}<div><strong>${esc(shop.name)}</strong><small>${esc(receipt.order_code)}</small></div></div>
      ${rows.map((row) => `<div class="receipt-line"><span>${esc(row.variant.product.name)} × ${row.quantity}</span><strong>${formatINR(row.variant.price * row.quantity)}</strong></div>`).join("")}
      ${Number(receipt.discount_amount || 0) ? `<div class="receipt-line"><span>Discount</span><strong>−${formatINR(receipt.discount_amount)}</strong></div>` : ""}
      <div class="receipt-line"><strong>Total</strong><strong>${formatINR(receipt.total_amount)}</strong></div>
      <small>Payment: ${esc(receipt.payment_method || "COD")}</small>
      <div class="milestone"><span style="width:${progress}%"></span></div>
      <small>Customer milestone progress</small>
      ${shop.upi_id ? `<div id="receipt-qr" style="display:grid;place-items:center;margin:12px"></div><a class="btn btn-primary btn-wide" style="display:block;text-align:center;text-decoration:none;margin-top:8px" href="${esc(upiLink)}">Pay via UPI</a>` : ""}
      <a class="btn btn-outline btn-wide" style="display:block;text-align:center;text-decoration:none;margin-top:8px" href="${esc(buildWhatsAppBill(shop.whatsapp_number, shop.name, receipt.order_code, rows.map((row) => ({ name: row.variant.product.name, quantity: row.quantity, price: row.variant.price })), receipt.total_amount))}" target="_blank" rel="noopener">Send Order on WhatsApp</a>
      <button class="btn btn-outline btn-wide" id="print-bill" style="margin-top:8px">Download / Print Bill</button>
    </div>`);
  document.querySelectorAll(".receipt-shop-logo[src]").forEach((image) => image.addEventListener("error", () => {
    const fallback = document.createElement("span");
    fallback.className = "receipt-shop-logo logo-monogram";
    fallback.textContent = shopMonogram(shop.name);
    image.replaceWith(fallback);
  }, { once: true }));
  if (shop.upi_id && window.QRCode) new QRCode(document.querySelector("#receipt-qr"), { text: upiLink, width: 160, height: 160 });
  document.querySelector("#print-bill")?.addEventListener("click", () => window.print());
  cart = {};
  renderCartBar();
}

document.addEventListener("click", (event) => {
  const addTarget = event.target.closest("[data-add],[data-plus],[data-minus],[data-variant]");
  if (addTarget) bindDynamicActions(addTarget);
});

bindDynamicActions(document);
let deferredPrompt;
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredPrompt = event;
  document.querySelector("#install-banner").hidden = false;
});
document.querySelector("#install-app")?.addEventListener("click", async () => {
  deferredPrompt?.prompt();
  deferredPrompt = null;
  document.querySelector("#install-banner").hidden = true;
});
document.querySelector("#install-close")?.addEventListener("click", () => {
  document.querySelector("#install-banner").hidden = true;
});

loadShop();
