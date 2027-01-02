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

async function getJson(url, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: { Accept: "application/json" },
    redirect: "manual",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/**
 * Everything the public shop shows, without a key: GET /api/products and /api/categories.
 * Signed out, the API gives the normal customer price (never a VIP or reseller price).
 * Categories only set the order and the picture; a failure there is not fatal.
 */
async function fetchShopCatalog(seluna, { fetchImpl = globalThis.fetch } = {}) {
  if (!seluna?.shopUrl) throw new Error("ยังไม่ได้ตั้ง SELUNA_SHOP_URL");
  const [products, categories] = await Promise.all([
    getJson(`${seluna.shopUrl}/api/products`, fetchImpl).catch((error) => {
      throw new Error(`ดึงสินค้าจากหน้าร้านไม่สำเร็จ: ${error.message}`);
    }),
    getJson(`${seluna.shopUrl}/api/categories`, fetchImpl).catch(() => null)
  ]);
  if (!Array.isArray(products)) throw new Error("ดึงสินค้าจากหน้าร้านไม่สำเร็จ: รูปแบบข้อมูลไม่ถูกต้อง");
  return { products, categories: Array.isArray(categories) ? categories : [] };
}

module.exports = {
  fetchResellerProducts,
  fetchShopCatalog
};
