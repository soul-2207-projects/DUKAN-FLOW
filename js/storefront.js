import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import {
  esc, formatINR, expandSearchTerm, customerFill, saveCustomerFill,
  buildWhatsAppBill, buildUpiLink, toast, shopMonogram, normalizeIndianWhatsAppPhone,
  isGoogleMapsUrl
} from "./utils.js";
import { getCuratedFoodImage } from "./foodImages.js";

const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const app = document.querySelector("#app");
let shop = null;
let products = [];
let variants = [];
let cart = {};
let category = "All";
let searchQuery = "";
const selectedVariants = {};
let appliedVoucher = null;
let receiptHandoffPending = false;
let receiptHandoffWentHidden = false;
let receiptHandoffArmTimer;
let receiptHandoffToastAt = 0;
let customerOrdersChannel = null;
let customerOrderPollTimer = null;
let customerOrderPollInFlight = false;
let customerOrderPollErrorShown = false;
const customerOrderStatuses = new Map();
const shopThemeKeys = [
  "zomato-coral", "blinkit-green", "diwali-gold", "christmas-eve",
  "holi-fest", "eid-emerald", "midnight-canteen"
];

function getShopSlug() {
  const param = new URLSearchParams(location.search).get("shop");
  if (param) return param;
  const parts = location.pathname.split("/").filter(Boolean);
  return parts.length === 1 ? parts[0] : null;
}

function renderLanding() {
  app.innerHTML = `
    <main class="landing"><section class="landing-card">
      <img class="platform-brand-logo landing-brand-logo" src="assets/dukanava-logo.png.png" alt="Dukanava">
      <h1>Dukanava</h1>
      <p>Your neighborhood shop, now just a tap away.</p>
      <a class="btn btn-primary" href="login.html" style="display:inline-block;text-decoration:none">Partner Portal</a>
    </section></main>`;
}

function renderShopUnavailable() {
    app.innerHTML = `
      <main class="landing">
        <section class="landing-card shop-unavailable" role="status">
          <svg class="shop-unavailable-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l9 16H3l9-16z"/><path d="M12 9v4m0 3h.01"/></svg>
          <h1>Store Temporarily Unavailable</h1>
          <p>This shop is currently paused. Please check back later or contact the shop directly.</p>
        </section>
      </main>`;
}

function updateShopIcons() {
  const fallbackIconUrl = new URL("assets/dukanava-logo.png.png", document.baseURI).href;
  const iconUrl = shop.logo_url || fallbackIconUrl;
  document.querySelectorAll('link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]')
    .forEach((link) => { link.href = iconUrl; });

  if (!shop.logo_url) return;
  const manifestLink = document.querySelector('link[rel="manifest"]');
  if (!manifestLink) return;

  const manifest = {
    name: shop.name,
    short_name: shop.name,
    start_url: window.location.href,
    display: "standalone",
    background_color: "#F8F9FA",
    theme_color: "#E23744",
    icons: [{ src: shop.logo_url }]
  };
  manifestLink.href = URL.createObjectURL(new Blob([JSON.stringify(manifest)], {
    type: "application/manifest+json"
  }));
}

