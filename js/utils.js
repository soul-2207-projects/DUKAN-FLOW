export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  })[char]);
}

export function formatINR(amount) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency", currency: "INR", maximumFractionDigits: 2
  }).format(Number(amount || 0));
}

export const searchSynonyms = {
  wash: "washing powder surf detergent rin tide wheel",
  sabun: "soap",
  tel: "oil",
  atta: "flour",
  chawal: "rice",
  doodh: "milk"
};

export function expandSearchTerm(query) {
  const normalized = String(query || "").trim().toLowerCase();
  return normalized
    .split(/\s+/)
    .flatMap((word) => [word, ...(searchSynonyms[word] ? searchSynonyms[word].split(" ") : [])])
    .join(" ");
}

export function slugify(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
}

export function shopMonogram(name) {
  return String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("") || "SH";
}

const imageMimeTypes = {
  avif: "image/avif",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp"
};

function imageExtension(file) {
  const extension = file.name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  if (extension) return extension;
  return Object.keys(imageMimeTypes).find((key) => imageMimeTypes[key] === file.type) || "bin";
}

async function readImageFile(file) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error("Unable to read this image."));
    reader.readAsDataURL(file);
  });
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("This image format cannot be decoded by this browser."));
    image.src = dataUrl;
  });
}

export async function compressImage(file, maxBytes = 150 * 1024) {
  try {
    const image = await readImageFile(file);
    if (!image.naturalWidth || !image.naturalHeight) return file;
    const maxSide = 600;
    const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    let quality = 0.82;
    let blob;
    do {
      blob = await new Promise((resolve, reject) => {
        canvas.toBlob((result) => {
          if (result) resolve(result);
          else reject(new Error("Unable to compress this image."));
        }, "image/jpeg", quality);
      });
      if (blob.size <= maxBytes) break;
      quality -= 0.08;
    } while (quality >= 0.42);
    return blob.size <= maxBytes ? blob : file;
  } catch {
    return file;
  }
}

export async function uploadProductImage(file, shopId, supabase) {
  if (!file) throw new Error("No image file selected.");
  if (!shopId) throw new Error("Missing shop ID for image upload.");
  if (!supabase) throw new Error("Missing Supabase client.");

  const image = file.size <= 400 * 1024 ? file : await compressImage(file, 400 * 1024);
  const isOriginal = image === file;
  const random = globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2, 14);
  const extension = isOriginal ? imageExtension(file) : "jpg";
  const contentType = isOriginal
    ? file.type || imageMimeTypes[extension] || "application/octet-stream"
    : "image/jpeg";
  const path = `${shopId}/products/${Date.now()}_${random}.${extension}`;
  const { error: uploadError } = await supabase.storage
    .from("product-images")
    .upload(path, image, { contentType, upsert: false });
  if (uploadError) throw new Error(uploadError.message);

  return supabase.storage.from("product-images").getPublicUrl(path).data.publicUrl;
}

export async function uploadShopLogo(file, shopId, supabase) {
  if (!file) throw new Error("No logo file selected.");
  if (!shopId) throw new Error("Missing shop ID for logo upload.");
  if (!supabase) throw new Error("Missing Supabase client.");

  const image = file.size <= 400 * 1024 ? file : await compressImage(file, 400 * 1024);
  const isOriginal = image === file;
  const extension = isOriginal ? imageExtension(file) : "jpg";
  const contentType = isOriginal
    ? file.type || imageMimeTypes[extension] || "application/octet-stream"
    : "image/jpeg";
  const path = `logos/${shopId}_${Date.now()}.${extension}`;
  const { error: uploadError } = await supabase.storage.from("product-images").upload(path, image, {
    contentType,
    upsert: true
  });
  if (uploadError) throw new Error(uploadError.message);

  const logoUrl = `${supabase.storage.from("product-images").getPublicUrl(path).data.publicUrl}?v=${Date.now()}`;
  const { error: updateError } = await supabase.from("shops").update({ logo_url: logoUrl }).eq("id", shopId);
  if (updateError) throw new Error(updateError.message);
  return logoUrl;
}

export function customerFill() {
  try { return JSON.parse(localStorage.getItem("dukanflow_customer") || "{}"); }
  catch { return {}; }
}

export function saveCustomerFill(value) {
  localStorage.setItem("dukanflow_customer", JSON.stringify(value));
}

export function normalizeIndianWhatsAppPhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`;
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

export function isGoogleMapsUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" &&
      ["maps.google.com", "google.com", "www.google.com", "maps.app.goo.gl"].includes(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function buildDeliveryMapsUrl({ lat, lng, mapsUrl, address } = {}) {
  let coordinates = [lat, lng];
  const hasCoordinates = (values) => values.every((value) => value != null && String(value).trim() !== "") &&
    values.every((value) => Number.isFinite(Number(value)));
  const isValidCoordinates = (values) => hasCoordinates(values) &&
    Number(values[0]) >= -90 && Number(values[0]) <= 90 &&
    Number(values[1]) >= -180 && Number(values[1]) <= 180;

  if (!isValidCoordinates(coordinates) && isGoogleMapsUrl(mapsUrl)) {
    const query = new URL(String(mapsUrl)).searchParams.get("q") || "";
    const match = query.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (match) coordinates = [match[1], match[2]];
  }
  if (isValidCoordinates(coordinates)) {
    return `https://maps.google.com/?q=${Number(coordinates[0])},${Number(coordinates[1])}`;
  }

  const deliveryAddress = String(address || "").trim();
  return deliveryAddress
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(deliveryAddress)}`
    : "";
}

export function buildWhatsAppBill(phone, shopName, orderCode, items, total, summary = null) {
  const normalizedPhone = normalizeIndianWhatsAppPhone(phone);
  const subtotal = Number(summary?.subtotal ?? items.reduce((sum, item) => sum + Number(item.price) * Number(item.quantity), 0));
  const discount = Number(summary?.discount || 0);
  const deliveryFee = Number(summary?.deliveryFee || 0);
  const deliveryMapsUrl = summary?.orderType === "delivery"
    ? buildDeliveryMapsUrl({
      lat: summary.lat,
      lng: summary.lng,
      mapsUrl: summary.mapsUrl,
      address: summary.address
    })
    : "";
  const message = [
    `*${shopName}*`,
    `Order ID / Code: ${orderCode}`,
    `Order Time: ${summary?.orderTime || "—"}`,
    ...(summary?.orderType
      ? [
        `Order Type: ${summary.orderType === "pickup" ? "Self-Pickup" : "Delivery"}`,
        ...(summary.orderType === "delivery"
          ? [
            `Delivery Address: ${summary.address || "Not provided"}`,
            ...(deliveryMapsUrl ? [`Google Maps Pin: ${deliveryMapsUrl}`] : [])
          ]
          : [])
      ]
      : []),
    ...(summary?.instructions ? [`Cooking / Order Instructions: ${summary.instructions}`] : []),
    ...(summary?.paymentMode
      ? [
        `Payment Mode: ${summary.paymentMode}`,
        ...(summary.paymentMode.startsWith("UPI") ? ["Please attach your UPI payment screenshot when sending this order."] : [])
      ]
      : []),
    "",
    ...items.map((item) => `${item.name}${item.variant ? ` (${item.variant})` : ""} × ${item.quantity} - ${formatINR(item.price * item.quantity)}`)
  ].join("\n");
  const summaryLines = [
    "",
    `Subtotal: ${formatINR(subtotal)}`,
    ...(discount > 0
      ? [`Discount: -${formatINR(discount)}${summary?.voucherCode ? ` (${summary.voucherCode})` : ""}`]
      : []),
    `Delivery Fee: ${deliveryFee > 0 ? formatINR(deliveryFee) : "FREE"}`,
    `*Grand Total: ${formatINR(total)}*`,
    ...(summary?.manageOrderUrl ? [`🔗 Manage Order: ${summary.manageOrderUrl}`] : [])
  ];
  const billMessage = `${message}${summaryLines.length ? `\n${summaryLines.join("\n")}` : ""}`;
  return `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(billMessage)}`;
}

export function buildUpiLink(upiId, name, amount, orderCode) {
  const params = new URLSearchParams({
    pa: upiId || "",
    pn: name || "Dukanava Shop",
    am: Number(amount || 0).toFixed(2),
    cu: "INR",
    tn: `Order ${orderCode || ""}`
  });
  return `upi://pay?${params.toString().replace(/\+/g, "%20")}`;
}

export function toast(message, type = "success") {
  let root = document.querySelector(".toast-root");
  if (!root) {
    root = document.createElement("div");
    root.className = "toast-root";
    document.body.appendChild(root);
  }
  const node = document.createElement("div");
  node.className = `toast ${type}`;
  node.textContent = message;
  root.appendChild(node);
  setTimeout(() => node.remove(), 3000);
}
