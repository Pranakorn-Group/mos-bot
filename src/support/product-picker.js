// "เลือกสินค้า" in order tickets: an ephemeral picker over the Seluna Reseller API products.
// Read-only: the bot only lists products and posts the customer's choice for the admin.
// It never buys anything and never calls a purchase endpoint.
//
// Steps: category -> product -> package (variant). The category step is skipped when all
// products fit in one select, the package step when a product has one package or none.

const { ActionRowBuilder, StringSelectMenuBuilder } = require("discord.js");
const { fetchResellerProducts } = require("../services/seluna");
const { TEXT, render } = require("../messages");

const PREFIX = "p5t:";
const MAX_OPTIONS = 25; // Discord select limit
const MAX_VALUE = 100; // Discord limit for custom_id and option value
const CACHE_MS = 10 * 60 * 1000;

const PICK_ID = {
  button: `${PREFIX}pick`,
  category: `${PREFIX}pick-category`,
  product: `${PREFIX}pick-product`,
  variant: (productId) => `${PREFIX}pick-variant:${productId}`
};

/** The picker needs the reseller API key; without it the button is not shown. */
const pickerAvailable = (config) => Boolean(config?.seluna?.resellerClientId && config?.seluna?.resellerClientSecret);

/** Products cached for `ttlMs`; parallel calls share one request, a failure is not cached. */
function createProductCatalog({ load, ttlMs = CACHE_MS, now = Date.now }) {
  let cached = null;
  let pending = null;
  return {
    async get() {
      if (cached && now() - cached.at < ttlMs) return cached.products;
      pending ??= Promise.resolve()
        .then(load)
        .then((products) => {
          cached = { at: now(), products: Array.isArray(products) ? products : [] };
          return cached.products;
        })
        .finally(() => {
          pending = null;
        });
      return pending;
    }
  };
}

const catalogs = new WeakMap();
/** One shared catalog per Seluna config (so the rate card and tests never share a cache). */
function catalogFor(config) {
  const seluna = config.seluna;
  if (!catalogs.has(seluna)) catalogs.set(seluna, createProductCatalog({ load: () => fetchResellerProducts(seluna) }));
  return catalogs.get(seluna);
}

/** Plain text for labels and the choice message: no markdown, no mentions, no tags. */
function cleanText(value, max = 100) {
  const text = String(value ?? "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/[*_`~|<>@]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const toNumber = (value) => (value == null || value === "" ? null : Number.isFinite(Number(value)) ? Number(value) : null);

/**
 * The price a normal customer pays. The API's `price` is this API key's tier price
 * (often the reseller price), so it is never shown. Packages only carry the tier price today;
 * if the storefront adds `regularPrice` to each package, it is shown without other changes.
 */
function customerPrice(product, option = null) {
  return option ? toNumber(option.regularPrice) : toNumber(product.regularPrice);
}

function formatPrice(value) {
  return value.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 });
}

const packagesOf = (product) => (product.variants?.options || []).filter((o) => o && o.name && o.id != null && String(o.id).length <= MAX_VALUE);

const soldOut = (product) => product.inStock === false;

/** Products the picker can show: a name and an id that fits in a select value, once each. */
function usable(products) {
  const seen = new Set();
  return (products || []).filter((p) => {
    if (!p || p.id == null || String(p.id).length > MAX_VALUE || !cleanText(p.name) || seen.has(String(p.id))) return false;
    seen.add(String(p.id));
    return true;
  });
}

/** A select option; Discord wants a non-empty label and no empty description. */
const option = (label, value, description) => ({ label: label || "-", value, ...(description ? { description } : {}) });

const categoryKey = (product) => String(product.category?.id ?? "none").slice(0, MAX_VALUE);

/** Categories by name, each with its products (in stock first, then by name). */
function groupByCategory(products) {
  const groups = new Map();
  for (const product of usable(products)) {
    const key = categoryKey(product);
    if (!groups.has(key)) groups.set(key, { id: key, name: cleanText(product.category?.name) || "อื่นๆ", products: [] });
    groups.get(key).products.push(product);
  }
  const byName = (a, b) => cleanText(a.name).localeCompare(cleanText(b.name), "th");
  for (const group of groups.values()) group.products.sort((a, b) => soldOut(a) - soldOut(b) || byName(a, b));
  return [...groups.values()].sort(byName);
}