async function loadShop() {
  const slug = getShopSlug();
  if (!slug) return renderLanding();
  app.innerHTML = `<main class="store-main"><div class="skeleton"></div></main>`;
  const { data, error } = await supabase
    .from("shops")
    .select("id,name,slug,shop_type,whatsapp_number,upi_id,online_payment_enabled,prepay_min_amount,address,logo_url,accent_color,is_open,subscription_status,subscription_ends_at,created_at,updated_at,theme_key,festive_banner,delivery_fee,shop_maps_url")
    .eq("slug", slug)
    .maybeSingle();
  if (error || !data) return renderShopUnavailable();
  if (!["trial", "active"].includes(data.subscription_status)) return renderShopUnavailable();
  shop = data;
  updateShopIcons();
  document.body.dataset.theme = shopThemeKeys.includes(shop.theme_key) ? shop.theme_key : "zomato-coral";
  document.title = shop.name;
  await loadCatalog();
  renderStore();
  startCustomerOrderWatcher();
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

function isVariantInStock(variant) {
  return variant.in_stock !== false && !(variant.stock_qty != null && Number(variant.stock_qty) <= 0);
}

function shopLogoMarkup(className = "shop-logo") {
  return shop.logo_url
    ? `<img class="${className}" src="${esc(shop.logo_url)}" alt="${esc(shop.name)} logo">`
    : `<span class="${className} logo-monogram" aria-label="${esc(shop.name)}">${esc(shopMonogram(shop.name))}</span>`;
}

function customerOrdersStorageKey() {
  return `df_my_orders_${shop.slug}`;
}

function readSavedCustomerOrders(notify = false) {
  try {
    const raw = localStorage.getItem(customerOrdersStorageKey());
    if (!raw) return [];
    const saved = JSON.parse(raw);
    if (!Array.isArray(saved)) throw new Error("Saved orders are not in the expected format.");
    return saved
      .filter((entry) => entry && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(entry.id) &&
        /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(entry.cancel_token));
  } catch (error) {
    if (notify) toast(error instanceof Error ? error.message : "Unable to read saved orders from this browser.", "error");
    return [];
  }
}

function saveCustomerOrder(orderId, cancelToken) {
  try {
    const saved = readSavedCustomerOrders();
    const next = [{ id: orderId, cancel_token: cancelToken, status: "pending" }, ...saved.filter((order) => order.id !== orderId)];
    localStorage.setItem(customerOrdersStorageKey(), JSON.stringify(next));
    customerOrderStatuses.set(orderId, "pending");
    updateMyOrdersButton(next.length);
    startCustomerOrderWatcher();
    return true;
  } catch (error) {
    toast(error instanceof Error ? `Order placed, but this browser could not save it: ${error.message}` : "Order placed, but this browser could not save it.", "error");
    return false;
  }
}

function updateMyOrdersButton(count = readSavedCustomerOrders().length) {
  const badge = document.querySelector("#my-orders-count");
  if (!badge) return;
  badge.textContent = count ? String(count) : "";
  badge.hidden = !count;
  document.querySelector("#my-orders")?.setAttribute("aria-label", `My Orders${count ? `, ${count} saved` : ""}`);
}

function renderStore() {
  const categories = ["All", ...new Set(products.map((product) => product.category).filter(Boolean))];
  const savedOrdersCount = readSavedCustomerOrders().length;
  app.innerHTML = `
    <header class="topbar">${shop.festive_banner ? `<div class="festive-banner"><svg class="svg-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z"/><path d="M19 16l.9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9L19 16z"/></svg>${esc(shop.festive_banner)}</div>` : ""}<div class="shop-head">
      <div class="shop-brand">${shopLogoMarkup("brand-icon shop-logo")}
      <div class="brand-copy"><strong>${esc(shop.name)}</strong>
      <div class="shop-status-row"><span class="status-badge storefront-open"><i class="status-dot ${shop.is_open ? "open" : ""}"></i>${shop.is_open ? "Open" : "Closed"} • COD</span><span class="delivery-pill">Delivery fee · ${Number(shop.delivery_fee || 0) > 0 ? formatINR(shop.delivery_fee) : "FREE"}</span></div>
      <small><svg class="svg-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1116 0z"/><circle cx="12" cy="10" r="2.5"/></svg>${esc(shop.address || shop.shop_type || "Local Store")}</small></div></div>
      <div class="shop-actions">
        <button class="my-orders-button" id="my-orders" type="button" aria-label="My Orders${savedOrdersCount ? `, ${savedOrdersCount} saved` : ""}"><span>My Orders</span><b id="my-orders-count" class="my-orders-count" ${savedOrdersCount ? "" : "hidden"}>${savedOrdersCount || ""}</b></button>
        <button class="header-cart" id="header-cart" type="button" aria-label="Open cart">
          <svg class="svg-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2l2.2 11.2a2 2 0 002 1.6h8.7a2 2 0 001.9-1.4L22 8H6"/><circle cx="10" cy="20" r="1"/><circle cx="18" cy="20" r="1"/></svg>
          <span>Cart</span><b id="header-cart-count" class="header-cart-count">0</b>
        </button>
      </div>
    </div>
    <div class="search-inner">
      <span class="search-icon" aria-hidden="true"><svg class="svg-icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.2 4.2"/></svg></span>
      <input id="search-input" class="search-bar" placeholder='Search "atta", "surf", "maggi", "soap"...'>
      <div id="search-results" class="search-results"></div>
    </div>
    </header>
    <main class="store-main">
      <div class="category-strip" aria-label="Product categories">${categories.map((item) => `<button class="chip ${item === category ? "active" : ""}" data-category="${esc(item)}" aria-pressed="${item === category}">${esc(item)}</button>`).join("")}</div>
      <div class="section-title"><h2>${category === "All" ? "Popular products" : esc(category)}</h2></div>
      <div id="product-grid" class="product-grid">${renderProducts()}</div>
    </main>
    <footer class="store-footer">Powered by <strong>Dukanava</strong></footer>
    `;

  document.querySelectorAll("[data-category]").forEach((button) => button.addEventListener("click", () => {
    category = button.dataset.category;
    searchQuery = "";
    renderStore();
  }));
  document.querySelector("#my-orders").addEventListener("click", openMyOrders);
  document.querySelector("#search-input").addEventListener("input", onSearch);
  bindProductImageFallbacks(app);
  app.querySelectorAll("img.shop-logo").forEach((image) => image.addEventListener("error", () => {
    const fallback = document.createElement("span");
    fallback.className = `${image.className} logo-monogram`;
    fallback.textContent = shopMonogram(shop.name);
    image.replaceWith(fallback);
  }, { once: true }));
  renderCartBar();
}

function categoryPlaceholder(product) {
  const text = [product.name, product.category, product.subcategory, product.search_tags].join(" ").toLowerCase();
  let type = "grocery";
  if (/noodle|maggi|ramen|pasta/.test(text)) type = "noodles";
  else if (/beverage|drink|juice|tea|coffee|water|soda|cola/.test(text)) type = "beverages";
  else if (/sandwich|toast|burger|wrap/.test(text)) type = "sandwiches";
  else if (/soap|detergent|washing|cleaner|surf|rin|tide/.test(text)) type = "cleaning";
  else if (/dairy|milk|curd|yogurt|paneer|cheese|butter|ghee/.test(text)) type = "dairy";
  else if (/bakery|bread|cake|bun|pastry|muffin/.test(text)) type = "bakery";
  else if (/snack|chips|namkeen|biscuit|cookie|chocolate|wafer/.test(text)) type = "snacks";

  const visuals = {
    noodles: `<path class="visual-line" d="M13 26c2-8 4 8 7 0s5 8 8 0 5 8 8 0 5 8 8 0"/><path class="visual-fill" d="M10 34h44l-5 16a6 6 0 01-6 4H21a6 6 0 01-6-4z"/><path class="visual-line" d="M8 34h48"/>`,
    beverages: `<path class="visual-fill" d="M25 10h14v7l4 5v27a5 5 0 01-5 5H24a5 5 0 01-5-5V22l6-5z"/><path class="visual-line" d="M25 17h14M22 31h20M29 10h6"/>`,
    sandwiches: `<path class="visual-fill" d="M10 43l21-27 23 27z"/><path class="visual-line" d="M10 43h44M15 37h34"/><path class="visual-fill" d="M18 36h5v3h-5zM34 34h5v3h-5zM28 29h5v3h-5z"/>`,
    snacks: `<path class="visual-fill" d="M16 13h32l-3 39H19z"/><path class="visual-line" d="M16 13l5 7h22l5-7M20 44h24"/><circle class="visual-fill" cx="32" cy="32" r="7"/>`,
    cleaning: `<path class="visual-fill" d="M24 17h16v7l5 5v20a5 5 0 01-5 5H24a5 5 0 01-5-5V29l5-5z"/><path class="visual-line" d="M24 17h16M24 37h16M29 10h6v7"/>`,
    dairy: `<path class="visual-fill" d="M24 12h16l5 8v31a4 4 0 01-4 4H23a4 4 0 01-4-4V20z"/><path class="visual-line" d="M24 12l-5 8h26l-5-8M19 30h26M28 38h8"/>`,
    bakery: `<path class="visual-fill" d="M12 31a20 20 0 0140 0v19a4 4 0 01-4 4H16a4 4 0 01-4-4z"/><path class="visual-line" d="M23 22l4 7M32 19v9M41 22l-4 7M12 39h40"/>`,
    grocery: `<path class="visual-fill" d="M15 25h34l-3 27H18z"/><path class="visual-line" d="M23 25l4-11M41 25l-4-11"/><circle class="visual-fill" cx="26" cy="36" r="5"/><circle class="visual-fill" cx="39" cy="39" r="5"/>`
  };
  const themes = {
    noodles: "Noodles", beverages: "Beverages", sandwiches: "Sandwiches",
    cleaning: "Soaps and detergents", dairy: "Dairy", bakery: "Bakery",
    snacks: "Snacks", grocery: "Grocery"
  };
  return `<svg class="category-fallback category-${type}" viewBox="0 0 64 64" role="img" aria-label="${themes[type]} illustration"><circle class="visual-bg" cx="32" cy="32" r="29"/><g class="visual-art">${visuals[type]}</g></svg>`;
}

function renderProducts(list = getVisibleVariants()) {
  if (!list.length) return `<div class="empty-state" style="grid-column:1/-1">No products found</div>`;
  const productRows = new Map();
  list.forEach((variant) => {
    if (!productRows.has(variant.product.id)) {
      productRows.set(variant.product.id, { product: variant.product, matchedVariants: [] });
    }
    productRows.get(variant.product.id).matchedVariants.push(variant);
  });
  return [...productRows.values()].map(({ product, matchedVariants }) => {
    const productVariants = product.product_variants || [];
    const variant = productVariants.find((item) => item.id === selectedVariants[product.id]) ||
      matchedVariants.find(isVariantInStock) || matchedVariants[0];
    if (!variant) return "";
    const quantity = cart[variant.id]?.quantity || 0;
    const recent = Date.now() - new Date(product.created_at).getTime() < 7 * 86400000;
    const inStock = isVariantInStock(variant);
    const low = inStock && variant.stock_qty != null && Number(variant.stock_qty) <= 5;
    const replacement = products.find((item) => item.id === product.replacement_product_id);
    const curatedImage = getCuratedFoodImage(product.name, product.category);
    const productImage = product.image_url || curatedImage;
    return `<article class="product-card ${!inStock ? "out-stock" : ""}" id="product-${esc(product.id)}">
      <div class="product-info">
        <div class="product-badges">${recent ? `<span class="badge new-badge">NEW</span>` : ""}${low ? `<span class="badge stock-badge">Only ${esc(variant.stock_qty)} left</span>` : ""}</div>
        <div class="product-name">${esc(product.name)}</div>
        <div class="variant-pills" aria-label="Choose a pack size">
          ${productVariants.map((item) => `<button class="variant-pill ${item.id === variant.id ? "active" : ""}" data-variant="${esc(item.id)}" aria-pressed="${item.id === variant.id}">${esc(item.label)}</button>`).join("")}
        </div>
        <div class="product-price">${formatINR(variant.price)}</div>
        ${!inStock ? `<span class="badge out-badge">Out of Stock</span>${replacement
          ? `<button class="replacement" data-jump="${esc(replacement.id)}">Available instead: ${esc(replacement.name)} →</button>`
          : ""}` : ""}
      </div>
      <div class="product-image-wrap">
        <div class="product-image">${productImage
          ? `<img src="${esc(productImage)}" alt="${esc(product.name)}" data-curated-image="${esc(curatedImage || "")}" data-product-image="${esc(product.id)}" loading="lazy">`
          : categoryPlaceholder(product)}</div>
        <div class="product-action-float">${inStock ? quantity
          ? `<div class="stepper"><button data-minus="${esc(variant.id)}" aria-label="Remove one ${esc(product.name)}">−</button><span>${quantity}</span><button data-plus="${esc(variant.id)}" aria-label="Add one ${esc(product.name)}">+</button></div>`
          : `<button class="add-btn" data-add="${esc(variant.id)}" aria-label="Add ${esc(product.name)} to cart">ADD</button>`
          : `<span class="sold-out-pill">Sold out</span>`}</div>
      </div>
    </article>`;
  }).join("");
}

function bindProductImageFallbacks(root) {
  root.querySelectorAll("img[data-product-image]").forEach((image) => {
    if (image.dataset.productImageFallbackBound) return;
    image.dataset.productImageFallbackBound = "true";
    image.addEventListener("error", () => {
      const curatedImage = image.dataset.curatedImage;
      if (curatedImage && !image.dataset.curatedImageFailed && image.getAttribute("src") !== curatedImage) {
        image.dataset.curatedImageFailed = "true";
        image.src = curatedImage;
        return;
      }
      const product = products.find((item) => item.id === image.dataset.productImage);
      if (product) image.replaceWith(categoryPlaceholder(product));
    });
  });
}

function onSearch(event) {
  const query = event.target.value.trim();
  searchQuery = query;
  const results = document.querySelector("#search-results");
  if (!query) {
    results.classList.remove("show");
    const grid = document.querySelector("#product-grid");
    grid.innerHTML = renderProducts();
    bindProductImageFallbacks(grid);
    return;
  }
  const matches = searchVariants(query);
  results.innerHTML = matches.slice(0, 8).map((variant) =>
    `<button class="search-result" data-result="${esc(variant.id)}"><strong>${esc(variant.product.name)}</strong><br><small>${esc(variant.label)} · ${formatINR(variant.price)}</small></button>`
  ).join("") || `<div class="search-result">No matching products</div>`;
  results.classList.add("show");
  const grid = document.querySelector("#product-grid");
  grid.innerHTML = renderProducts(matches);
  bindProductImageFallbacks(grid);
  results.querySelectorAll("[data-result]").forEach((button) => button.addEventListener("click", () => {
    const match = variants.find((row) => row.id === button.dataset.result);
    if (match) selectedVariants[match.product.id] = match.id;
    document.querySelector("#search-input").value = button.textContent.trim();
    searchQuery = match?.product.name || button.textContent.trim();
    results.classList.remove("show");
    const filtered = searchVariants(searchQuery);
    grid.innerHTML = renderProducts(filtered);
    bindProductImageFallbacks(grid);
  }));
}

function searchVariants(query) {
  const normalizedQuery = String(query || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!normalizedQuery) return getVisibleVariants();
  const queryWords = normalizedQuery.split(" ").filter(Boolean);
  const expandedTerms = expandSearchTerm(normalizedQuery).toLowerCase().split(/\s+/).filter(Boolean);
  return variants
    .map((variant, index) => {
      const text = [variant.product.name, variant.product.category, variant.product.subcategory, variant.product.search_tags]
        .join(" ").toLowerCase().replace(/\s+/g, " ");
      const exactPhrase = text.includes(normalizedQuery);
      const matchesAllWords = queryWords.every((word) => text.includes(word));
      const matchesAnyTerm = expandedTerms.some((term) => text.includes(term));
      const rank = exactPhrase ? 0 : matchesAllWords ? 1 : matchesAnyTerm ? 2 : -1;
      return { variant, index, rank };
    })
    .filter((entry) => entry.rank >= 0)
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map((entry) => entry.variant);
}

function changeQuantity(id, delta) {
  const variant = variants.find((item) => item.id === id);
  if (!variant) return;
  if (delta > 0 && !isVariantInStock(variant)) return toast("This item is out of stock", "error");
  if (delta > 0 && variant.stock_qty != null && (cart[id]?.quantity || 0) >= variant.stock_qty) return toast("Maximum available stock reached");
  selectedVariants[variant.product.id] = id;
  const quantity = Math.max(0, (cart[id]?.quantity || 0) + delta);
  if (quantity) cart[id] = { variant, quantity };
  else delete cart[id];
  const visibleVariants = searchQuery ? searchVariants(searchQuery) : getVisibleVariants();
  const grid = document.querySelector("#product-grid");
  grid.innerHTML = renderProducts(visibleVariants);
  bindProductImageFallbacks(grid);
  renderCartBar();
}

function renderCartBar() {
  const count = Object.values(cart).reduce((sum, row) => sum + row.quantity, 0);
  const total = Object.values(cart).reduce((sum, row) => sum + row.quantity * Number(row.variant.price), 0);
  const bar = document.querySelector("#cart-bar");
  const countBadge = document.querySelector("#header-cart-count");
  const headerCart = document.querySelector("#header-cart");
  if (countBadge) countBadge.textContent = String(count);
  if (headerCart) headerCart.setAttribute("aria-label", `Open cart, ${count} item${count === 1 ? "" : "s"}`);
  bar.innerHTML = count
    ? `<button class="cart-bar" id="open-cart" type="button"><span class="cart-summary"><strong>${count} item${count === 1 ? "" : "s"}</strong><small>Subtotal · ${formatINR(total)}</small></span><span class="cart-cta">View Cart →</span></button>`
    : "";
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
  backdrop.onclick = (event) => { if (event.target === backdrop) closeSheet(); };
}

function closeSheet() {
  const backdrop = document.querySelector(".bottom-sheet-backdrop");
  if (backdrop) backdrop.style.display = "none";
}

function customerOrderItems(order) {
  if (Array.isArray(order.items)) return order.items;
  if (typeof order.items !== "string") return [];
  try {
    const items = JSON.parse(order.items);
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

function customerOrderStatus(order) {
  if (order.status === "cancelled") {
    return {
      label: "Cancelled",
      className: "cancelled"
    };
  }
  if (order.status === "completed") return { label: "Delivered", className: "completed" };
  if (order.status === "confirmed") return { label: "Confirmed", className: "confirmed" };
  return { label: "Pending", className: "pending" };
}

function openMyOrders() {
  const savedOrders = readSavedCustomerOrders(true);
  openSheet(`
    <div class="sheet-head"><h3>My Orders</h3><button class="icon-btn sheet-close" type="button" aria-label="Close"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <div id="customer-orders-list"><div class="skeleton"></div></div>`);
  const target = document.querySelector("#customer-orders-list");
  if (!savedOrders.length) {
    target.innerHTML = `<div class="empty-state">No saved orders for this shop yet.</div>`;
    return;
  }
  refreshCustomerOrders(target, savedOrders);
}

async function refreshCustomerOrders(target, savedOrders) {
  target.innerHTML = `<div class="skeleton"></div>`;
  try {
    const orders = await fetchCustomerOrders(savedOrders);
    recordCustomerOrderStatuses(orders);
    renderCustomerOrders(target, savedOrders, orders);
  } catch (requestError) {
    target.innerHTML = `<p class="customer-orders-error">${esc(requestError instanceof Error ? requestError.message : "Unable to load saved orders.")}</p>`;
  }
}

async function fetchCustomerOrders(savedOrders) {
  const orders = [];
  for (let index = 0; index < savedOrders.length; index += 20) {
    const { data, error } = await supabase.rpc("get_customer_orders_by_tokens", {
      p_shop_id: shop.id,
      p_tokens: savedOrders.slice(index, index + 20).map((entry) => entry.cancel_token)
    });
    if (error) throw new Error(error.message);
    orders.push(...(Array.isArray(data) ? data : data ? [data] : []));
  }
  return orders.sort((left, right) => new Date(right.created_at).getTime() - new Date(left.created_at).getTime());
}

function recordCustomerOrderStatuses(orders) {
  const saved = readSavedCustomerOrders();
  let changed = false;
  orders.forEach((order) => {
    const id = String(order.id || "");
    const status = String(order.status || "").toLowerCase();
    if (!id || !status) return;
    const entry = saved.find((item) => item.id === id);
    const previousStatus = customerOrderStatuses.get(id) || entry?.status || null;
    customerOrderStatuses.set(id, status);
    if (entry && entry.status !== status) {
      entry.status = status;
      changed = true;
    }
    if (previousStatus === "pending" && status === "confirmed") showOrderConfirmed(order);
  });
  if (changed) {
    try {
      localStorage.setItem(customerOrdersStorageKey(), JSON.stringify(saved));
    } catch (error) {
      if (!customerOrderPollErrorShown) {
        toast(error instanceof Error ? error.message : "Unable to save updated order status in this browser.", "error");
        customerOrderPollErrorShown = true;
      }
    }
  }
}

function renderCustomerOrders(target, savedOrders, orders) {
  if (!orders.length) {
    target.innerHTML = `<div class="empty-state">No saved orders were found for this shop.</div>`;
    return;
  }
  target.innerHTML = orders.map((order) => {
    const status = customerOrderStatus(order);
    const items = customerOrderItems(order);
    const saved = savedOrders.find((entry) => entry.id === order.id);
    const deliveryFee = Number(order.delivery_fee || 0);
    return `<article class="customer-order-card" data-customer-order="${esc(order.id)}">
      <header><div><strong>Order #${esc(order.order_code || String(order.id || "").slice(0, 8).toUpperCase())}</strong><time datetime="${esc(order.created_at || "")}">Placed ${esc(formatOrderPlacedTime(order.created_at))}</time></div><span class="customer-order-status status-${status.className}">${esc(status.label)}</span></header>
      <p class="customer-order-details"><strong>Order Type:</strong> ${order.order_type === "pickup" ? "Self-Pickup" : "Delivery"}${order.order_type === "pickup" ? "" : `<br><strong>Delivery Address:</strong> ${esc(order.delivery_note || "—")}`}${order.instructions ? `<br><strong>Instructions:</strong> ${esc(order.instructions)}` : ""}</p>
      <ul class="customer-order-items">${items.map((item) => {
        const quantity = Number(item.quantity ?? item.qty ?? 0);
        const price = Number(item.price ?? item.unit_price ?? 0);
        const lineTotal = item.line_total == null ? price * quantity : Number(item.line_total);
        const name = String(item.name || item.product_name || "Item");
        const variant = String(item.variant_label || item.variant || "");
        return `<li><span>${esc(name)}${variant ? ` (${esc(variant)})` : ""} × ${esc(quantity)}</span><strong>${formatINR(lineTotal)}</strong></li>`;
      }).join("")}</ul>
      <div class="customer-order-totals">
        <div><span>Subtotal</span><strong>${formatINR(order.subtotal_amount)}</strong></div>
        ${Number(order.discount_amount || 0) > 0 ? `<div><span>Discount</span><strong>−${formatINR(order.discount_amount)}</strong></div>` : ""}
        <div><span>Delivery Fee</span><strong>${deliveryFee > 0 ? formatINR(deliveryFee) : "FREE"}</strong></div>
        <div class="customer-order-grand-total"><span>Grand Total</span><strong>${formatINR(order.total_amount)}</strong></div>
      </div>
      ${order.status === "confirmed" ? `<p class="customer-order-cancel-note">Confirmed by shop — call or WhatsApp the shop to cancel.${shop.whatsapp_number ? ` <a href="tel:+${esc(normalizeIndianWhatsAppPhone(shop.whatsapp_number))}">Call shop</a> · <a target="_blank" rel="noopener" href="https://wa.me/${esc(normalizeIndianWhatsAppPhone(shop.whatsapp_number))}?text=${encodeURIComponent(`Please help me cancel order ${order.order_code}.`)}">WhatsApp</a>` : ""}</p>` : ""}
      <div class="customer-order-actions">
        <button class="btn btn-outline" data-reorder="${esc(order.id)}" type="button">Reorder</button>
        ${order.status === "pending" && saved ? `<button class="btn btn-danger" data-customer-cancel="${esc(order.id)}" type="button">Cancel Order</button>` : ""}
      </div>
    </article>`;
  }).join("");

  target.querySelectorAll("[data-reorder]").forEach((button) => {
    const order = orders.find((item) => item.id === button.dataset.reorder);
    button.addEventListener("click", () => order && reorderCustomerOrder(order));
  });
}

async function cancelCustomerOrder(button) {
  const orderId = button.dataset.customerCancel;
  const saved = readSavedCustomerOrders().find((order) => order.id === orderId);
  if (!orderId || !saved) {
    toast("Unable to find the saved cancellation details for this order.", "error");
    return;
  }

  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = "Cancelling...";
  let error;
  try {
    ({ error } = await supabase.rpc("cancel_customer_order", {
      p_order_id: orderId,
      p_token: saved.cancel_token
    }));
  } catch (requestError) {
    toast(requestError instanceof Error ? requestError.message : "Unable to cancel this order.", "error");
    button.disabled = false;
    button.textContent = originalText;
    return;
  }
  if (error) {
    toast(error.message, "error");
    button.disabled = false;
    button.textContent = originalText;
    return;
  }

  recordCustomerOrderStatuses([{ id: orderId, status: "cancelled" }]);
  const card = button.closest(".customer-order-card");
  const status = card?.querySelector(".customer-order-status");
  if (status) {
    status.textContent = "Cancelled";
    status.className = "customer-order-status status-cancelled";
  }
  button.remove();
  toast("Order cancelled successfully.");
}

function showOrderConfirmed(order) {
  let notice = document.querySelector("#order-confirmation-notice");
  if (!notice) {
    notice = document.createElement("div");
    notice.id = "order-confirmation-notice";
    notice.className = "order-confirmation-backdrop";
    document.body.appendChild(notice);
  }
  notice.innerHTML = `<section class="order-confirmation-modal" role="alertdialog" aria-modal="true" aria-labelledby="order-confirmation-title">
    <span class="order-confirmation-check" aria-hidden="true">✓</span>
    <h2 id="order-confirmation-title">Your order has been confirmed!</h2>
    <p>Order #${esc(order.order_code || String(order.id || "").slice(0, 8).toUpperCase())} is now being prepared by the shop.</p>
    <button class="btn btn-primary btn-wide" type="button">Got it</button>
  </section>`;
  notice.querySelector("button").addEventListener("click", () => notice.remove());
  notice.addEventListener("click", (event) => {
    if (event.target === notice) notice.remove();
  });
}

function startCustomerOrderWatcher() {
  if (!shop) return;
  if (!customerOrdersChannel) {
    customerOrdersChannel = supabase
      .channel(`customer-orders-${shop.id}`)
      .on("postgres_changes", {
        event: "UPDATE",
        schema: "public",
        table: "orders",
        filter: `shop_id=eq.${shop.id}`
      }, (payload) => {
        const saved = readSavedCustomerOrders();
        if (!saved.some((entry) => entry.id === payload.new.id)) return;
        recordCustomerOrderStatuses([payload.new]);
        pollCustomerOrderStatuses();
      })
      .subscribe();
  }
  const savedOrders = readSavedCustomerOrders();
  if (!savedOrders.length || customerOrderPollTimer) return;
  pollCustomerOrderStatuses();
  customerOrderPollTimer = window.setInterval(pollCustomerOrderStatuses, 10000);
}

async function pollCustomerOrderStatuses() {
  if (customerOrderPollInFlight) return;
  const savedOrders = readSavedCustomerOrders();
  if (!savedOrders.length) return;
  customerOrderPollInFlight = true;
  try {
    const orders = await fetchCustomerOrders(savedOrders);
    customerOrderPollErrorShown = false;
    recordCustomerOrderStatuses(orders);
    const target = document.querySelector("#customer-orders-list");
    if (target) renderCustomerOrders(target, savedOrders, orders);
  } catch (error) {
    if (!customerOrderPollErrorShown) {
      toast(error instanceof Error ? error.message : "Unable to check order status.", "error");
      customerOrderPollErrorShown = true;
    }
  } finally {
    customerOrderPollInFlight = false;
  }
}

function reorderCustomerOrder(order) {
  let added = 0;
  let unavailable = 0;
  for (const item of customerOrderItems(order)) {
    const variant = variants.find((candidate) => candidate.id === item.variant_id);
    const quantity = Number(item.quantity ?? item.qty);
    if (!variant || !isVariantInStock(variant) || !Number.isInteger(quantity) || quantity < 1) {
      unavailable++;
      continue;
    }
    const current = cart[variant.id]?.quantity || 0;
    const requested = current + quantity;
    const next = variant.stock_qty == null ? requested : Math.min(requested, Number(variant.stock_qty));
    if (next <= current) {
      unavailable++;
      continue;
    }
    if (next < requested) unavailable++;
    cart[variant.id] = { variant, quantity: next };
    selectedVariants[variant.product.id] = variant.id;
    added++;
  }
  if (!added) return toast("None of the items in this order are currently available.", "error");
  closeSheet();
  const grid = document.querySelector("#product-grid");
  if (grid) {
    grid.innerHTML = renderProducts(searchQuery ? searchVariants(searchQuery) : getVisibleVariants());
    bindProductImageFallbacks(grid);
  }
  renderCartBar();
  if (unavailable) toast(`${unavailable} unavailable item(s) were skipped.`);
  openCheckout();
}

function openCheckout() {
  openCheckoutWithValues(customerFill());
}

function openCheckoutWithValues(customer) {
  appliedVoucher = null;
  const rows = Object.values(cart);
  const subtotal = rows.reduce((sum, row) => sum + row.quantity * Number(row.variant.price), 0);
  const deliveryFee = customer.order_type === "pickup" ? 0 : Number(shop.delivery_fee || 0);
  const initialTotal = Math.max(0, subtotal) + deliveryFee;
  const initialPrepaymentRequired = requiresUpiPrepayment(initialTotal);
  openSheet(`
    <div class="sheet-head"><h3>Checkout</h3><button class="icon-btn sheet-close" aria-label="Close"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    ${rows.length ? rows.map((row) => `<div class="cart-row checkout-cart-row"><div><strong>${esc(row.variant.product.name)}</strong><small>${esc(row.variant.label)} · ${formatINR(row.variant.price)}</small></div><div class="checkout-cart-controls"><button type="button" data-cart-minus="${esc(row.variant.id)}" aria-label="Remove one">−</button><span>${row.quantity}</span><button type="button" data-cart-plus="${esc(row.variant.id)}" aria-label="Add one">+</button></div><strong>${formatINR(row.quantity * row.variant.price)}</strong></div>`).join("") : `<p class="empty-cart-message">Your cart is empty. Add an item to continue.</p>`}
    <form id="checkout-form" class="checkout-form">
      <label>Name<input name="name" value="${esc(customer.name || "")}" required></label>
      <label>Phone (10 digits)<input name="phone" value="${esc(customer.phone || "")}" pattern="[0-9]{10}" maxlength="10" required></label>
      <label>Order Type<select name="order_type"><option value="delivery" ${customer.order_type === "pickup" ? "" : "selected"}>Delivery</option><option value="pickup" ${customer.order_type === "pickup" ? "selected" : ""}>Self-Pickup</option></select></label>
      <div id="checkout-pickup-directions" class="pickup-directions" ${customer.order_type === "pickup" && isGoogleMapsUrl(shop.shop_maps_url) ? "" : "hidden"}>${isGoogleMapsUrl(shop.shop_maps_url) ? `<a class="btn btn-outline" href="${esc(shop.shop_maps_url)}" target="_blank" rel="noopener noreferrer">📍 Directions to Shop</a>` : ""}</div>
      <div id="checkout-address-field" class="checkout-address-field">
        <button class="btn btn-outline current-location-button" id="use-current-location" type="button">📍 Use Current Location</button>
        <label>Delivery Address / Hostel & Room<textarea name="address" required>${esc(customer.address || "")}</textarea></label>
        <input name="customer_maps_url" type="hidden" value="">
        <a id="customer-map-pin" class="customer-map-pin" target="_blank" rel="noopener noreferrer" hidden>📍 View location pin</a>
        <p id="location-message" class="location-message" role="status" aria-live="polite"></p>
      </div>
      <label>Cooking / Order Instructions<textarea name="instructions" rows="2" maxlength="500" placeholder="e.g. less spicy, extra chutney, call at gate">${esc(customer.instructions || "")}</textarea></label>
      <div class="voucher-entry">
        <label for="checkout-voucher">Voucher Code</label>
        <div class="voucher-input-row"><input id="checkout-voucher" name="voucher" placeholder="Enter code"><button class="btn btn-outline" id="apply-voucher" type="button">Apply</button><button class="btn btn-outline voucher-remove" id="remove-voucher" type="button" hidden>Remove</button></div>
        <p id="voucher-message" class="voucher-message" role="status" aria-live="polite"></p>
      </div>
      <div class="checkout-summary" aria-live="polite">
        <div class="checkout-summary-row"><span>Subtotal</span><strong id="checkout-subtotal">${formatINR(subtotal)}</strong></div>
        <div class="checkout-summary-row checkout-discount-row" id="checkout-discount-row" hidden><span>Voucher Discount</span><strong id="checkout-discount">−${formatINR(0)}</strong></div>
        <div class="checkout-summary-row"><span>Delivery Fee</span><strong id="checkout-delivery-fee">${deliveryFee > 0 ? formatINR(deliveryFee) : "FREE"}</strong></div>
        <div class="checkout-summary-row checkout-final-row"><strong>Grand Total</strong><strong id="checkout-final-total">${formatINR(Math.max(0, subtotal) + deliveryFee)}</strong></div>
      </div>
      <div class="checkout-actions">
        <p id="prepay-required-badge" class="prepay-required-badge" role="status" ${initialPrepaymentRequired ? "" : "hidden"}>Orders ${formatINR(Number(shop.prepay_min_amount))}+ require UPI prepayment</p>
        ${shop.online_payment_enabled === true || (shop.upi_id && Number(shop.prepay_min_amount) > 0) ? `<button class="btn btn-primary btn-wide${initialPrepaymentRequired ? " prepay-selected" : ""}" type="submit" data-order-action="upi-whatsapp" aria-pressed="${initialPrepaymentRequired}" ${rows.length && shop.upi_id ? "" : "disabled"}>${shop.upi_id ? `Pay ${formatINR(initialTotal)} via UPI` : "Online payment unavailable"}</button>` : ""}
        <button class="btn btn-outline btn-wide" type="submit" data-order-action="cod-whatsapp" aria-pressed="false" ${rows.length && !initialPrepaymentRequired ? "" : "disabled"}>Order &amp; Share on WhatsApp (COD)</button>
        <button class="btn btn-outline btn-wide" type="submit" data-order-action="save-bill" ${rows.length ? "" : "disabled"}>Save / Download Bill</button>
      </div>
    </form>`);
  const form = document.querySelector("#checkout-form");
  const voucherInput = form.elements.voucher;
  const orderTypeInput = form.elements.order_type;
  const addressInput = form.elements.address;
  const addressField = document.querySelector("#checkout-address-field");
  const pickupDirections = document.querySelector("#checkout-pickup-directions");
  const updateOrderType = () => {
    const isDelivery = orderTypeInput.value === "delivery";
    addressInput.required = isDelivery;
    addressField.hidden = !isDelivery;
    pickupDirections.hidden = isDelivery || !isGoogleMapsUrl(shop.shop_maps_url);
    updateCheckoutSummary(subtotal);
  };
  orderTypeInput.addEventListener("change", updateOrderType);
  updateOrderType();
  document.querySelector("#use-current-location").addEventListener("click", () => locateDeliveryAddress(form));
  document.querySelector("#apply-voucher").addEventListener("click", applyVoucher);
  document.querySelector("#remove-voucher").addEventListener("click", () => {
    appliedVoucher = null;
    voucherInput.value = "";
    setVoucherMessage("");
    updateCheckoutSummary(subtotal);
  });
  voucherInput.addEventListener("input", () => {
    if (appliedVoucher && voucherInput.value.trim().toUpperCase() !== appliedVoucher.code) {
      appliedVoucher = null;
      setVoucherMessage("");
      updateCheckoutSummary(subtotal);
    }
  });
  form.elements.phone.addEventListener("input", () => {
    if (!appliedVoucher) return;
    appliedVoucher = null;
    setVoucherMessage("Phone changed. Apply the voucher again.");
    updateCheckoutSummary(subtotal);
  });
  voucherInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      applyVoucher();
    }
  });
  form.addEventListener("submit", placeOrder);
}

