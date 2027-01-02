import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { esc, formatINR, uploadProductImage, uploadShopLogo as uploadShopLogoFile, toast, buildWhatsAppBill, buildUpiLink, buildDeliveryMapsUrl, shopMonogram, isGoogleMapsUrl } from "./utils.js";
import { getCuratedFoodImage, resolveAutoProductImage } from "./foodImages.js";

const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const app = document.querySelector("#admin-app");
const nav = document.querySelector("#admin-nav");
let user, shop, activeTab = "orders";
let ownedShops = [];
let activeOrderFilter = "pending";
let orderSearchQuery = "";
const starterPasswordNoticeKey = "dukanflow_starter_password_notice_dismissed";
const adminOrderReturnPathKey = "dukanflow_admin_order_return_to";
let initialOrderDeepLink = "";
let exactOrderSearchQuery = "";
const orderStatuses = ["all", "pending", "confirmed", "completed", "cancelled"];
const orderStatusLabels = { all: "All", pending: "Pending", confirmed: "Confirmed", completed: "Delivered", cancelled: "Cancelled" };

const tabs = [
  ["orders", "Orders", `<svg class="svg-icon" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 9h8M8 13h8M8 17h5"/></svg>`],
  ["products", "Products", `<svg class="svg-icon" viewBox="0 0 24 24"><path d="M4 7h16l-1 13H5L4 7zM8 7a4 4 0 018 0"/></svg>`],
  ["stock", "Stock", `<svg class="svg-icon" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>`],
  ["stats", "Stats", `<svg class="svg-icon" viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>`],
  ["profile", "QR & Profile", `<svg class="svg-icon" viewBox="0 0 24 24"><rect x="3" y="3" width="6" height="6"/><rect x="15" y="3" width="6" height="6"/><rect x="3" y="15" width="6" height="6"/><path d="M15 15h3v3h-3zM21 21h-3M21 15v3"/></svg>`]
];
const shopThemes = [
  ["zomato-coral", "Classic Coral", "Coral red"],
  ["blinkit-green", "Fresh Green", "Grocery green"],
  ["diwali-gold", "Diwali Gold", "Maroon & gold"],
  ["christmas-eve", "Christmas Eve", "Pine green"],
  ["holi-fest", "Holi Fest", "Vibrant magenta"],
  ["eid-emerald", "Eid Emerald", "Emerald & gold"],
  ["midnight-canteen", "Midnight Canteen", "Night mode"]
];

async function init() {
  initializeStarterPasswordNotice();
  document.querySelector("#admin-logout").addEventListener("click", logout);
  document.querySelector("#admin-shop-switch").addEventListener("change", (event) => {
    const nextShop = ownedShops.find((item) => item.id === event.currentTarget.value);
    if (!nextShop) {
      toast("That shop is not available to your account.", "error");
      event.currentTarget.value = shop?.id || "";
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set("shop", nextShop.id);
    window.location.assign(url.href);
  });
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) {
    const requestedOrder = new URLSearchParams(location.search).get("order");
    if (requestedOrder !== null) {
      try {
        sessionStorage.setItem(adminOrderReturnPathKey, `/admin?order=${encodeURIComponent(requestedOrder)}`);
      } catch (error) {
        console.error("Could not preserve the requested admin order link.", error);
      }
    }
    return location.href = "/login";
  }
  user = sessionData.session.user;
  const { data: profile, error: profileError } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profileError) {
    toast(profileError.message, "error");
    app.innerHTML = `<div class="empty-state">Unable to load your partner profile.</div>`;
    return;
  }
  if (profile?.role === "super_admin") return location.href = "/superadmin";
  if (profile?.role !== "shopkeeper") return location.href = "/login";

  let ownerQuery = supabase.from("shops").select("*");
  ownerQuery = user.email
    ? ownerQuery.or(`owner_id.eq.${user.id},owner_email.ilike.${escapeLikePattern(user.email)}`)
    : ownerQuery.eq("owner_id", user.id);
  let error;
  ({ data: ownedShops, error } = await ownerQuery.order("created_at", { ascending: false }));
  ownedShops = ownedShops || [];
  const requestedShopId = new URLSearchParams(location.search).get("shop");
  const shopRow = ownedShops.find((item) => item.id === requestedShopId) ||
    ownedShops.find((item) => ["active", "trial"].includes(item.subscription_status)) ||
    ownedShops[0] || null;
  if (error || !shopRow) {
    if (error) toast(error.message, "error");
    app.innerHTML = `<div class="empty-state"><h2>No shop linked</h2><p>Complete shop activation or contact the Dukanava administrator.</p></div>`;
    return;
  }
  if (shopRow.subscription_status === "paused") {
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) {
      console.error("Could not clear the paused shop session.", signOutError);
      toast(signOutError.message, "error");
    }
    user = null;
    shop = null;
    ownedShops = [];
    window.location.replace("/login?reason=paused");
    return;
  }
  shop = shopRow;
  initialOrderDeepLink = new URLSearchParams(location.search).get("order")?.trim() || "";
  if (initialOrderDeepLink) {
    activeOrderFilter = "all";
    exactOrderSearchQuery = initialOrderDeepLink;
  }
  renderShopSwitcher();
  renderNav();
  renderTab();
}

async function logout() {
  const { error } = await supabase.auth.signOut();
  if (error) return toast(error.message, "error");
  user = null;
  shop = null;
  ownedShops = [];
  activeTab = "orders";
  app.replaceChildren();
  nav.replaceChildren();
  window.location.replace("/login");
}

function renderShopSwitcher() {
  const control = document.querySelector("#shop-switcher-control");
  const select = document.querySelector("#admin-shop-switch");
  control.hidden = ownedShops.length < 2;
  if (control.hidden) return;
  select.replaceChildren(...ownedShops.map((ownedShop) => {
    const option = document.createElement("option");
    option.value = ownedShop.id;
    option.textContent = ownedShop.name;
    return option;
  }));
  select.value = shop.id;
}

function escapeLikePattern(value) {
  return value.replace(/[\\%_]/g, "\\$&");
}

function renderNav() {
  nav.innerHTML = tabs.map(([id, label, icon]) =>
    `<button class="nav-item ${id === activeTab ? "active" : ""}" data-tab="${id}"><span>${icon}</span>${esc(label)}</button>`
  ).join("");
  nav.querySelectorAll("[data-tab]").forEach((button) => button.addEventListener("click", () => {
    activeTab = button.dataset.tab;
    renderNav();
    renderTab();
  }));
}

function head(title, action = "") {
  app.innerHTML = `<header class="admin-head"><div class="admin-brand">${shopLogoMarkup("admin-shop-logo")}<div><small>${esc(shop.name)}</small><h1>${esc(title)}</h1></div></div>${action}</header>${shop.subscription_status === "paused" ? `<div class="subscription-warning" role="alert"><strong>Your subscription is paused.</strong> Please renew to reactivate your storefront.</div>` : ""}`;
  bindLogoFallbacks(app);
}

function readOrderItems(order) {
  if (Array.isArray(order.items)) return order.items;
  if (typeof order.items !== "string") return null;
  try {
    const items = JSON.parse(order.items);
    return Array.isArray(items) ? items : null;
  } catch {
    return null;
  }
}

function orderAmount(value, fallback = 0) {
  if (value === null || value === undefined || value === "") return fallback;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : fallback;
}

function renderOrderBreakdown(order) {
  const items = readOrderItems(order);
  const lines = (items || []).filter((item) => item && typeof item === "object").map((item) => {
    const name = String(item.product_name || item.name || "Item");
    const variant = String(item.variant_label || item.variant || "");
    const quantity = orderAmount(item.qty || item.quantity, 0);
    const unitPrice = orderAmount(item.unit_price || item.price, 0);
    const rawLineTotal = item.line_total;
    const lineTotal = rawLineTotal === null || rawLineTotal === undefined || rawLineTotal === ""
      ? unitPrice * quantity
      : orderAmount(rawLineTotal, unitPrice * quantity);
    return {
      name: `${name}${variant ? ` (${variant})` : ""}`,
      quantity,
      lineTotal
    };
  });
  const itemSubtotal = lines.reduce((sum, item) => sum + item.lineTotal, 0);
  const subtotal = orderAmount(order.subtotal_amount ?? order.subtotal, itemSubtotal);
  const deliveryFee = orderAmount(order.delivery_fee ?? order.delivery_amount, 0);
  const discount = orderAmount(order.discount_amount ?? order.voucher_discount, 0);
  const finalTotal = orderAmount(order.total_amount ?? order.final_total, Math.max(0, subtotal - discount) + deliveryFee);

  return `<section class="order-breakdown" aria-label="Ordered items and total">
    <h3>Ordered Items</h3>
    ${lines.length ? `<ul class="order-items-list">${lines.map((item) => `<li><span>${esc(item.name)} <b>× ${esc(item.quantity)}</b></span><strong>— ${formatINR(item.lineTotal)}</strong></li>`).join("")}</ul>` : `<p class="order-items-empty">Item details unavailable.</p>`}
    <div class="order-total-lines">
      <div><span>Subtotal</span><strong>${formatINR(subtotal)}</strong></div>
      <div><span>Delivery Fee</span><strong>${deliveryFee > 0 ? formatINR(deliveryFee) : "FREE"}</strong></div>
      ${discount > 0 ? `<div class="order-discount-line"><span>Voucher Discount</span><strong>− ${formatINR(discount)}</strong></div>` : ""}
      <div class="order-final-line"><span>Grand Total</span><strong>${formatINR(finalTotal)}</strong></div>
    </div>
  </section>`;
}

async function renderTab() {
  if (activeTab === "orders") await renderOrders();
  if (activeTab === "products") await renderProducts();
  if (activeTab === "stock") await renderStock();
  if (activeTab === "stats") await renderStats();
  if (activeTab === "profile") renderProfile();
}

