// Read-only client for the Seluna storefront Reseller API.
// Docs live in the storefront repo: app/api/reseller/products/route.ts
// Auth: HTTP Basic with a reseller API key (clientId "rc_..." + clientSecret),
// created on the shop's own site at /account/api-keys.

const PAGE_LIMIT = 100;
const MAX_PAGES = 20;
const REQUEST_TIMEOUT_MS = 15_000;

function assertResellerCredentials(seluna) {
  if (!seluna?.resellerClientId || !seluna?.resellerClientSecret) {
    throw new Error(
      "ยังไม่ได้ตั้งค่า SELUNA_RESELLER_CLIENT_ID / SELUNA_RESELLER_CLIENT_SECRET " +
        `(สร้างคีย์ได้ที่ ${seluna?.shopUrl || "หน้าร้าน"}/account/api-keys)`
    );
  }
}

async function fetchResellerProducts(seluna, { fetchImpl = globalThis.fetch } = {}) {
  assertResellerCredentials(seluna);

  const auth = Buffer.from(`${seluna.resellerClientId}:${seluna.resellerClientSecret}`).toString("base64");
  const products = [];

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const url = `${seluna.shopUrl}/api/reseller/products?page=${page}&limit=${PAGE_LIMIT}`;
    const response = await fetchImpl(url, {
      headers: { Authorization: `Basic ${auth}`, Accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });

    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }

    if (!response.ok || !body?.success) {
      const reason = body?.messageTh || body?.message || `HTTP ${response.status}`;
      throw new Error(`ดึงสินค้าจากหลังร้านไม่สำเร็จ: ${reason}`);
    }

    products.push(...(body.products || []));

    const totalPages = Number(body.pagination?.totalPages) || 1;
    if (page >= totalPages) {
      break;
    }
  }

  return products;
}

module.exports = {
  fetchResellerProducts
};