async function locateDeliveryAddress(form) {
  const button = form.querySelector("#use-current-location");
  const message = form.querySelector("#location-message");
  const pinLink = form.querySelector("#customer-map-pin");
  const mapsInput = form.elements.customer_maps_url;
  const setMessage = (text) => { message.textContent = text; };
  if (!navigator.geolocation) {
    setMessage("Location is not available in this browser. Enter your address manually.");
    return;
  }
  button.disabled = true;
  button.textContent = "Finding location…";
  setMessage("Allow location access when prompted.");
  try {
    const position = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: false,
        maximumAge: 60000,
        timeout: 10000
      });
    });
    const { latitude, longitude } = position.coords;
    const mapsUrl = `https://maps.google.com/?q=${latitude.toFixed(6)},${longitude.toFixed(6)}`;
    mapsInput.value = mapsUrl;
    pinLink.href = mapsUrl;
    pinLink.hidden = false;

    const reverseUrl = new URL("https://nominatim.openstreetmap.org/reverse");
    reverseUrl.search = new URLSearchParams({
      format: "json",
      lat: String(latitude),
      lon: String(longitude)
    });
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(reverseUrl, {
        headers: { Accept: "application/json" },
        signal: controller.signal
      });
      if (!response.ok) throw new Error("Address lookup is unavailable.");
      const result = await response.json();
      if (!result.display_name) throw new Error("No street address was found for this location.");
      form.elements.address.value = result.display_name;
      setMessage("Location added. Add your hostel, room, or landmark to the address.");
    } finally {
      window.clearTimeout(timeout);
    }
  } catch (error) {
    const locationErrorMessages = {
      1: "Location permission was denied. Enter your address manually or allow location access and try again.",
      2: "Your location is unavailable right now. Enter your address manually or try again.",
      3: "Finding your location timed out. Enter your address manually or try again."
    };
    if (locationErrorMessages[error?.code]) {
      setMessage(locationErrorMessages[error.code]);
    } else if (mapsInput.value) {
      setMessage("The map pin is saved, but the address lookup failed. Enter your address manually.");
    } else {
      setMessage("Unable to look up your address. Enter it manually and continue.");
    }
  } finally {
    button.disabled = false;
    button.textContent = "📍 Use Current Location";
  }
}