async function renderOrders(filter = activeOrderFilter) {
  const deepLinkOrder = initialOrderDeepLink;
  initialOrderDeepLink = "";
  activeOrderFilter = filter;
  head("Orders");
  app.append(document.querySelector("#admin-order-search-template").content.cloneNode(true));
  app.insertAdjacentHTML("beforeend", `<div class="filter-row">${orderStatuses.map((status) => `<button class="chip order-filter ${filter === status ? "active" : ""}" data-filter="${status}"><span>${orderStatusLabels[status]}</span><span class="filter-count" data-count="${status}">—</span></button>`).join("")}</div><div id="order-list"><div class="skeleton"></div></div>`);
  app.querySelectorAll("[data-filter]").forEach((button) => button.addEventListener("click", () => renderOrders(button.dataset.filter)));
  const searchInput = app.querySelector("#order-search-input");
  const clearSearchButton = app.querySelector("#clear-order-search");
  searchInput.value = orderSearchQuery;
  clearSearchButton.hidden = !orderSearchQuery;
  searchInput.addEventListener("input", () => {
    orderSearchQuery = searchInput.value;
    clearSearchButton.hidden = !orderSearchQuery;
    applyOrderSearch(document.querySelector("#order-list"), filter, orderSearchQuery,
      orderSearchQuery === exactOrderSearchQuery ? exactOrderSearchQuery : "");
  });
  clearSearchButton.addEventListener("click", () => {
    orderSearchQuery = "";
    searchInput.value = "";
    clearSearchButton.hidden = true;
    applyOrderSearch(document.querySelector("#order-list"), filter, orderSearchQuery);
    searchInput.focus();
  });
  const makeCountQuery = (status) => {
    let query = supabase.from("orders").select("id", { count: "exact", head: true }).eq("shop_id", shop.id);
    if (status !== "all") query = query.eq("status", status);
    return query;
  };
  let ordersQuery = supabase.from("orders")
    .select("id,shop_id,order_code,customer_name,customer_phone,delivery_note,customer_maps_url,order_type,instructions,payment_method,payment_mode,status,items,subtotal_amount,discount_amount,delivery_fee,total_amount,created_at,cancelled_by,cancelled_at")
    .eq("shop_id", shop.id);
  if (filter !== "all") ordersQuery = ordersQuery.eq("status", filter);
  const [orderResult, blockedResult, ...countResults] = await Promise.all([
    ordersQuery.order("created_at", { ascending: false }),
    supabase.from("blocked_phones").select("phone").eq("shop_id", shop.id),
    ...orderStatuses.map(makeCountQuery)
  ]);
  const { data: orders, error } = orderResult;
  if (error) return toast(error.message, "error");
  if (blockedResult.error) return toast(blockedResult.error.message, "error");
  const blockedPhones = new Set((blockedResult.data || []).map((row) => row.phone));
  countResults.forEach((result, index) => {
    if (result.error) toast(result.error.message, "error");
    document.querySelector(`[data-count="${orderStatuses[index]}"]`).textContent = result.error ? "!" : String(result.count ?? 0);
  });
  const list = document.querySelector("#order-list");
  list.innerHTML = (orders || []).length ? orders.map((order) => {
    const mapsUrl = orderDeliveryMapsUrl(order);
    return `
    <article class="order-card" data-order="${esc(order.id)}" data-order-code="${esc(orderDisplayCode(order).toLocaleLowerCase())}" data-phone="${esc(order.customer_phone)}" data-order-search="${esc(`Order #${orderDisplayCode(order)} ${orderDisplayCode(order)} ${order.customer_name || ""} ${order.customer_phone || ""}`.toLocaleLowerCase())}">
      <header>
        <div class="order-heading">
          <strong class="order-code">Order #${esc(orderDisplayCode(order))}</strong>
          <time class="order-placed-at" datetime="${esc(order.created_at || "")}">Placed ${esc(formatOrderDateTime(order.created_at))}</time>
          <strong>${esc(order.customer_name)}</strong>
        </div>
        <small>${esc(order.status)}</small>
      </header>
      ${order.status === "cancelled" ? `<div class="order-cancellation-banner"><strong>${order.cancelled_by === "customer" ? "Cancelled by Customer" : order.cancelled_by === "shop" ? "Cancelled by Shop" : "Cancelled"} • </strong><time>${esc(formatOrderDateTime(order.cancelled_at))}</time></div>` : ""}
      <p><a href="tel:+91${esc(order.customer_phone)}" style="display:inline-flex;align-items:center;gap:6px"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M7 3H4a1 1 0 00-1 1c0 9.4 7.6 17 17 17a1 1 0 001-1v-3l-4-1-1.5 2A13 13 0 016 7l2-1-1-3z"/></svg>+91 ${esc(order.customer_phone)}</a><br><small>${order.order_type === "pickup" ? "Order Type: Self-Pickup" : `Order Type: Delivery · Address: ${esc(order.delivery_note || "—")}`}</small>${order.instructions ? `<br><small>Cooking / Order Instructions: ${esc(order.instructions)}</small>` : ""}</p>
      ${mapsUrl ? `<a class="btn btn-outline order-map-link" href="${esc(mapsUrl)}" target="_blank" rel="noopener noreferrer">📍 Open in Maps</a>` : ""}
      <p><strong>${esc(order.payment_mode || (order.payment_method === "UPI" ? `UPI Prepayment — ${formatINR(order.total_amount)}` : "Cash on Delivery"))}</strong></p>
      ${renderOrderBreakdown(order)}
      ${order.status !== "cancelled" || blockedPhones.has(order.customer_phone) ? `<div class="order-actions">
        ${order.status === "pending" ? `<button class="btn btn-primary" data-confirm>Confirm Order</button>` : ""}
        ${order.status === "confirmed" ? `<button class="btn btn-primary" data-deliver>Mark Delivered & Paid</button>` : ""}
        ${order.status === "pending" || order.status === "confirmed" ? `<button class="btn btn-danger" data-cancel>${order.status === "pending" ? "Dismiss / Cancel" : "Cancel Order"}</button>` : ""}
        ${order.status !== "cancelled" ? `<button class="btn btn-outline" data-print>Print / Share</button>` : ""}
        ${blockedPhones.has(order.customer_phone) ? `<button class="btn btn-outline" data-unblock>Unblock</button>` : order.status !== "cancelled" ? `<button class="btn btn-outline" data-block>Block Phone</button>` : ""}
      </div>` : ""}
    </article>`;
  }).join("") : `<div class="empty-state">${esc(orderEmptyMessage(filter))}</div>`;
  if (deepLinkOrder) {
    orderSearchQuery = deepLinkOrder;
    searchInput.value = deepLinkOrder;
    clearSearchButton.hidden = false;
  }
  applyOrderSearch(list, filter, orderSearchQuery,
    orderSearchQuery === exactOrderSearchQuery ? exactOrderSearchQuery : "");
  list.querySelectorAll("[data-order]").forEach((card) => {
    card.querySelector("[data-confirm]")?.addEventListener("click", () => changeOrder(card.dataset.order, "confirmed", filter, card));
    card.querySelector("[data-deliver]")?.addEventListener("click", () => changeOrder(card.dataset.order, "completed", filter, card));
    card.querySelector("[data-cancel]")?.addEventListener("click", () => changeOrder(card.dataset.order, "cancelled", filter, card));
    card.querySelector("[data-print]")?.addEventListener("click", () => {
      const order = (orders || []).find((item) => item.id === card.dataset.order);
      if (order) printDeliverySlip(order);
    });
    card.querySelector("[data-block]")?.addEventListener("click", () => blockPhone(card.dataset.order, filter));
    card.querySelector("[data-unblock]")?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      await unblockPhone(card.dataset.phone, filter);
      if (button.isConnected) button.disabled = false;
    });
  });
}

function applyOrderSearch(list, filter, query, exactOrderCode = "") {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const normalizedOrderCode = exactOrderCode.trim().toLocaleLowerCase();
  const cards = [...list.querySelectorAll(".order-card")];
  const matchesQuery = (card) => normalizedOrderCode
    ? card.dataset.orderCode === normalizedOrderCode
    : card.dataset.orderSearch.includes(normalizedQuery);
  const matchingCards = cards.filter(matchesQuery);
  cards.forEach((card) => {
    card.hidden = !matchesQuery(card);
  });

  const searchEmpty = list.querySelector("[data-order-search-empty]");
  if (normalizedQuery && cards.length && !matchingCards.length) {
    if (!searchEmpty) list.insertAdjacentHTML("beforeend", `<div class="empty-state" data-order-search-empty>No orders match your search.</div>`);
  } else {
    searchEmpty?.remove();
  }
  const emptyState = list.querySelector(".empty-state");
  if (emptyState && !cards.length && normalizedQuery) {
    emptyState.textContent = orderEmptyMessage(filter, true);
  } else if (emptyState && !cards.length) {
    emptyState.textContent = orderEmptyMessage(filter);
  }
}

function orderEmptyMessage(filter, searching = false) {
  const scope = filter === "all" ? "orders" : `${orderStatusLabels[filter].toLowerCase()} orders`;
  return `No ${scope}${searching ? " match your search." : ""}`;
}

function printDeliverySlip(order) {
  const storeUrl = `${location.origin}/?shop=${encodeURIComponent(shop.slug)}`;
  const orderCode = orderDisplayCode(order);
  const orderTime = formatOrderDateTime(order.created_at);
  const mapsUrl = orderDeliveryMapsUrl(order);
  const slip = document.createElement("div");
  slip.className = "print-slip";
  slip.innerHTML = `
    <div class="receipt-branding">${shopLogoMarkup("receipt-shop-logo")}<h2>${esc(shop.name)}</h2></div>
    <div class="delivery-order-meta"><strong>Order #${esc(orderCode)}</strong><time datetime="${esc(order.created_at || "")}">Placed ${esc(orderTime)}</time></div>
    <p><strong>Customer:</strong> ${esc(order.customer_name)}<br><strong>Phone:</strong> ${esc(order.customer_phone)}<br><strong>Order Type:</strong> ${order.order_type === "pickup" ? "Self-Pickup" : "Delivery"}${order.order_type === "pickup" ? "" : `<br><strong>Address:</strong> ${esc(order.delivery_note || "—")}`}${order.instructions ? `<br><strong>Cooking / Order Instructions:</strong> ${esc(order.instructions)}` : ""}</p>
    ${renderOrderBreakdown(order)}
    ${order.payment_method === "COD" ? `<h3>COD Amount Due: ${formatINR(order.total_amount)}</h3>` : "<p>Paid via UPI</p>"}
    ${mapsUrl ? `<a class="btn btn-outline order-map-link" href="${esc(mapsUrl)}" target="_blank" rel="noopener noreferrer">📍 Open in Maps</a>` : ""}
    ${shop.upi_id ? `<div id="delivery-upi-qr" style="display:grid;place-items:center"></div>` : ""}
    <div id="delivery-order-qr" style="display:grid;place-items:center;margin-top:12px"></div>
    <button class="btn btn-primary" id="delivery-whatsapp">${order.order_type === "pickup" ? "Share Order on WhatsApp" : "Forward to Delivery Boy on WhatsApp"}</button>
  `;
  document.body.appendChild(slip);
  if (window.QRCode) {
    new QRCode(slip.querySelector("#delivery-order-qr"), { text: storeUrl, width: 120, height: 120 });
    if (shop.upi_id) {
      const upi = `upi://pay?pa=${encodeURIComponent(shop.upi_id)}&pn=${encodeURIComponent(shop.name)}&am=${Number(order.total_amount).toFixed(2)}&tr=${encodeURIComponent(order.order_code)}&cu=INR`;
      new QRCode(slip.querySelector("#delivery-upi-qr"), { text: upi, width: 120, height: 120 });
    }
    bindLogoFallbacks(slip);
  }
  slip.querySelector("#delivery-whatsapp").addEventListener("click", () => {
    const details = `${shop.name} Order\nOrder #${orderCode}\nPlaced ${orderTime}\n${order.customer_name}\n${order.customer_phone}\nOrder Type: ${order.order_type === "pickup" ? "Self-Pickup" : "Delivery"}${order.order_type === "pickup" ? "" : `\nDelivery Address: ${order.delivery_note || "—"}${mapsUrl ? `\nGoogle Maps Pin: ${mapsUrl}` : ""}`}${order.instructions ? `\nCooking / Order Instructions: ${order.instructions}` : ""}\nCOD: ${formatINR(order.total_amount)}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(details)}`, "_blank");
  });
  window.print();
  setTimeout(() => slip.remove(), 500);
}