function priceLabel(price, isSoldOut) {
  const parts = [];
  if (price != null) parts.push(render(TEXT.pickOptionPrice, { price: formatPrice(price) }));
  if (isSoldOut) parts.push(TEXT.pickOptionSoldOut);
  return parts.join(" · ");
}

function selectRow(customId, placeholder, options) {
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId(customId).setPlaceholder(placeholder).addOptions(options.slice(0, MAX_OPTIONS))
  );
}

function withMore(text, total, links) {
  return total > MAX_OPTIONS ? `${text}\n-# ${render(TEXT.pickMore, { shop_url: links?.shopUrl })}` : text;
}

/**
 * First or second step. With no `categoryId`: one product select when everything fits,
 * else a category select. With `categoryId`: that category's products.
 * Returns null when there is nothing to show (unknown category or no products).
 */
function buildPicker(products, { categoryId = null, links } = {}) {
  const groups = groupByCategory(products);
  const all = groups.flatMap((g) => g.products);
  if (!all.length) return null;

  if (categoryId == null && all.length > MAX_OPTIONS && groups.length > 1) {
    const options = groups.map((g) => option(g.name, g.id, render(TEXT.pickOptionCount, { count: g.products.length })));
    return {
      content: withMore(TEXT.pickCategory, groups.length, links),
      components: [selectRow(PICK_ID.category, TEXT.pickCategoryPlaceholder, options)]
    };
  }

  const list = categoryId == null ? all : groups.find((g) => g.id === String(categoryId))?.products;
  if (!list?.length) return null;
  const options = list.map((p) => {
    const packages = packagesOf(p);
    const price = packages.length > 1 ? null : customerPrice(p, packages[0] || null);
    return option(cleanText(p.name), String(p.id), priceLabel(price, soldOut(p)));
  });
  return {
    content: withMore(TEXT.pickProduct, list.length, links),
    components: [selectRow(PICK_ID.product, TEXT.pickProductPlaceholder, options)]
  };
}

/** Third step for a product with more than one package, else null. */
function buildPackagePicker(product, { links } = {}) {
  const packages = packagesOf(product);
  if (packages.length < 2) return null;
  const options = packages.map((o) => option(cleanText(o.name), String(o.id), priceLabel(customerPrice(product, o), o.stock === 0)));
  return {
    content: withMore(render(TEXT.pickPackage, { name: cleanText(product.name) }), packages.length, links),
    components: [selectRow(PICK_ID.variant(product.id), TEXT.pickPackagePlaceholder, options)]
  };
}

const findProduct = (products, id) => usable(products).find((p) => String(p.id) === String(id)) || null;
const findPackage = (product, id) => packagesOf(product).find((o) => String(o.id) === String(id)) || null;

/**
 * What the bot posts in the ticket for the admin. Mentions nobody: the name comes from the
 * shop's API and is cleaned, and allowedMentions is empty anyway.
 */
function choiceMessage(product, option = null) {
  const onlyPackage = option || (packagesOf(product).length === 1 ? packagesOf(product)[0] : null);
  const name = onlyPackage ? `${cleanText(product.name)} (${cleanText(onlyPackage.name)})` : cleanText(product.name);
  const price = customerPrice(product, onlyPackage);
  return {
    content: price == null ? render(TEXT.productChosenNoPrice, { name }) : render(TEXT.productChosen, { name, price: formatPrice(price) }),
    allowedMentions: { parse: [] }
  };
}

module.exports = {
  CACHE_MS,
  MAX_OPTIONS,
  PICK_ID,
  buildPackagePicker,
  buildPicker,
  catalogFor,
  choiceMessage,
  cleanText,
  createProductCatalog,
  customerPrice,
  findPackage,
  findProduct,
  groupByCategory,
  pickerAvailable
};