function checkoutSubtotal() {
  return Object.values(cart).reduce((sum, row) => sum + row.quantity * Number(row.variant.price), 0);
}

function setVoucherMessage(message, type = "") {
  const element = document.querySelector("#voucher-message");
  if (!element) return;
  element.className = `voucher-message${type ? ` ${type}` : ""}`;
  element.textContent = message;
}

function updateCheckoutSummary(subtotal = checkoutSubtotal()) {
  const discount = appliedVoucher ? Number(appliedVoucher.discount_amount) : 0;
  const orderType = document.querySelector('#checkout-form [name="order_type"]')?.value;
  const deliveryFee = orderType === "pickup" ? 0 : Number(shop.delivery_fee || 0);
  const discountRow = document.querySelector("#checkout-discount-row");
  const discountAmount = document.querySelector("#checkout-discount");
  const deliveryFeeAmount = document.querySelector("#checkout-delivery-fee");
  const finalTotal = document.querySelector("#checkout-final-total");
  const removeButton = document.querySelector("#remove-voucher");
  if (!discountRow || !discountAmount || !deliveryFeeAmount || !finalTotal || !removeButton) return;
  discountRow.hidden = !appliedVoucher;
  discountAmount.textContent = `−${formatINR(discount)}`;
  deliveryFeeAmount.textContent = deliveryFee > 0 ? formatINR(deliveryFee) : "FREE";
  const grandTotal = Math.max(0, subtotal - discount) + deliveryFee;
  finalTotal.textContent = formatINR(grandTotal);
  removeButton.hidden = !appliedVoucher;
  const prepaymentRequired = requiresUpiPrepayment(grandTotal);
  const prepaymentBadge = document.querySelector("#prepay-required-badge");
  const upiButton = document.querySelector('[data-order-action="upi-whatsapp"]');
  const codButton = document.querySelector('[data-order-action="cod-whatsapp"]');
  if (prepaymentBadge) {
    prepaymentBadge.textContent = `Orders ${formatINR(Number(shop.prepay_min_amount))}+ require UPI prepayment`;
    prepaymentBadge.hidden = !prepaymentRequired;
  }
  if (upiButton) {
    upiButton.textContent = shop.upi_id ? `Pay ${formatINR(grandTotal)} via UPI` : "Online payment unavailable";
    upiButton.disabled = !shop.upi_id || !Object.keys(cart).length;
    upiButton.setAttribute("aria-pressed", String(prepaymentRequired));
    upiButton.classList.toggle("prepay-selected", prepaymentRequired);
  }
  if (codButton) {
    codButton.disabled = !Object.keys(cart).length || prepaymentRequired;
    codButton.setAttribute("aria-pressed", "false");
  }
}