function orderDeliveryMapsUrl(order) {
  if (order.order_type === "pickup") return "";
  return buildDeliveryMapsUrl({
    lat: order.lat,
    lng: order.lng,
    mapsUrl: order.customer_maps_url,
    address: order.delivery_note
  });
}

function orderDisplayCode(order) {
  return String(order.order_code || order.bill_number || String(order.id || "").slice(0, 8).toUpperCase() || "—");
}

function formatOrderDateTime(value) {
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

async function changeOrder(id, status, filter = activeOrderFilter, card = null) {
  const actionButtons = card?.querySelectorAll("[data-confirm], [data-deliver], [data-cancel]") || [];
  actionButtons.forEach((button) => { button.disabled = true; });
  const { error } = await supabase.rpc("update_order_status", { p_order_id: id, p_new_status: status });
  if (error) {
    actionButtons.forEach((button) => { button.disabled = false; });
    return toast(error.message, "error");
  }
  toast(status === "completed" ? "Order delivered" : status === "cancelled" ? "Order cancelled" : status === "confirmed" ? "Order confirmed" : "Order updated");

  if (activeTab === "orders" && activeOrderFilter === filter && filter !== "all" && card?.isConnected) {
    card.classList.add("is-removing");
    await new Promise((resolve) => window.setTimeout(resolve, 180));
  }
  if (activeTab === "orders") {
    await renderOrders();
  } else if (activeTab === "stats") {
    await renderStats();
  }
}

async function blockPhone(orderId, filter) {
  const { data: order, error: orderError } = await supabase.from("orders").select("customer_phone").eq("id", orderId).eq("shop_id", shop.id).single();
  if (orderError) return toast(orderError.message, "error");
  const { error } = await supabase.from("blocked_phones").insert({ shop_id: shop.id, phone: order.customer_phone });
  if (error) return toast(error.message, "error");
  toast("Phone blocked");
  await renderOrders(filter);
}

async function unblockPhone(phone, refreshOrdersFilter = null) {
  const { error } = await supabase.from("blocked_phones").delete()
    .eq("shop_id", shop.id)
    .eq("phone", phone);
  if (error) return toast(error.message, "error");
  toast(`+91 ${phone} unblocked`);
  await renderBlockedPhones();
  if (refreshOrdersFilter) await renderOrders(refreshOrdersFilter);
}

async function renderBlockedPhones() {
  const target = document.querySelector("#blocked-list-items");
  if (!target) return;
  const { data, error } = await supabase.from("blocked_phones")
    .select("phone")
    .eq("shop_id", shop.id)
    .order("created_at", { ascending: false });
  if (error) {
    target.innerHTML = `<p class="blocked-list-error">Unable to load blocked numbers.</p>`;
    return toast(error.message, "error");
  }
  target.innerHTML = data?.length
    ? data.map((row) => `<div class="blocked-number-row"><strong>+91 ${esc(row.phone)}</strong><button class="btn btn-outline" type="button" data-unblock-phone="${esc(row.phone)}">Unblock</button></div>`).join("")
    : `<p class="blocked-list-empty">No blocked numbers.</p>`;
  target.querySelectorAll("[data-unblock-phone]").forEach((button) => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      await unblockPhone(button.dataset.unblockPhone);
      if (button.isConnected) button.disabled = false;
    });
  });
}

async function renderProducts() {
  head("Products", `<div class="admin-head-actions"><button class="btn btn-outline" id="auto-fill-missing-photos" type="button">Auto-Fill Missing Photos</button><button class="btn btn-primary" id="add-product">Add Product</button></div>`);
  app.insertAdjacentHTML("beforeend", `<div id="product-list"><div class="skeleton"></div></div>`);
  document.querySelector("#add-product").addEventListener("click", () => openProductForm());
  const { data: products, error } = await supabase.from("products").select("*, product_variants(*)").eq("shop_id", shop.id).order("created_at", { ascending: false });
  if (error) return toast(error.message, "error");
  document.querySelector("#auto-fill-missing-photos").addEventListener("click", (event) => {
    autoFillMissingProductPhotos(products || [], event.currentTarget);
  });
  const list = document.querySelector("#product-list");
  list.innerHTML = products?.length ? `<div class="admin-product-grid">${products.map((product) => `
    <article class="admin-product-card" data-product-card="${esc(product.id)}">
      <div class="admin-product-thumb-col">
        <div class="admin-product-thumb">${productThumbnailMarkup(product)}</div>
        <label class="admin-photo-upload-btn" title="1-click upload photo">
          <span>${product.image_url ? "Change Photo" : "+ Photo"}</span>
          <input type="file" accept="image/*" data-quick-photo="${esc(product.id)}" hidden>
        </label>
      </div>
      <div class="admin-product-copy">
        <div class="admin-product-heading"><div><h3>${esc(product.name)}</h3><small>${esc(product.category)}${product.subcategory ? ` · ${esc(product.subcategory)}` : ""}</small></div>
          <div class="admin-product-actions"><button class="icon-btn" data-edit="${esc(product.id)}" aria-label="Edit ${esc(product.name)}"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M4 20l4.5-1L19 8.5 15.5 5 5 15.5 4 20zM13.5 7l3.5 3.5"/></svg></button><button class="icon-btn" data-delete="${esc(product.id)}" aria-label="Delete ${esc(product.name)}"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M5 7h14M9 7V4h6v3M8 7l1 13h6l1-13"/></svg></button></div>
        </div>
        <div class="admin-product-variants">${(product.product_variants || []).map((variant) => `<span><strong>${esc(variant.label)}</strong><b>${formatINR(variant.price)}</b></span>`).join("") || `<small>No variants yet</small>`}</div>
      </div>
    </article>`).join("")}</div>` : `<div class="empty-state">No products yet. Add your first product to get started.</div>`;
  bindProductThumbnailFallbacks(list);
  list.querySelectorAll("[data-quick-photo]").forEach((input) => input.addEventListener("change", async (event) => {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    const product = products.find((item) => item.id === input.dataset.quickPhoto);
    if (!product) return;
    const label = input.closest(".admin-photo-upload-btn");
    const labelText = label?.querySelector("span");
    const card = input.closest("[data-product-card]");
    const thumb = card?.querySelector(".admin-product-thumb");
    if (labelText) labelText.textContent = "Uploading…";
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
      if (thumb) {
        thumb.innerHTML = `<img src="${esc(publicUrl)}" alt="${esc(product.name)}" data-category="${esc(product.category || "")}" loading="lazy">`;
        bindProductThumbnailFallbacks(thumb);
      }
      if (labelText) labelText.textContent = "Change Photo";
      toast(`Photo updated for ${product.name}`);
    } catch (uploadError) {
      toast(uploadError instanceof Error ? uploadError.message : "Photo upload failed", "error");
      if (labelText) labelText.textContent = product.image_url ? "Change Photo" : "+ Photo";
    } finally {
      input.disabled = false;
      input.value = "";
    }
  }));
  list.querySelectorAll("[data-edit]").forEach((button) => button.addEventListener("click", () => openProductForm(products.find((p) => p.id === button.dataset.edit))));
  list.querySelectorAll("[data-delete]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm("Delete this product?")) return;
    const { error: deleteError } = await supabase.from("products").delete().eq("id", button.dataset.delete);
    if (deleteError) return toast(deleteError.message, "error");
    toast("Product deleted"); renderProducts();
  }));
}

