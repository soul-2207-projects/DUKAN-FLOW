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
  const normalized = String(query || "").trim().toLower().toLowerCase();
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

export async function compressImage(file, maxBytes = 150 * 1024) {
  const bitmap = await createImageBitmap(file);
  const maxSide = 1600;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

  let quality = 0.86;
  let blob;
  do {
    blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    quality -= 0.08;
  } while (blob && blob.size > maxBytes && quality > 0.42);
  return blob || file;
}

export async function uploadProductImage(file, shopId, supabase) {
  if (!file) throw new Error("No image file selected.");
  if (!shopId) throw new Error("Missing shop ID for image upload.");
  if (!supabase) throw new Error("Missing Supabase client.");

  const bitmap = await createImageBitmap(file);
  let blob;
  try {
    if (!bitmap.width || !bitmap.height) {
      throw new Error("This photo has invalid dimensions.");
    }
    const maxSide = 600;
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Unable to prepare this photo for upload.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    const toJpeg = (quality) => new Promise((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error("Unable to compress this photo."));
      }, "image/jpeg", quality);
    });
    const maxBytes = 100 * 1024;
    let quality = 0.8;
    do {
      blob = await toJpeg(quality);
      quality -= 0.08;
    } while (blob.size > maxBytes && quality >= 0.4);

    if (blob.size > maxBytes) {
      throw new Error("This photo could not be compressed below 100 KB. Try a smaller image.");
    }
  } finally {
    if (typeof bitmap.close === "function") bitmap.close();
  }

  const random = globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2, 14);
  const path = `${shopId}/products/${Date.now()}_${random}.jpg`;
  const { error: uploadError } = await supabase.storage
    .from("product-images")
    .upload(path, blob, { contentType: "image/jpeg", upsert: false });
  if (uploadError) throw new Error(uploadError.message);

  return supabase.storage.from("product-images").getPublicUrl(path).data.publicUrl;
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

export function buildWhatsAppBill(phone, shopName, orderCode, items, total, summary = null) {
  const normalizedPhone = normalizeIndianWhatsAppPhone(phone);
  const message = [
    `*${shopName}*`,
    `Order: ${orderCode}`,
    "",
    ...items.map((item) => `${item.quantity} x ${item.name} - ${formatINR(item.price * item.quantity)}`)
  ].join("\n");
  const summaryLines = summary
    ? [
        "",
        `Subtotal: ${formatINR(summary.subtotal)}`,
        ...(Number(summary.discount) > 0
          ? [`Voucher${summary.voucherCode ? ` ${summary.voucherCode}` : ""}: -${formatINR(summary.discount)}`]
          : []),
        `*Final Total: ${formatINR(total)}*`
      ]
    : ["", `*Total: ${formatINR(total)}*`];
  const billMessage = `${message}${summaryLines.length ? `\n${summaryLines.join("\n")}` : ""}`;
  return `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(billMessage)}`;
}

export function buildUpiLink(upiId, name, amount, orderCode) {
  const params = new URLSearchParams({
    pa: upiId || "",
    pn: name || "DukanFlow Shop",
    am: Number(amount || 0).toFixed(2),
    tr: orderCode || "",
    tn: `DukanFlow order ${orderCode || ""}`,
    cu: "INR"
  });
  return `upi://pay?${params}`;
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