function requiresUpiPrepayment(total) {
  const threshold = Number(shop?.prepay_min_amount || 0);
  return Boolean(shop?.upi_id && threshold > 0 &&
    Math.round(Number(total) * 100) >= Math.round(threshold * 100));
}

async function applyVoucher() {
  const form = document.querySelector("#checkout-form");
  if (!form) return;
  const code = String(form.elements.voucher.value || "").trim().toUpperCase();
  if (!code) {
    appliedVoucher = null;
    setVoucherMessage("Enter a voucher code to apply.", "error");
    updateCheckoutSummary();
    return;
  }
  const button = document.querySelector("#apply-voucher");
  button.disabled = true;
  button.textContent = "Checking…";
  const { data, error } = await supabase.rpc("validate_voucher", {
    p_shop_id: shop.id,
    p_code: code,
    p_subtotal: checkoutSubtotal(),
    p_customer_phone: String(form.elements.phone.value || "").trim() || null
  });
  button.disabled = false;
  button.textContent = "Apply";
  if (error) {
    appliedVoucher = null;
    setVoucherMessage(error.message, "error");
    updateCheckoutSummary();
    return;
  }
  const result = Array.isArray(data) ? data[0] : data;
  if (!result?.valid) {
    appliedVoucher = null;
    setVoucherMessage(result?.reason || "Invalid voucher code.", "error");
    updateCheckoutSummary();
    return;
  }
  appliedVoucher = {
    code: result.code || code,
    discount_amount: Number(result.discount_amount || 0),
    final_total: Number(result.final_total || 0)
  };
  form.elements.voucher.value = appliedVoucher.code;
  setVoucherMessage(`Voucher ${appliedVoucher.code} applied! You saved ${formatINR(appliedVoucher.discount_amount)}`, "success");
  updateCheckoutSummary();
}