async function autoFillMissingProductPhotos(products, button) {
  const missing = products.filter((product) => !String(product.image_url || "").trim());
  if (!missing.length) return toast("All products already have photos.");

  button.disabled = true;
  let updated = 0;
  let unresolved = 0;
  const failures = [];
  for (let offset = 0; offset < missing.length; offset += 4) {
    const batch = missing.slice(offset, offset + 4);
    button.textContent = `Finding photos… ${Math.min(offset + batch.length, missing.length)}/${missing.length}`;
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
  button.textContent = "Auto-Fill Missing Photos";
  toast(`Added photos to ${updated} product(s).${unresolved ? ` ${unresolved} skipped.` : ""}${failures.length ? ` ${failures.length} failed: ${failures[0]}` : ""}`, failures.length ? "error" : "success");
  renderProducts();
}

function bindProductThumbnailFallbacks(root) {
  root.querySelectorAll(".admin-product-thumb img").forEach((image) => image.addEventListener("error", () => {
    image.parentElement.innerHTML = productThumbnailMarkup({
      name: image.alt,
      category: image.dataset.category
    });
  }, { once: true }));
}

function productThumbnailMarkup(product) {
  if (product.image_url) return `<img src="${esc(product.image_url)}" alt="${esc(product.name)}" data-category="${esc(product.category || "")}" loading="lazy">`;
  const category = `${product.category || ""} ${product.subcategory || ""}`.toLowerCase();
  let kind = "grocery";
  let drawing = `<path d="M20 22H4l2-13h12l2 13zM9 9V6a3 3 0 016 0v3M9 14h6"/>`;
  if (/noodle|pasta|maggi/.test(category)) {
    kind = "noodles";
    drawing = `<path d="M5 13h14l-2 7H7l-2-7zM4 11h16M9 10c-2-2 2-2 0-4m4 4c-2-2 2-2 0-4m4 4c-2-2 2-2 0-4"/>`;
  } else if (/beverage|drink|water|juice|tea|coffee/.test(category)) {
    kind = "beverages";
    drawing = `<path d="M7 5h10l-1 16H8L7 5zM6 5h12M10 2h4m-4 8h4m-4 4h4"/>`;
  } else if (/sandwich/.test(category)) {
    kind = "sandwiches";
    drawing = `<path d="M4 12c1-5 4-8 8-8s7 3 8 8l-8 8-8-8zM6 12h12M8 14l2 2m4-2l2 2"/>`;
  } else if (/snack|chip|namkeen|biscuit/.test(category)) {
    kind = "snacks";
    drawing = `<path d="M8 4h8l3 3v13H5V7l3-3zM8 4v4h8V4M9 13h6m-6 3h4"/>`;
  } else if (/soap|detergent|clean|wash/.test(category)) {
    kind = "cleaning";
    drawing = `<path d="M9 4h6v3h3v13H6V7h3V4zM9 4h6m-5 8h4m-4 3h4"/>`;
  } else if (/dairy|milk|curd|paneer/.test(category)) {
    kind = "dairy";
    drawing = `<path d="M8 4h8l2 4v12H6V8l2-4zM8 4l2 4h8M10 13h4m-4 3h4"/>`;
  } else if (/bakery|bread|cake/.test(category)) {
    kind = "bakery";
    drawing = `<path d="M5 13c0-5 3-9 7-9s7 4 7 9v7H5v-7zM5 13h14m-10-5l1 2m4-2l-1 2"/>`;
  }
  return `<svg class="admin-category-art art-${kind}" viewBox="0 0 64 64" aria-hidden="true"><rect class="art-bg" x="3" y="3" width="58" height="58" rx="18"/><g class="art-lines" transform="translate(12 12) scale(1.65)">${drawing}</g></svg>`;
}

async function openProductForm(existing = null) {
  const { data: allProducts } = await supabase.from("products").select("id,name").eq("shop_id", shop.id);
  openSheet(`
    <div class="sheet-head"><h3>${existing ? "Edit Product" : "Add Product"}</h3><button class="icon-btn sheet-close" aria-label="Close"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <form id="product-form" class="form-grid">
      <label>Product Name<input name="name" value="${esc(existing?.name || "")}" required></label>
      <label>Category<input name="category" value="${esc(existing?.category || "")}" required></label>
      <label>Subcategory<input name="subcategory" value="${esc(existing?.subcategory || "")}"></label>
      <label>Search Tags<input name="tags" value="${esc(existing?.search_tags || "")}"></label>
      <label>Replacement Product<select name="replacement"><option value="">None</option>${(allProducts || []).filter((p) => p.id !== existing?.id).map((p) => `<option value="${esc(p.id)}" ${existing?.replacement_product_id === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
      <div class="product-photo-control">
        <span class="product-photo-label">Product Photo</span>
        <div class="product-photo-row">
          <div id="product-form-preview" class="admin-product-thumb">${productThumbnailMarkup(existing || { name: "", category: "" })}</div>
          <div class="product-photo-actions">
            <label class="btn btn-outline logo-upload-label" for="product-photo-file">${existing?.image_url ? "Change Photo" : "Upload Photo"}</label>
            <input id="product-photo-file" name="photo" type="file" accept="image/*" hidden>
            <button class="btn btn-outline" type="button" id="product-remove-photo" ${existing?.image_url ? "" : "hidden"}>Remove</button>
            <small id="product-photo-status">Auto-compressed (&lt;100KB)</small>
          </div>
        </div>
      </div>
      <label>Or paste Image URL<input name="image_url" type="url" value="${esc(existing?.image_url || "")}" placeholder="https://…"></label>
      <label>Variant Label<input name="variant_label" value="${esc(existing?.product_variants?.[0]?.label || "Standard")}" required></label>
      <label>Selling Price<input name="price" type="number" min="0" step=".01" value="${esc(existing?.product_variants?.[0]?.price || "")}" required></label>
      <label>Stock Quantity (blank = unlimited)<input name="stock" type="number" min="0" value="${esc(existing?.product_variants?.[0]?.stock_qty ?? "")}"></label>
      <label>In Stock<select name="in_stock"><option value="true" ${existing?.product_variants?.[0]?.in_stock !== false ? "selected" : ""}>Yes</option><option value="false" ${existing?.product_variants?.[0]?.in_stock === false ? "selected" : ""}>No</option></select></label>
      <button class="btn btn-primary" type="submit">${existing ? "Save Changes" : "Add Product"}</button>
    </form>`);
  const productForm = document.querySelector("#product-form");
  const photoInput = productForm.querySelector("#product-photo-file");
  const previewBox = productForm.querySelector("#product-form-preview");
  const photoStatus = productForm.querySelector("#product-photo-status");
  const removePhotoBtn = productForm.querySelector("#product-remove-photo");
  const imageUrlInput = productForm.elements.image_url;
  const submitBtn = productForm.querySelector('button[type="submit"]');
  const updateAutoPreview = () => {
    if (imageUrlInput.value.trim()) return;
    const previewUrl = getCuratedFoodImage(productForm.elements.name.value, productForm.elements.category.value);
    previewBox.innerHTML = `<img src="${esc(previewUrl)}" alt="Product photo suggestion">`;
    bindProductThumbnailFallbacks(previewBox);
  };
  productForm.elements.name.addEventListener("input", updateAutoPreview);
  productForm.elements.category.addEventListener("input", updateAutoPreview);

  photoInput.addEventListener("change", async () => {
    const file = photoInput.files?.[0];
    if (!file) return;
    const objectUrl = URL.createObjectURL(file);
    previewBox.innerHTML = `<img src="${objectUrl}" alt="Product preview">`;
    const previewImg = previewBox.querySelector("img");
    if (previewImg) previewImg.onload = () => URL.revokeObjectURL(objectUrl);
    photoStatus.textContent = "Compressing & uploading…";
    submitBtn.disabled = true;
    try {
      const publicUrl = await uploadProductImage(file, shop.id, supabase);
      imageUrlInput.value = publicUrl;
      previewBox.innerHTML = `<img src="${esc(publicUrl)}" alt="Product preview">`;
      removePhotoBtn.hidden = false;
      photoStatus.textContent = "Photo uploaded ✓";
      toast("Photo uploaded");
    } catch (uploadError) {
      photoStatus.textContent = uploadError instanceof Error ? uploadError.message : "Upload failed";
      toast(photoStatus.textContent, "error");
    } finally {
      submitBtn.disabled = false;
      photoInput.value = "";
    }
  });

  removePhotoBtn.addEventListener("click", () => {
    imageUrlInput.value = "";
    photoInput.value = "";
    previewBox.innerHTML = productThumbnailMarkup({
      name: productForm.elements.name.value,
      category: productForm.elements.category.value
    });
    removePhotoBtn.hidden = true;
    photoStatus.textContent = "Auto-compressed (<100KB)";
  });

  imageUrlInput.addEventListener("input", () => {
    const url = imageUrlInput.value.trim();
    if (url) {
      previewBox.innerHTML = `<img src="${esc(url)}" alt="Product preview">`;
      removePhotoBtn.hidden = false;
    } else {
      previewBox.innerHTML = productThumbnailMarkup({
        name: productForm.elements.name.value,
        category: productForm.elements.category.value
      });
      removePhotoBtn.hidden = true;
    }
  });

  productForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") || "").trim();
    const category = String(form.get("category") || "").trim();
    let imageUrl = String(form.get("image_url") || "").trim() || null;
    if (!existing && !imageUrl) {
      photoStatus.textContent = "Finding a matching photo…";
      imageUrl = await resolveAutoProductImage(name, category);
      if (imageUrl) imageUrlInput.value = imageUrl;
    }
    const payload = {
      shop_id: shop.id, name, category,
      subcategory: form.get("subcategory"), search_tags: form.get("tags"),
      replacement_product_id: form.get("replacement") || null, image_url: imageUrl
    };
    let productId = existing?.id;
    if (existing) {
      const { error } = await supabase.from("products").update(payload).eq("id", existing.id);
      if (error) return toast(error.message, "error");
    }
    else {
      const { data, error } = await supabase.from("products").insert(payload).select("id").single();
      if (error) return toast(error.message, "error");
      productId = data.id;
    }
    const stock = form.get("stock") === "" ? null : Number(form.get("stock"));
    const variantPayload = {
      shop_id: shop.id, product_id: productId, label: form.get("variant_label"),
      price: Number(form.get("price")), stock_qty: stock,
      in_stock: form.get("in_stock") === "true"
    };
    if (existing?.product_variants?.[0]) {
      const { error } = await supabase.from("product_variants").update(variantPayload).eq("id", existing.product_variants[0].id);
      if (error) return toast(error.message, "error");
    } else {
      const { error } = await supabase.from("product_variants").insert(variantPayload);
      if (error) return toast(error.message, "error");
    }
    closeSheet(); toast("Product saved"); renderProducts();
  });
}

async function renderStock() {
  head("Stock");
  app.insertAdjacentHTML("beforeend", `
    <div id="stock-list"><div class="skeleton"></div></div>
    <div class="panel-card"><strong>CSV Bulk Import</strong><p><small>Product,Category,Subcategory,Tags,Variant,Price,Stock,ImageURL (ImageURL is optional)</small></p><input type="file" id="csv-file" accept=".csv,text/csv"></div>`);
  const { data: products, error } = await supabase.from("products").select("*, product_variants(*)").eq("shop_id", shop.id);
  if (error) return toast(error.message, "error");
  const variants = (products || []).flatMap((product) => (product.product_variants || []).map((variant) => ({ ...variant, product })));
  const getStatus = (row) => !row.in_stock || (row.stock_qty != null && Number(row.stock_qty) === 0) ? "out" : row.stock_qty != null && Number(row.stock_qty) <= 5 ? "low" : "in";
  const sortedVariants = variants.sort((a, b) => {
    const rank = { out: 0, low: 1, in: 2 };
    return rank[getStatus(a)] - rank[getStatus(b)] ||
      (a.stock_qty == null ? Number.POSITIVE_INFINITY : Number(a.stock_qty)) -
      (b.stock_qty == null ? Number.POSITIVE_INFINITY : Number(b.stock_qty)) ||
      a.product.name.localeCompare(b.product.name);
  });
  const stockList = document.querySelector("#stock-list");
  stockList.innerHTML = sortedVariants.length ? `
    <section class="panel-card live-stock-panel">
      <div class="live-stock-heading"><div><h2>Live Stock List</h2><p>Every product variant and its current availability.</p></div><span class="live-stock-count">${sortedVariants.length} variants</span></div>
      <div class="live-stock-list">${sortedVariants.map((row) => {
        const status = getStatus(row);
        const statusLabel = status === "out" ? "Out of Stock" : status === "low" ? "Low Stock" : "In Stock";
        return `<article class="live-stock-row" data-stock-row="${esc(row.id)}">
          <div class="live-stock-product"><strong>${esc(row.product.name)}</strong><span>${esc(row.label)} · ${row.stock_qty == null ? "Unlimited" : `${esc(row.stock_qty)} in stock`}</span></div>
          <span class="stock-status stock-status-${status}">${statusLabel}</span>
          <div class="live-stock-controls">
            <button class="stock-quick-add" type="button" data-add-stock="${esc(row.id)}" data-amount="5">+5</button>
            <button class="stock-quick-add" type="button" data-add-stock="${esc(row.id)}" data-amount="10">+10</button>
            <label class="exact-stock-label">Exact qty<input data-stock-input type="number" min="0" step="1" inputmode="numeric" value="${row.stock_qty == null ? "" : esc(row.stock_qty)}" placeholder="Unlimited" aria-label="Exact stock quantity for ${esc(row.product.name)} ${esc(row.label)}"></label>
            <button class="btn btn-outline stock-save" type="button" data-stock-save="${esc(row.id)}">Save</button>
            <label class="stock-toggle-label"><span>In Stock</span><input type="checkbox" role="switch" data-in-stock="${esc(row.id)}" ${row.in_stock ? "checked" : ""} aria-label="Mark ${esc(row.product.name)} as in stock"><span class="stock-toggle"></span></label>
          </div>
        </article>`;
      }).join("")}</div>
    </section>` : `<div class="empty-state">No products or variants yet. Add a product to start tracking stock.</div>`;
  stockList.querySelectorAll("[data-add-stock]").forEach((button) => button.addEventListener("click", async () => {
    const row = variants.find((item) => item.id === button.dataset.addStock);
    if (!row) return;
    const { error: updateError } = await supabase.from("product_variants").update({
      stock_qty: (Number(row.stock_qty) || 0) + Number(button.dataset.amount), in_stock: true
    }).eq("id", row.id);
    if (updateError) return toast(updateError.message, "error");
    toast("Stock updated"); renderStock();
  }));
  stockList.querySelectorAll("[data-stock-save]").forEach((button) => button.addEventListener("click", async () => {
    const row = variants.find((item) => item.id === button.dataset.stockSave);
    const input = button.closest("[data-stock-row]")?.querySelector("[data-stock-input]");
    if (!row || !input) return;
    const rawValue = input.value.trim();
    const stockQty = rawValue === "" ? null : Number(rawValue);
    if (stockQty !== null && (!Number.isInteger(stockQty) || stockQty < 0)) {
      return toast("Enter a whole stock quantity of 0 or more.", "error");
    }
    const { error: updateError } = await supabase.from("product_variants").update({
      stock_qty: stockQty, in_stock: stockQty === null || stockQty > 0
    }).eq("id", row.id);
    if (updateError) return toast(updateError.message, "error");
    toast(stockQty === null ? "Stock set to unlimited" : "Stock quantity saved");
    renderStock();
  }));
  stockList.querySelectorAll("[data-in-stock]").forEach((input) => input.addEventListener("change", async () => {
    const row = variants.find((item) => item.id === input.dataset.inStock);
    if (input.checked && row?.stock_qty != null && Number(row.stock_qty) === 0) {
      input.checked = false;
      return toast("Add stock before marking this variant in stock.", "error");
    }
    const { error: updateError } = await supabase.from("product_variants").update({ in_stock: input.checked }).eq("id", input.dataset.inStock);
    if (updateError) {
      toast(updateError.message, "error");
      input.checked = !input.checked;
      return;
    }
    toast(input.checked ? "Marked in stock" : "Marked out of stock");
    renderStock();
  }));
  document.querySelector("#csv-file").addEventListener("change", importCsv);
}

async function importCsv(event) {
  const file = event.target.files[0];
  if (!file) return;
  const text = await file.text();
  const rows = text.split(/\r?\n/).filter((line) => line.trim()).map(parseCsvLine);
  for (const row of rows.slice(1)) {
    if (row.length < 7) continue;
    const [name, category, subcategory, tags, label, price, stock, imageUrl] = row.map((value) => value.trim());
    if (!name) continue;
    const resolvedImageUrl = imageUrl || await resolveAutoProductImage(name, category);
    const { data: product, error: productError } = await supabase.from("products").insert({
      shop_id: shop.id, name, category, subcategory, search_tags: tags, image_url: resolvedImageUrl || null
    }).select("id").single();
    if (productError) return toast(productError.message, "error");
    const { error: variantError } = await supabase.from("product_variants").insert({
      shop_id: shop.id, product_id: product.id, label, price: Number(price),
      stock_qty: stock === "" ? null : Number(stock), in_stock: true
    });
    if (variantError) return toast(variantError.message, "error");
  }
  toast("CSV import complete"); renderStock();
}

function parseCsvLine(line) {
  const values = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < line.length; index++) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') {
        value += '"';
        index++;
      } else quoted = !quoted;
    } else if (character === "," && !quoted) {
      values.push(value);
      value = "";
    } else value += character;
  }
  values.push(value);
  return values;
}
async function renderStats() {
  head("Stats & Rewards");
  app.insertAdjacentHTML("beforeend", `<div id="stats-content"><div class="skeleton"></div></div>`);
  const [productResult, orderResult] = await Promise.all([
    supabase.from("products").select("*, product_variants(*), replacement:replacement_product_id(*)").eq("shop_id", shop.id),
    supabase.from("orders").select("customer_name,customer_phone,total_amount,status,created_at").eq("shop_id", shop.id)
  ]);
  if (productResult.error) return toast(productResult.error.message, "error");
  if (orderResult.error) return toast(orderResult.error.message, "error");
  const products = productResult.data || [];
  const orders = orderResult.data || [];
  const variants = (products || []).flatMap((p) => p.product_variants || []);
  const outCount = variants.filter((v) => !v.in_stock).length;
  const newCount = (products || []).filter((p) => Date.now() - new Date(p.created_at).getTime() < 7 * 86400000).length;
  const replacementCount = (products || []).filter((p) => p.replacement_product_id).length;
  const completedOrders = orders.filter((order) => order.status === "completed");
  const notCancelledOrders = orders.filter((order) => order.status !== "cancelled");
  const pendingOrders = orders.filter((order) => ["pending", "confirmed"].includes(order.status));
  const sumAmounts = (rows) => rows.reduce((total, order) => total + Number(order.total_amount || 0), 0);
  const now = Date.now();
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const tomorrowStart = new Date(todayStart);
  tomorrowStart.setDate(tomorrowStart.getDate() + 1);
  const isCreatedBetween = (order, start, end) => {
    const createdAt = new Date(order.created_at).getTime();
    return Number.isFinite(createdAt) && createdAt >= start && createdAt < end;
  };
  const todayCompleted = completedOrders.filter((order) =>
    isCreatedBetween(order, todayStart.getTime(), tomorrowStart.getTime())
  );
  const last28Days = completedOrders.filter((order) =>
    isCreatedBetween(order, now - 28 * 86400000, now + 1)
  );
  const lastYear = completedOrders.filter((order) =>
    isCreatedBetween(order, now - 365 * 86400000, now + 1)
  );
  document.querySelector("#stats-content").innerHTML = `
    <section class="revenue-section"><div class="stats-section-heading"><h2>Revenue overview</h2><span>Completed orders only</span></div>
      <div class="kpi-grid revenue-kpi-grid">
        <div class="kpi revenue-kpi"><small>Total Orders</small><strong>${notCancelledOrders.length}</strong><span>${completedOrders.length} completed</span></div>
        <div class="kpi revenue-kpi"><small>Total Revenue</small><strong>${formatINR(sumAmounts(completedOrders))}</strong><span>Delivered &amp; paid</span></div>
        <div class="kpi revenue-kpi"><small>Today's Collection (₹)</small><strong>${formatINR(sumAmounts(todayCompleted))}</strong><span>Delivered &amp; paid today</span></div>
        <div class="kpi revenue-kpi pending-revenue"><small>Pending Revenue</small><strong>${formatINR(sumAmounts(pendingOrders))}</strong><span>Not yet delivered</span></div>
        <div class="kpi revenue-kpi"><small>Last 28 Days Revenue</small><strong>${formatINR(sumAmounts(last28Days))}</strong><span>Completed orders</span></div>
        <div class="kpi revenue-kpi"><small>Last 1 Year Revenue</small><strong>${formatINR(sumAmounts(lastYear))}</strong><span>Completed orders</span></div>
      </div>
    </section>
    <section class="inventory-overview"><div class="stats-section-heading"><h2>Inventory overview</h2><span>Live catalog health</span></div>
      <div class="kpi-grid inventory-kpi-grid">
        <div class="kpi"><small>Out of Stock</small><strong>${outCount}</strong></div>
        <div class="kpi"><small>New Stock · Last 7 Days</small><strong>${newCount}</strong></div>
        <div class="kpi"><small>Linked Replacements</small><strong>${replacementCount}</strong></div>
      </div>
    </section>
    <section class="panel-card voucher-manager">
      <div class="voucher-manager-heading"><div><h2>Create Voucher</h2><p>Set a discount and control who can redeem it.</p></div></div>
      <form id="voucher-form" class="form-grid">
        <label>Code<input name="code" maxlength="40" pattern="[A-Za-z0-9_-]+" placeholder="SNACK50" required></label>
        <label>Discount (₹)<input name="discount" type="number" min="0.01" step="0.01" placeholder="50" required></label>
        <label>Min Order Value (₹)<input name="min_order_amount" type="number" min="0" step="0.01" value="0" required></label>
        <label>Max Uses<input name="max_uses" type="number" min="1" step="1" value="1" required></label>
        <label>Optional Customer Phone<input name="customer_phone" type="tel" inputmode="numeric" pattern="[0-9]{10}" maxlength="10" placeholder="Leave blank for all customers"></label>
        <button class="btn btn-primary" type="submit">Create Voucher</button>
      </form>
    </section>
    <section id="voucher-list" class="panel-card voucher-list-panel"><div class="skeleton"></div></section>
    <div id="customer-list" class="panel-card"></div>`;
  const voucherForm = document.querySelector("#voucher-form");
    voucherForm.querySelector('[name="code"]').addEventListener("input", (event) => {
    event.currentTarget.value = event.currentTarget.value.toUpperCase();
  });
  voucherForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const submitButton = formElement.querySelector('[type="submit"]');
    const form = new FormData(formElement);
    const payload = {
      shop_id: shop.id,
      code: String(form.get("code")).trim().toUpperCase(),
      discount_amount: Number(form.get("discount")),
      min_order_amount: Number(form.get("min_order_amount")),
      max_uses: Number(form.get("max_uses")),
      customer_phone: String(form.get("customer_phone") || "").trim() || null,
      is_active: true
    };
    submitButton.disabled = true;
    const { error } = await supabase.from("vouchers").insert(payload);
    submitButton.disabled = false;
    if (error) return toast(error.message, "error");
    formElement.reset();
    formElement.elements.namedItem("min_order_amount").value = "0";
    formElement.elements.namedItem("max_uses").value = "1";
    toast(`Voucher ${payload.code} created`);
    await renderVoucherList();
  });
  await renderVoucherList();
  const totals = {};
  completedOrders.forEach((order) => {
    const key = order.customer_phone;
    if (!key) return;
    totals[key] ||= { name: order.customer_name, phone: key, spend: 0, count: 0 };
    totals[key].spend += Number(order.total_amount); totals[key].count++;
  });
  document.querySelector("#customer-list").innerHTML = `<h3>Top Customers</h3><p class="muted-note">Spend and order counts include delivered and paid orders only.</p>${Object.values(totals).sort((a,b) => b.spend-a.spend).slice(0,10).map((c) => `<p class="top-customer"><strong>${esc(c.name)}</strong><br><small>${esc(c.phone)} · ${formatINR(c.spend)} · ${c.count} completed orders</small></p>`).join("") || "<p>No completed orders yet</p>"}`;
}

async function renderVoucherList() {
  const target = document.querySelector("#voucher-list");
  if (!target) return;
  target.innerHTML = `<div class="skeleton"></div>`;
  const { data: vouchers, error } = await supabase.from("vouchers")
    .select("id,code,discount_amount,min_order_amount,max_uses,used_count,is_active,customer_phone,created_at")
    .eq("shop_id", shop.id)
    .order("created_at", { ascending: false });
  if (error) {
    target.innerHTML = `<p class="empty-state">Unable to load vouchers.</p>`;
    return toast(error.message, "error");
  }
  target.innerHTML = `<div class="voucher-list-heading"><div><h2>Active &amp; Past Vouchers</h2><p>Usage and availability across your shop.</p></div><span>${vouchers?.length || 0} total</span></div>
    ${vouchers?.length ? `<div class="voucher-list">${vouchers.map((voucher) => {
      const exhausted = Number(voucher.used_count) >= Number(voucher.max_uses);
      return `<article class="voucher-row" data-voucher-row="${esc(voucher.id)}">
        <div class="voucher-details"><strong>${esc(voucher.code)}</strong><span>${formatINR(voucher.discount_amount)} OFF · Min ${formatINR(voucher.min_order_amount)}</span><small>${voucher.customer_phone ? `For ${esc(voucher.customer_phone)}` : "Available to all customers"}</small></div>
        <div class="voucher-usage"><strong>${esc(voucher.used_count)} / ${esc(voucher.max_uses)} used</strong><small>${exhausted ? "Usage limit reached" : voucher.is_active ? "Available" : "Deactivated"}</small></div>
        <label class="voucher-toggle-label stock-toggle-label"><span>${voucher.is_active ? "Active" : "Deactivated"}</span><input type="checkbox" role="switch" data-voucher-toggle="${esc(voucher.id)}" ${voucher.is_active ? "checked" : ""} ${exhausted ? "disabled" : ""} aria-label="${voucher.is_active ? "Deactivate" : "Activate"} voucher ${esc(voucher.code)}"><span class="stock-toggle"></span></label>
        <div class="voucher-actions"><button class="btn btn-outline" type="button" data-voucher-share="${esc(voucher.id)}">Share on WhatsApp</button><button class="btn btn-outline voucher-delete" type="button" data-voucher-delete="${esc(voucher.id)}">Delete</button></div>
      </article>`;
    }).join("")}</div>` : `<p class="empty-state">No vouchers yet. Create one above to get started.</p>`}`;
  const shareMessages = new Map((vouchers || []).map((voucher) => {
    const shareMessage = `${shop.name}: Use voucher ${voucher.code} for ${formatINR(voucher.discount_amount)} off${Number(voucher.min_order_amount) ? ` on orders above ${formatINR(voucher.min_order_amount)}` : ""}. ${location.origin}/?shop=${encodeURIComponent(shop.slug)}`;
    return [voucher.id, shareMessage];
  }));
  target.querySelectorAll("[data-voucher-toggle]").forEach((input) => input.addEventListener("change", async () => {
    const { error: updateError } = await supabase.from("vouchers")
      .update({ is_active: input.checked })
      .eq("id", input.dataset.voucherToggle)
      .eq("shop_id", shop.id);
    if (updateError) {
      input.checked = !input.checked;
      return toast(updateError.message, "error");
    }
    toast(input.checked ? "Voucher activated" : "Voucher deactivated");
    await renderVoucherList();
  }));
  target.querySelectorAll("[data-voucher-share]").forEach((button) => button.addEventListener("click", () => {
    const message = shareMessages.get(button.dataset.voucherShare);
    if (message) window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, "_blank", "noopener");
  }));
  target.querySelectorAll("[data-voucher-delete]").forEach((button) => button.addEventListener("click", async () => {
    const voucher = (vouchers || []).find((item) => item.id === button.dataset.voucherDelete);
    if (!voucher || !confirm(`Delete voucher ${voucher.code}?`)) return;
    const { error: deleteError } = await supabase.from("vouchers").delete()
      .eq("id", voucher.id)
      .eq("shop_id", shop.id);
    if (deleteError) return toast(deleteError.message, "error");
    toast(`Voucher ${voucher.code} deleted`);
    await renderVoucherList();
  }));
}

function renderProfile() {
  head("Counter QR & Profile");
  const storeUrl = `${window.location.origin}/?shop=${encodeURIComponent(shop.slug)}`;
  app.insertAdjacentHTML("beforeend", `
    <div class="panel-card counter-poster" id="counter-poster">${shopLogoMarkup("poster-shop-logo")}<h2>${esc(shop.name)}</h2><p>Scan to order</p><div id="counter-qr" style="display:grid;place-items:center"></div></div>
    <section class="panel-card shop-link-card">
      <div class="shop-link-heading"><div><strong>Your Live Shop Link</strong><p>Share your storefront with customers.</p></div><svg class="svg-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 007.1 0l3-3a5 5 0 00-7.1-7.1l-1.7 1.7M14 11a5 5 0 00-7.1 0l-3 3A5 5 0 0011 21l1.7-1.7"/></svg></div>
      <div class="shop-link-copy-row"><input id="shop-live-link" type="url" value="${esc(storeUrl)}" readonly aria-label="Your live shop URL"><button class="btn btn-primary" id="copy-shop-link" type="button"><svg class="svg-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 00-2-2H5a2 2 0 00-2 2v9a2 2 0 002 2h3"/></svg>Copy Link</button></div>
      <div class="shop-link-actions"><button class="btn btn-outline" id="open-shop-link" type="button"><svg class="svg-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 13v5a2 2 0 01-2 2H6a2 2 0 01-2-2V8a2 2 0 012-2h5"/></svg>Open Shop</button><button class="btn btn-outline" id="share-shop-link" type="button"><svg class="svg-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 01-9 8.4 9.1 9.1 0 01-4-.9L3 21l1.5-4.2a8.4 8.4 0 117.5-13.7 8.4 8.4 0 019 8.4z"/><path d="M8.5 9.2c.4 2.5 2 4.1 4.5 4.8"/></svg>Share on WhatsApp</button></div>
    </section>
    <button class="btn btn-primary" id="print-qr">Print A5 Counter QR Poster</button>
    <button class="btn btn-outline" id="download-counter-poster" type="button">Download Counter QR Poster</button>
    <button class="btn btn-outline" id="share-status">Share on WhatsApp Status</button>
    <button class="btn btn-outline dashboard-logout profile-logout" id="profile-logout" type="button"><svg class="svg-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 17l5-5-5-5M15 12H3"/><path d="M12 3h6a2 2 0 012 2v14a2 2 0 01-2 2h-6"/></svg>Logout</button>
    <form id="shop-profile" class="form-grid" style="margin-top:12px">
      <div class="logo-control"><strong>Shop Logo</strong><div class="logo-control-row">${shopLogoMarkup("profile-shop-logo")}<div><label class="btn btn-outline logo-upload-label" for="shop-logo-file">Upload / Change Logo</label><input id="shop-logo-file" type="file" accept="image/*" hidden><button class="btn btn-outline" type="button" id="remove-shop-logo" ${shop.logo_url ? "" : "disabled"}>Remove Logo</button></div></div><small>Square image recommended; compressed before upload.</small></div>
      <label>Shop Name<input name="name" value="${esc(shop.name)}" required></label>
      <label>Shop Type<input name="shop_type" value="${esc(shop.shop_type || "")}"></label>
      <label>WhatsApp Number<input name="whatsapp" value="${esc(shop.whatsapp_number || "")}" pattern="[0-9]{10,12}"></label>
      <label>UPI ID<input name="upi" value="${esc(shop.upi_id || "")}" placeholder="shop@okaxis"></label>
      <label class="profile-payment-toggle"><span>Enable Online UPI Payments</span><input name="online_payment_enabled" type="checkbox" value="true" ${shop.online_payment_enabled === true ? "checked" : ""}></label>
      <label>Require UPI Prepayment for orders above ₹<input name="prepay_min_amount" type="number" min="0" step="0.01" value="${esc(shop.prepay_min_amount ?? 0)}"><small>Set to 0 to never make UPI prepayment mandatory.</small></label>
      <div class="delivery-fee-setting">
        <strong>Delivery Fee</strong>
        <label for="shop-delivery-fee">Delivery Fee (₹)<input id="shop-delivery-fee" name="delivery_fee" type="number" min="0" step="1" value="${esc(shop.delivery_fee ?? 0)}" required></label>
        <small>Set 0 for Free Delivery</small>
      </div>
      <div class="shop-maps-setting">
        <label for="shop-maps-url">Shop Google Maps Link<input id="shop-maps-url" name="shop_maps_url" type="url" value="${esc(shop.shop_maps_url || "")}" placeholder="https://maps.google.com/?q=..."></label>
        <button class="btn btn-outline" id="use-shop-location" type="button">📍 Use Current Shop Location</button>
        <small>Self-Pickup customers can use this link for directions.</small>
        <p id="shop-location-message" class="location-message" role="status" aria-live="polite"></p>
      </div>
      <label>Address<textarea name="address">${esc(shop.address || "")}</textarea></label>
      <label>Open / Closed<select name="is_open"><option value="true" ${shop.is_open ? "selected" : ""}>Open</option><option value="false" ${!shop.is_open ? "selected" : ""}>Closed</option></select></label>
      ${themeChooserMarkup(shop.theme_key)}
      <label class="theme-banner-field">Festive Banner<input name="festive_banner" value="${esc(shop.festive_banner || "")}" maxlength="120" placeholder="e.g. Diwali special — free delivery today"></label>
      <button class="btn btn-primary" type="submit">Save Profile</button>
    </form>
    <section class="panel-card profile-password-panel">
      <h3>Change My Password</h3>
      <p>Choose a private password for your account. This change takes effect immediately.</p>
      <form id="shop-password-form" class="form-grid">
        <label>New Password<input type="password" name="password" required minlength="6" autocomplete="new-password"></label>
        <label>Confirm Password<input type="password" name="confirm_password" required minlength="6" autocomplete="new-password"></label>
        <button class="btn btn-primary" type="submit">Update Password</button>
      </form>
    </section>
    <section class="panel-card blocked-numbers-panel" id="blocked-list">
      <h3>Blocked Numbers</h3>
      <p>Customers on this list cannot place orders until unblocked.</p>
      <div id="blocked-list-items"><p>Loading blocked numbers…</p></div>
    </section>`);
  new QRCode(document.querySelector("#counter-qr"), { text: storeUrl, width: 220, height: 220 });
  bindThemeChooser(document.querySelector("#shop-profile"));
  bindLogoFallbacks(app);
  document.querySelector("#print-qr").addEventListener("click", () => window.print());
  document.querySelector("#download-counter-poster").addEventListener("click", (event) => downloadCounterPoster(storeUrl, event.currentTarget));
  document.querySelector("#share-status").addEventListener("click", () => window.open(`https://wa.me/?text=${encodeURIComponent(storeUrl)}`, "_blank"));
  document.querySelector("#profile-logout").addEventListener("click", logout);
  document.querySelector("#copy-shop-link").addEventListener("click", () => copyShopLink(storeUrl));
  document.querySelector("#open-shop-link").addEventListener("click", () => window.open(storeUrl, "_blank", "noopener,noreferrer"));
  document.querySelector("#share-shop-link").addEventListener("click", () => {
    const message = `Visit ${shop.name} and order directly from our shop: ${storeUrl}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, "_blank", "noopener");
  });
  document.querySelector("#shop-logo-file").addEventListener("change", uploadShopLogo);
  document.querySelector("#remove-shop-logo").addEventListener("click", removeShopLogo);
  document.querySelector("#use-shop-location").addEventListener("click", setShopMapsFromCurrentLocation);
  document.querySelector("#shop-password-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const values = new FormData(formElement);
    const password = String(values.get("password"));
    if (password !== String(values.get("confirm_password"))) {
      return toast("Passwords do not match.", "error");
    }
    const button = formElement.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw new Error(error.message);
      formElement.reset();
      const noticeSaved = dismissStarterPasswordNotice();
      toast(noticeSaved
        ? "Password updated successfully"
        : "Password updated. The reminder may reappear after reload because browser storage is unavailable.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Unable to update password.", "error");
    } finally {
      button.disabled = false;
    }
  });
  document.querySelector("#shop-profile").addEventListener("submit", async (event) => {
    event.preventEvent?.();
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const deliveryFee = Number(form.get("delivery_fee"));
    if (!Number.isInteger(deliveryFee) || deliveryFee < 0) {
      return toast("Delivery fee must be a whole number of ₹0 or more.", "error");
    }
    const prepayMinAmount = Number(form.get("prepay_min_amount"));
    const upiId = String(form.get("upi") || "").trim();
    const onlinePaymentEnabled = form.get("online_payment_enabled") === "true";
    if (!Number.isFinite(prepayMinAmount) || prepayMinAmount < 0) {
      return toast("UPI prepayment threshold must be ₹0 or more.", "error");
    }
    if (prepayMinAmount > 0 && (!onlinePaymentEnabled || !upiId)) {
      return toast("Enable online UPI payments and enter a UPI ID before setting a prepayment threshold.", "error");
    }
    const shopMapsUrl = String(form.get("shop_maps_url") || "").trim();
    if (shopMapsUrl && !isGoogleMapsUrl(shopMapsUrl)) {
      return toast("Enter a valid HTTPS Google Maps link.", "error");
    }
    const payload = {
      name: form.get("name"),
      shop_type: form.get("shop_type"),
      whatsapp_number: form.get("whatsapp"),
      upi_id: upiId || null,
      online_payment_enabled: onlinePaymentEnabled,
      prepay_min_amount: prepayMinAmount,
      delivery_fee: deliveryFee,
      address: form.get("address"),
      shop_maps_url: shopMapsUrl || null,
      is_open: form.get("is_open") === "true",
      theme_key: form.get("theme_key"),
      festive_banner: String(form.get("festive_banner") || "").trim() || null
    };
    const { error } = await supabase.from("shops").update(payload).eq("id", shop.id);
    if (error) toast(error.message, "error"); else { shop = { ...shop, ...payload }; toast("Shop profile updated"); renderProfile(); }
  });
  renderBlockedPhones();
}

async function downloadCounterPoster(storeUrl, button) {
  if (!window.QRCode) return toast("QR code generator is unavailable. Please reload and try again.", "error");
  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = "Preparing poster…";
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1800;
    canvas.height = 2550;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot create the poster image.");

    context.fillStyle = "#FFFFFF";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = "#E7EBF0";
    context.lineWidth = 8;
    context.strokeRect(36, 36, canvas.width - 72, canvas.height - 72);

    const centerX = canvas.width / 2;
    const logoSize = 240;
    const logoTop = 170;
    if (shop.logo_url) {
      const logo = await loadPosterImage(shop.logo_url);
      context.save();
      context.beginPath();
      context.arc(centerX, logoTop + logoSize / 2, logoSize / 2, 0, Math.PI * 2);
      context.clip();
      const scale = Math.max(logoSize / logo.naturalWidth, logoSize / logo.naturalHeight);
      const width = logo.naturalWidth * scale;
      const height = logo.naturalHeight * scale;
      context.drawImage(logo, centerX - width / 2, logoTop + (logoSize - height) / 2, width, height);
      context.restore();
    } else {
      context.fillStyle = "#FFF1F2";
      context.beginPath();
      context.arc(centerX, logoTop + logoSize / 2, logoSize / 2, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = "#E23744";
      context.font = "800 76px Arial, sans-serif";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(shopMonogram(shop.name), centerX, logoTop + logoSize / 2);
    }

    let titleSize = 100;
    context.textAlign = "center";
    context.textBaseline = "alphabetic";
    context.fillStyle = "#172033";
    do {
      context.font = `800 ${titleSize}px Arial, sans-serif`;
      if (context.measureText(shop.name).width <= 1560) break;
      titleSize -= 4;
    } while (titleSize > 48);
    context.fillText(shop.name, centerX, 560);
    context.fillStyle = "#64748B";
    context.font = "500 48px Arial, sans-serif";
    context.fillText("Scan to browse our menu and place your order", centerX, 660);

    const qrHost = document.createElement("div");
    new window.QRCode(qrHost, {
      text: storeUrl,
      width: 1080,
      height: 1080,
      correctLevel: window.QRCode.CorrectLevel.H
    });
    const qrCanvas = qrHost.querySelector("canvas");
    if (!qrCanvas) throw new Error("Unable to generate the shop QR code.");
    const qrSize = 1080;
    const qrX = (canvas.width - qrSize) / 2;
    const qrY = 790;
    context.fillStyle = "#FFFFFF";
    context.fillRect(qrX - 40, qrY - 40, qrSize + 80, qrSize + 80);
    context.strokeStyle = "#E7EBF0";
    context.lineWidth = 4;
    context.strokeRect(qrX - 40, qrY - 40, qrSize + 80, qrSize + 80);
    context.drawImage(qrCanvas, qrX, qrY, qrSize, qrSize);

    context.fillStyle = "#172033";
    const footer = "Scan to View Menu & Order on WhatsApp • 0% Commission";
    let footerSize = 58;
    context.font = `700 ${footerSize}px Arial, sans-serif`;
    while (context.measureText(footer).width > canvas.width - 160 && footerSize > 42) {
      footerSize -= 2;
      context.font = `700 ${footerSize}px Arial, sans-serif`;
    }
    context.fillText(footer, centerX, 2110);
    context.fillStyle = "#94A3B8";
    context.font = "500 38px Arial, sans-serif";
    context.fillText("Powered by Dukanava", centerX, 2200);

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error("Unable to export the poster image."));
      }, "image/png");
    });
    const downloadUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = downloadUrl;
    link.download = `${String(shop.slug || "shop").replace(/[^a-z0-9-]/gi, "-")}-qr-poster.png`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
  } catch (error) {
    toast(error instanceof Error ? error.message : "Unable to download the counter QR poster.", "error");
  } finally {
    button.disabled = false;
    button.textContent = originalText;
  }
}

function loadPosterImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Unable to load the shop logo for the poster."));
    image.src = src;
  });
}

async function setShopMapsFromCurrentLocation() {
  const button = document.querySelector("#use-shop-location");
  const input = document.querySelector("#shop-maps-url");
  const message = document.querySelector("#shop-location-message");
  if (!navigator.geolocation) {
    message.textContent = "Location is not available in this browser. Paste a Google Maps link instead.";
    return;
  }
  button.disabled = true;
  button.textContent = "Finding location…";
  message.textContent = "Allow location access when prompted.";
  try {
    const position = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: false,
        maximumAge: 60000,
        timeout: 10000
      });
    });
    const { latitude, longitude } = position.coords;
    input.value = `https://maps.google.com/?q=${latitude.toFixed(6)},${longitude.toFixed(6)}`;
    message.textContent = "Shop location added. Save Profile to publish the directions link.";
  } catch (error) {
    const messages = {
      1: "Location permission was denied. Paste a Google Maps link or allow location access and try again.",
      2: "Your location is unavailable right now. Paste a Google Maps link or try again.",
      3: "Finding your location timed out. Paste a Google Maps link or try again."
    };
    message.textContent = messages[error?.code] || "Unable to find your location. Paste a Google Maps link or try again.";
  } finally {
    button.disabled = false;
    button.textContent = "📍 Use Current Shop Location";
  }
}

function initializeStarterPasswordNotice() {
  const notice = document.querySelector("#starter-password-notice");
  if (!notice) return;
  try {
    notice.hidden = localStorage.getItem(starterPasswordNoticeKey) === "1";
  } catch {
    notice.hidden = false;
  }
  notice.querySelector("#dismiss-starter-password-notice").addEventListener("click", () => {
    if (!dismissStarterPasswordNotice()) {
      toast("Reminder dismissed for this session only; browser storage is unavailable.", "error");
    }
  });
}

function dismissStarterPasswordNotice() {
  const notice = document.querySelector("#starter-password-notice");
  if (!notice) return true;
  notice.hidden = true;
  try {
    localStorage.setItem(starterPasswordNoticeKey, "1");
    return true;
  } catch {
    return false;
  }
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

async function copyShopLink(url) {
  let copied = false;
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
    } catch {
      copied = false;
    }
  }
  if (!copied) {
    const input = document.querySelector("#shop-live-link");
    input.focus();
    input.select();
    copied = document.execCommand("copy");
    input.setSelectionRange(0, 0);
  }
  if (!copied) return toast("Could not copy the link. Please select and copy it manually.", "error");
  toast("Shop link copied! Paste it in your WhatsApp Bio or Status.");
}

function shopLogoMarkup(className) {
  return shop.logo_url
    ? `<img class="${className}" src="${esc(shop.logo_url)}" alt="${esc(shop.name)} logo">`
    : `<span class="${className} logo-monogram" aria-label="${esc(shop.name)}">${esc(shopMonogram(shop.name))}</span>`;
}

function bindLogoFallbacks(root) {
  root.querySelectorAll("img.admin-shop-logo,img.shop-logo,img.poster-shop-logo,img.profile-shop-logo,img.receipt-shop-logo").forEach((image) => {
    image.addEventListener("error", () => {
      const fallback = document.createElement("span");
      fallback.className = `${image.className} logo-monogram`;
      fallback.textContent = shopMonogram(shop.name);
      image.replaceWith(fallback);
    }, { once: true });
  });
}

async function uploadShopLogo(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  const previewUrls = [];
  app.querySelectorAll(".profile-shop-logo,.poster-shop-logo").forEach((currentPreview) => {
    const previewUrl = URL.createObjectURL(file);
    previewUrls.push(previewUrl);
    const previewClass = currentPreview.className.split(/\s+/).filter((className) => className !== "logo-monogram").join(" ");
    const image = document.createElement("img");
    image.className = previewClass;
    image.alt = `${shop.name} logo`;
    image.src = previewUrl;
    image.onload = () => URL.revokeObjectURL(previewUrl);
    image.onerror = () => {
      URL.revokeObjectURL(previewUrl);
      image.replaceWith(Object.assign(document.createElement("span"), {
        className: `${previewClass} logo-monogram`,
        textContent: shopMonogram(shop.name)
      }));
    };
    currentPreview.replaceWith(image);
  });
  try {
    shop.logo_url = await uploadShopLogoFile(file, shop.id, supabase);
    toast("Shop logo updated");
    renderProfile();
  } catch (error) {
    previewUrls.forEach((previewUrl) => URL.revokeObjectURL(previewUrl));
    renderProfile();
    toast(error instanceof Error ? error.message : "Logo upload failed", "error");
  }
}

async function removeShopLogo() {
  const { error: updateError } = await supabase.from("shops").update({ logo_url: null }).eq("id", shop.id);
  if (updateError) return toast(updateError.message, "error");
  const logoPath = shop.logo_url?.split("/product-images/")[1]?.split("?")[0];
  const paths = [logoPath && decodeURIComponent(logoPath), `${shop.id}/logo.jpg`].filter(Boolean);
  const { error: removeError } = await supabase.storage.from("product-images").remove([...new Set(paths)]);
  shop.logo_url = null;
  if (removeError) toast(`Logo link removed, but stored image cleanup failed: ${removeError.message}`, "error");
  else toast("Shop logo removed");
  renderProfile();
}

function openSheet(content) {
  const backdrop = document.createElement("div");
  backdrop.className = "bottom-sheet-backdrop";
  backdrop.innerHTML = `<section class="bottom-sheet"><div class="sheet-grip"></div>${content}</section>`;
  document.body.appendChild(backdrop);
  backdrop.querySelectorAll(".sheet-close").forEach((button) => button.addEventListener("click", () => backdrop.remove()));
  backdrop.addEventListener("click", (event) => { if (event.target === backdrop) backdrop.remove(); });
}
function closeSheet() { document.querySelector(".bottom-sheet-backdrop")?.remove(); }

init();