function currentCheckoutValues() {
  const form = document.querySelector("#checkout-form");
  if (!form) return customerFill();
  const values = new FormData(form);
  return {
    name: values.get("name"),
    phone: values.get("phone"),
    address: values.get("address"),
    voucher: values.get("voucher"),
    order_type: values.get("order_type"),
    instructions: values.get("instructions")
  };
}

async function placeOrder(event) {
  event.preventDefault();
  const checkoutForm = event.currentTarget;
  const form = new FormData(checkoutForm);
  const phone = String(form.get("phone"));
  if (!/^\d{10}$/.test(phone)) return toast("Enter a valid 10-digit phone number", "error");
  const action = event.submitter?.dataset.orderAction || "cod-whatsapp";
  const orderType = String(form.get("order_type") || "delivery");
  const estimatedTotal = Math.max(0, checkoutSubtotal() - Number(appliedVoucher?.discount_amount || 0)) +
    (orderType === "pickup" ? 0 : Number(shop.delivery_fee || 0));
  const prepaymentRequired = requiresUpiPrepayment(estimatedTotal);
  if (action === "upi-whatsapp" && shop.online_payment_enabled !== true && !prepaymentRequired) {
    return toast("Online payments are not enabled for this shop.", "error");
  }
  if ((action === "upi-whatsapp" || prepaymentRequired) && !shop.upi_id) {
    return toast("Online payments are not configured for this shop.", "error");
  }
  const method = prepaymentRequired || action === "upi-whatsapp" ? "UPI" : "COD";
  const address = orderType === "delivery" ? String(form.get("address") || "").trim() : "";
  const customerMapsUrl = orderType === "delivery" ? String(form.get("customer_maps_url") || "") : "";
  const instructions = String(form.get("instructions") || "").trim();
  const voucherCode = String(form.get("voucher") || "").trim().toUpperCase();
  if (voucherCode && (!appliedVoucher || appliedVoucher.code !== voucherCode)) {
    setVoucherMessage("Apply the voucher code before placing your order.", "error");
    return;
  }
  const items = Object.values(cart).map((row) => ({
    variant_id: row.variant.id,
    quantity: row.quantity
  }));
  const cancelToken = crypto.randomUUID();
  const handoffWindows = action === "save-bill" ? null : reserveHandoffWindows(method);
  const orderButtons = [...checkoutForm.querySelectorAll("[data-order-action]")];
  const orderButtonStates = new Map(orderButtons.map((button) => [button, button.disabled]));
  const submitter = event.submitter;
  orderButtons.forEach((button) => { button.disabled = true; });
  if (submitter) submitter.textContent = "Placing order…";
  saveCustomerFill({ name: form.get("name"), phone, address: form.get("address") });
  const { data, error } = await supabase.rpc("place_order", {
    p_shop_id: shop.id,
    p_customer_name: form.get("name"),
    p_customer_phone: phone,
    p_delivery_note: form.get("address"),
    p_payment_method: method,
    p_voucher_code: appliedVoucher?.code || null,
    p_items: items,
    p_cancel_token: cancelToken,
    p_order_type: orderType,
    p_instructions: instructions || null,
    p_customer_maps_url: customerMapsUrl || null
  });
  if (error) {
    closeHandoffWindows(handoffWindows);
    orderButtons.forEach((button) => { button.disabled = orderButtonStates.get(button); });
    updateCheckoutSummary();
    if (appliedVoucher) {
      appliedVoucher = null;
      setVoucherMessage(error.message, "error");
      updateCheckoutSummary();
    } else toast(error.message, "error");
    return;
  }
  const placedOrder = Array.isArray(data) ? data[0] : data;
  if (placedOrder?.id) saveCustomerOrder(placedOrder.id, cancelToken);
  else toast("Order placed, but this browser could not save its order details.", "error");
  const handoff = showReceipt(data, { orderType, address, instructions, mapsUrl: customerMapsUrl });
  if (action === "save-bill") {
    window.setTimeout(() => window.print(), 0);
    return;
  }
  if (!handoffWindows || !navigateHandoffWindows(handoffWindows, method, handoff)) {
    closeHandoffWindows(handoffWindows);
    toast("Order placed. Allow pop-ups, then use the bill action to continue.", "error");
    return;
  }
  finishReceiptHandoff();
}

function reserveHandoffWindows(method) {
  const windows = {
    upi: method === "UPI" ? window.open("about:blank", "_blank") : null,
    whatsapp: window.open("about:blank", "_blank")
  };
  if (!windows.whatsapp || (method === "UPI" && !windows.upi)) {
    closeHandoffWindows(windows);
    return null;
  }
  [windows.upi, windows.whatsapp].filter(Boolean).forEach((popup) => { popup.opener = null; });
  return windows;
}

function closeHandoffWindows(windows) {
  if (!windows) return;
  [windows.upi, windows.whatsapp].filter(Boolean).forEach((popup) => {
    if (!popup.closed) popup.close();
  });
}

function navigateHandoffWindows(windows, method, handoff) {
  if (!windows?.whatsapp || windows.whatsapp.closed) return false;
  if (method === "UPI") {
    if (!windows.upi || windows.upi.closed) return false;
    windows.upi.location.replace(handoff.upiLink);
  }
  windows.whatsapp.location.replace(handoff.whatsappUrl);
  return true;
}

function showReceipt(result, orderDetails) {
  window.clearTimeout(receiptHandoffArmTimer);
  receiptHandoffPending = false;
  receiptHandoffWentHidden = false;
  const receipt = Array.isArray(result) ? result[0] : result;
  const rows = Object.values(cart);
  const orderItems = Array.isArray(receipt.items) && receipt.items.length
    ? receipt.items.map((item) => ({
      name: String(item.name || "Item"),
      variant: String(item.variant_label || ""),
      quantity: Number(item.quantity || 0),
      price: Number(item.price || 0)
    }))
    : rows.map((row) => ({
      name: row.variant.product.name,
      variant: row.variant.label,
      quantity: row.quantity,
      price: Number(row.variant.price)
    }));
  const subtotal = Number(receipt.subtotal_amount ?? orderItems.reduce((sum, item) => sum + item.quantity * item.price, 0));
  const discount = Number(receipt.discount_amount || 0);
  const deliveryFee = Number(receipt.delivery_fee ?? shop.delivery_fee ?? 0);
  const total = Number(receipt.total_amount ?? (Math.max(0, subtotal - discount) + deliveryFee));
  const voucherCode = receipt.voucher_code || appliedVoucher?.code || "";
  const method = receipt.payment_method || "COD";
  const paymentMode = method === "UPI" ? `UPI Prepayment — ${formatINR(total)}` : "Cash on Delivery";
  const orderType = receipt.order_type || orderDetails.orderType;
  const address = receipt.delivery_note || orderDetails.address;
  const instructions = receipt.instructions || orderDetails.instructions;
  const mapsUrl = receipt.customer_maps_url || orderDetails.mapsUrl;
  const orderTime = formatOrderPlacedTime(receipt.created_at);
  const progress = Math.min(100, Number(receipt.loyalty_progress || 0));
  const upiLink = buildUpiLink(shop.upi_id, shop.name, total, receipt.order_code);
  const whatsappUrl = buildWhatsAppBill(
    shop.whatsapp_number,
    shop.name,
    receipt.order_code,
    orderItems,
    total,
    { subtotal, discount, deliveryFee, voucherCode, orderTime, orderType, address, instructions, mapsUrl, paymentMode }
  );
  openSheet(`
    <div class="receipt">
      <div class="sheet-head"><h3>Order Confirmation</h3><button class="icon-btn sheet-close" aria-label="Close"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
      <div class="receipt-branding">${shopLogoMarkup("receipt-shop-logo")}<div><strong>${esc(shop.name)}</strong><small>${esc(receipt.order_code)}</small></div></div>
      <div class="handoff-instructions"><strong>Order status: Pending</strong><ol><li>Your order is saved and waiting for the shop.</li><li>Tap <strong>Send</strong> in WhatsApp to send your order to the shop.</li></ol></div>
      <div class="receipt-line"><span>Order Type</span><strong>${orderType === "pickup" ? "Self-Pickup" : "Delivery"}</strong></div>
      ${orderType === "delivery" ? `<div class="receipt-line"><span>Delivery Address</span><strong>${esc(address)}</strong></div>` : ""}
      ${orderType === "delivery" && isGoogleMapsUrl(mapsUrl) ? `<div class="receipt-line"><span>Location Pin</span><a href="${esc(mapsUrl)}" target="_blank" rel="noopener noreferrer">📍 Open in Google Maps</a></div>` : ""}
      ${instructions ? `<div class="receipt-line"><span>Instructions</span><strong>${esc(instructions)}</strong></div>` : ""}
      <div class="receipt-line"><span>Order Time</span><strong>${esc(orderTime)}</strong></div>
      ${orderItems.map((item) => `<div class="receipt-line"><span>${esc(item.name)}${item.variant ? ` (${esc(item.variant)})` : ""} × ${item.quantity}</span><strong>${formatINR(item.price * item.quantity)}</strong></div>`).join("")}
      <div class="receipt-line"><span>Subtotal</span><strong>${formatINR(subtotal)}</strong></div>
      ${discount ? `<div class="receipt-line"><span>Voucher Discount${voucherCode ? ` · ${esc(voucherCode)}` : ""}</span><strong>−${formatINR(discount)}</strong></div>` : ""}
      <div class="receipt-line"><span>Delivery Fee</span><strong>${deliveryFee > 0 ? formatINR(deliveryFee) : "FREE"}</strong></div>
      <div class="receipt-line"><strong>Grand Total</strong><strong>${formatINR(total)}</strong></div>
      <div class="receipt-line"><span>Payment Mode</span><strong>${esc(paymentMode)}</strong></div>
      <div class="milestone"><span style="width:${progress}%"></span></div>
      <small>Customer milestone progress</small>
      ${method === "UPI" && shop.upi_id && window.QRCode ? `<div class="receipt-upi-payment"><strong>Pay ${formatINR(total)} via UPI</strong><div id="receipt-qr" style="display:grid;place-items:center;margin:12px"></div><small>Scan to pay the exact amount. Please attach your payment screenshot when sending this order in WhatsApp.</small></div>` : ""}
      <div class="receipt-actions"><button class="btn btn-primary btn-wide" id="receipt-handoff" type="button">${method === "UPI" ? `Pay ${formatINR(total)} via UPI & Send Order` : "Open WhatsApp to Send Order"}</button><button class="btn btn-outline btn-wide" id="print-bill" type="button">Save / Download Bill</button></div>
    </div>`);
  document.querySelectorAll(".receipt-shop-logo[src]").forEach((image) => image.addEventListener("error", () => {
    const fallback = document.createElement("span");
    fallback.className = "receipt-shop-logo logo-monogram";
    fallback.textContent = shopMonogram(shop.name);
    image.replaceWith(fallback);
  }, { once: true }));
  if (method === "UPI" && shop.upi_id && window.QRCode) new QRCode(document.querySelector("#receipt-qr"), { text: upiLink, width: 160, height: 160 });
  document.querySelector("#print-bill")?.addEventListener("click", () => window.print());
  document.querySelector("#receipt-handoff")?.addEventListener("click", () => handleReceiptHandoff(method, { upiLink, whatsappUrl }));
  resetStorefrontAfterOrder();
  appliedVoucher = null;
  return { upiLink, whatsappUrl };
}

function formatOrderPlacedTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata"
  });
}

function resetStorefrontAfterOrder() {
  cart = {};
  const productGrid = document.querySelector("#product-grid");
  if (productGrid) {
    const visibleVariants = searchQuery ? searchVariants(searchQuery) : getVisibleVariants();
    productGrid.innerHTML = renderProducts(visibleVariants);
  }
  renderCartBar();
}

function handleReceiptHandoff(method, handoff) {
  const windows = reserveHandoffWindows(method);
  if (!windows || !navigateHandoffWindows(windows, method, handoff)) {
    closeHandoffWindows(windows);
    return toast("Allow pop-ups to open the payment and WhatsApp links.", "error");
  }
  finishReceiptHandoff();
}

function finishReceiptHandoff() {
  receiptHandoffPending = true;
  receiptHandoffWentHidden = false;
  receiptHandoffToastAt = Date.now();
  window.clearTimeout(receiptHandoffArmTimer);
  receiptHandoffArmTimer = window.setTimeout(() => {
    if (!receiptHandoffWentHidden) receiptHandoffPending = false;
  }, 10000);
  resetStorefrontAfterOrder();
  toast("Your order is Pending. Tap Send in WhatsApp to send it to the shop.");
}

document.addEventListener("visibilitychange", () => {
  if (!receiptHandoffPending) return;
  if (document.visibilityState === "hidden") {
    receiptHandoffWentHidden = true;
    window.clearTimeout(receiptHandoffArmTimer);
    return;
  }
  if (!receiptHandoffWentHidden) return;
  receiptHandoffPending = false;
  receiptHandoffWentHidden = false;
  if (Date.now() - receiptHandoffToastAt >= 3000) {
    toast("Your order is still Pending. Tap Send in WhatsApp to send it to the shop.");
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") pollCustomerOrderStatuses();
});
window.addEventListener("focus", pollCustomerOrderStatuses);

document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest("#header-cart,#open-cart,[data-add],[data-plus],[data-minus],[data-cart-plus],[data-cart-minus],[data-variant],[data-jump],[data-customer-cancel]");
  if (!button) return;
  if (button.hasAttribute("data-customer-cancel")) {
    cancelCustomerOrder(button);
    return;
  }
  if (button.id === "header-cart" || button.id === "open-cart") {
    openCheckout();
    return;
  }
  if (button.hasAttribute("data-cart-plus") || button.hasAttribute("data-cart-minus")) {
    const values = currentCheckoutValues();
    const variantId = button.dataset.cartPlus || button.dataset.cartMinus;
    changeQuantity(variantId, button.hasAttribute("data-cart-plus") ? 1 : -1);
    openCheckoutWithValues(values);
    return;
  }
  if (button.hasAttribute("data-add") || button.hasAttribute("data-plus")) {
    changeQuantity(button.dataset.add || button.dataset.plus, 1);
    return;
  }
  if (button.hasAttribute("data-minus")) {
    changeQuantity(button.dataset.minus, -1);
    return;
  }
  if (button.hasAttribute("data-variant")) {
    const variant = variants.find((item) => item.id === button.dataset.variant);
    if (!variant) return;
    selectedVariants[variant.product.id] = variant.id;
    const grid = document.querySelector("#product-grid");
    grid.innerHTML = renderProducts(searchQuery ? searchVariants(searchQuery) : getVisibleVariants());
    bindProductImageFallbacks(grid);
    return;
  }
  if (button.hasAttribute("data-jump")) {
    const target = document.querySelector(`[id="product-${CSS.escape(button.dataset.jump)}"]`);
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
});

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
