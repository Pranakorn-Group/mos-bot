// Product menu: every product on the public P5 SHOP store (Seluna), step by step:
// category -> product -> package. Every message is an embed.
//
// Read-only: it lists products and posts the customer's choice for the admin.
// It never buys anything and never calls a purchase endpoint.
//
// Two modes share the same views:
// - "buy":  from the panel ("ซื้อของ"); the choice opens an order room and is posted there.
// - "pick": the "เลือกสินค้า" button inside an order room; the choice is posted in that room.

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, StringSelectMenuBuilder } = require("discord.js");
const { fetchShopCatalog } = require("../services/seluna");
const { BUTTON, COLOR, EMOJI, TEXT, render } = require("../messages");

const PREFIX = "p5t:";
const MAX_OPTIONS = 25; // Discord select limit
const PAGE_SIZE = 23; // leaves room for "previous page" and "next page" in one select
const MAX_ID = 60; // ids go into custom_id (100 chars max) after a prefix
const CACHE_MS = 5 * 60 * 1000;
const MODES = ["buy", "pick"];

const PICK_ID = {
  button: `${PREFIX}pick`,
  category: (mode) => `${PREFIX}${mode}-category`,
  product: (mode, categoryId) => `${PREFIX}${mode}-product:${categoryId}`,
  variant: (mode, productId) => `${PREFIX}${mode}-variant:${productId}`,
  back: (mode, categoryId = "") => `${PREFIX}${mode}-back${categoryId ? `:${categoryId}` : ""}`,
  openOrder: `${PREFIX}buy-open`
};

/** The menu reads the public store, so it only needs the store URL. */
const pickerAvailable = (config) => Boolean(config?.seluna?.shopUrl);

/** Data cached for `ttlMs`; parallel calls share one request, a failure is not cached. */
function createProductCatalog({ load, ttlMs = CACHE_MS, now = Date.now }) {
  let cached = null;
  let pending = null;
  return {
    async get() {
      if (cached && now() - cached.at < ttlMs) return cached.value;
      pending ??= Promise.resolve()
        .then(load)
        .then((value) => {
          cached = { at: now(), value: value ?? [] };
          return cached.value;
        })
        .finally(() => {
          pending = null;
        });
      return pending;
    }
  };
}

const catalogs = new WeakMap();
/** One shared catalog per Seluna config (tests never share a cache). */
function catalogFor(config) {
  const seluna = config.seluna;
  if (!catalogs.has(seluna)) catalogs.set(seluna, createProductCatalog({ load: () => fetchShopCatalog(seluna) }));
  return catalogs.get(seluna);
}

/** Plain text for labels: no markdown, no mentions, no tags. */
function cleanText(value, max = 100) {
  const text = String(value ?? "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/[*_`~|<>@]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const ENTITIES = { "&nbsp;": " ", "&amp;": "&", "&lt;": "", "&gt;": "", "&quot;": '"', "&#39;": "'" };

/** The shop's HTML description as a few plain lines for an embed. */
function plainDescription(html, max = 350) {
  const text = String(html ?? "")
    .replace(/<\s*(br|\/p|\/h\d|\/li|\/div)\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&[#\w]+;/g, (e) => ENTITIES[e] ?? " ")
    .replace(/[*_`~|<>@#]/g, "")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const toNumber = (value) => (value == null || value === "" ? null : Number.isFinite(Number(value)) ? Number(value) : null);
const httpUrl = (value) => (/^https?:\/\/\S+$/i.test(String(value ?? "")) ? String(value) : null);
const okId = (id) => id != null && String(id).length > 0 && String(id).length <= MAX_ID && !String(id).includes(":");

function formatPrice(value) {
  return value.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 });
}

/**
 * Packages of a product. Signed out, the store's package `price` is the normal customer price.
 * A package is sold out when the product is, or when its own stock count is 0.
 */
function packagesOf(product) {
  const productSoldOut = product.inStock === false;
  const seen = new Set();
  return (product.variants?.options || [])
    .filter((o) => o && cleanText(o.name) && okId(o.id) && !seen.has(String(o.id)) && seen.add(String(o.id)))
    .map((o) => ({
      id: String(o.id),
      name: cleanText(o.name),
      price: toNumber(o.price),
      soldOut: productSoldOut || o.stock === 0 || (product.usesStock === true && Number(product.variantStockCounts?.[o.id]) === 0)
    }));
}

function toProduct(raw) {
  const packages = packagesOf(raw);
  const prices = packages.map((p) => p.price).filter((p) => p != null);
  return {
    id: String(raw.id),
    name: cleanText(raw.name),
    description: plainDescription(raw.description),
    image: httpUrl(raw.image) || httpUrl(raw.images?.[0]?.url),
    price: packages.length ? null : toNumber(raw.displayPrice ?? raw.price),
    fromPrice: prices.length ? Math.min(...prices) : toNumber(raw.displayPrice ?? raw.price),
    soldOut: raw.inStock === false,
    packages
  };
}

const categoryKey = (raw) => (okId(raw.category?.id) ? String(raw.category.id) : "none");

/**
 * The store as categories (in the store's own order) with their products (in stock first,
 * then by name). Takes the store data ({ products, categories }) or a plain product list.
 */
function shopCategories(data) {
  const source = Array.isArray(data) ? { products: data, categories: [] } : data || {};
  const meta = new Map((source.categories || []).filter((c) => okId(c?.id)).map((c, i) => [String(c.id), { ...c, order: i }]));
  const groups = new Map();
  const seen = new Set();
  for (const raw of source.products || []) {
    if (!raw || !okId(raw.id) || !cleanText(raw.name) || seen.has(String(raw.id))) continue;
    seen.add(String(raw.id));
    const key = categoryKey(raw);
    if (!groups.has(key)) {
      const info = meta.get(key) || raw.category || {};
      groups.set(key, {
        id: key,
        name: cleanText(info.name || raw.category?.name) || "อื่นๆ",
        description: cleanText(info.description, 100),
        image: httpUrl(info.image),
        order: meta.get(key)?.order ?? Infinity,
        products: []
      });
    }
    groups.get(key).products.push(toProduct(raw));
  }
  const byName = (a, b) => a.name.localeCompare(b.name, "th", { numeric: true });
  for (const group of groups.values()) group.products.sort((a, b) => a.soldOut - b.soldOut || byName(a, b));
  return [...groups.values()].sort((a, b) => a.order - b.order || byName(a, b));
}

function findProduct(groups, id) {
  for (const group of groups) {
    const product = group.products.find((p) => p.id === String(id));
    if (product) return { group, product };
  }
  return null;
}
const findPackage = (product, id) => product.packages.find((o) => o.id === String(id)) || null;

// ---------- views (all embeds) ----------

function baseEmbed({ title, description, step, thumbnail, url }) {
  const embed = new EmbedBuilder().setColor(COLOR).setTitle(String(title).slice(0, 256));
  if (description) embed.setDescription(description.slice(0, 4096));
  if (step) embed.setFooter({ text: render(TEXT.pickStep, { step }) });
  if (thumbnail) embed.setThumbnail(thumbnail);
  if (url) embed.setURL(url);
  return embed;
}

/** A one-line embed for answers and errors; clears any menu under it. */
function notice(text, { title } = {}) {
  const embed = new EmbedBuilder().setColor(COLOR).setDescription(String(text).slice(0, 4096));
  if (title) embed.setTitle(title);
  return { content: "", embeds: [embed], components: [], allowedMentions: { parse: [] } };
}

const priceText = (price, { from = false } = {}) =>
  price == null ? null : render(from ? TEXT.pickOptionFrom : TEXT.pickOptionPrice, { price: formatPrice(price) });

const describe = (parts) => parts.filter(Boolean).join(" · ");
/** " · 25 บาท · หมด" after a name in an embed list, or nothing. */
const suffix = (parts) => (describe(parts) ? ` · ${describe(parts)}` : "");

/** One page of `items`; with 25 or fewer everything fits on one page. */
function pageOf(items, page) {
  if (items.length <= MAX_OPTIONS) return { items, page: 1, pages: 1 };
  const pages = Math.ceil(items.length / PAGE_SIZE);
  const at = Math.min(Math.max(1, Number(page) || 1), pages);
  return { items: items.slice((at - 1) * PAGE_SIZE, at * PAGE_SIZE), page: at, pages };
}

const option = (label, value, description) => ({
  label: cleanText(label, 100) || "-",
  value,
  ...(description ? { description: cleanText(description, 100) } : {})
});

function selectRow(customId, placeholder, options, { page, pages }) {
  const all = [...options];
  if (page > 1) all.unshift(option(render(TEXT.pickPagePrev, { page: page - 1, pages }), `page:${page - 1}`));
  if (page < pages) all.push(option(render(TEXT.pickPageNext, { page: page + 1, pages }), `page:${page + 1}`));
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId(customId).setPlaceholder(placeholder).addOptions(all.slice(0, MAX_OPTIONS))
  );
}

const linkButton = (url, label = TEXT.pickOnWeb) =>
  new ButtonBuilder().setURL(url).setLabel(label).setEmoji(EMOJI.link).setStyle(ButtonStyle.Link);
const backButton = (customId) => new ButtonBuilder().setCustomId(customId).setLabel(TEXT.pickBack).setStyle(ButtonStyle.Secondary);
const productUrl = (links, product) => (links?.shopUrl ? `${links.shopUrl}/shop/${encodeURIComponent(product.id)}` : null);

/** Step 1: categories. In "buy" mode a button opens an order room without choosing. */
function categoryView(groups, { mode = "pick", page = 1, links } = {}) {
  if (!groups.length) return null;
  const view = pageOf(groups, page);
  const lines = view.items.map((g) => `${EMOJI.shop} **${g.name}** · ${render(TEXT.pickOptionCount, { count: g.products.length })}`);
  const embed = baseEmbed({
    title: TEXT.pickCategory,
    description: `${render(TEXT.pickCategoryBody)}\n\n${lines.join("\n")}`,
    step: 1
  });
  const buttons = [];
  if (mode === "buy") {
    buttons.push(
      new ButtonBuilder().setCustomId(PICK_ID.openOrder).setLabel(TEXT.pickOpenRoom).setEmoji(BUTTON.order.emoji).setStyle(ButtonStyle.Primary)
    );
  }
  if (links?.shopUrl) buttons.push(linkButton(links.shopUrl));
  const options = view.items.map((g) => option(g.name, g.id, g.description || render(TEXT.pickOptionCount, { count: g.products.length })));
  return {
    content: "",
    embeds: [embed],
    components: [selectRow(PICK_ID.category(mode), TEXT.pickCategoryPlaceholder, options, view), ...(buttons.length ? [new ActionRowBuilder().addComponents(...buttons)] : [])],
    allowedMentions: { parse: [] }
  };
}

/** Step 2: the products of one category. */
function productView(groups, categoryId, { mode = "pick", page = 1, links } = {}) {
  const group = groups.find((g) => g.id === String(categoryId));
  if (!group?.products.length) return null;
  const view = pageOf(group.products, page);
  const lines = view.items.map(
    (p) => `${EMOJI.shop} **${p.name}**${suffix([priceText(p.fromPrice, { from: p.packages.length > 1 }), p.soldOut && TEXT.pickOptionSoldOut])}`
  );
  const embed = baseEmbed({
    title: group.name,
    description: [group.description, render(TEXT.pickProductBody), lines.join("\n")].filter(Boolean).join("\n\n"),
    step: 2,
    thumbnail: group.image
  });
  const options = view.items.map((p) =>
    option(p.name, p.id, describe([priceText(p.fromPrice, { from: p.packages.length > 1 }), p.soldOut && TEXT.pickOptionSoldOut]))
  );
  const buttons = [backButton(PICK_ID.back(mode)), ...(links?.shopUrl ? [linkButton(links.shopUrl)] : [])];
  return {
    content: "",
    embeds: [embed],
    components: [selectRow(PICK_ID.product(mode, group.id), TEXT.pickProductPlaceholder, options, view), new ActionRowBuilder().addComponents(...buttons)],
    allowedMentions: { parse: [] }
  };
}

/** Step 3, only for a product with more than one package; else null. */
function packageView(product, { mode = "pick", categoryId, page = 1, links } = {}) {
  if (product.packages.length < 2) return null;
  const view = pageOf(product.packages, page);
  const lines = view.items.map((o) => `${EMOJI.price} **${o.name}**${suffix([priceText(o.price), o.soldOut && TEXT.pickOptionSoldOut])}`);
  const url = productUrl(links, product);
  const embed = baseEmbed({
    title: product.name,
    description: [product.description, render(TEXT.pickPackageBody), lines.join("\n")].filter(Boolean).join("\n\n"),
    step: 3,
    thumbnail: product.image,
    url
  });
  const options = view.items.map((o) => option(o.name, o.id, describe([priceText(o.price), o.soldOut && TEXT.pickOptionSoldOut])));
  const buttons = [backButton(PICK_ID.back(mode, categoryId)), ...(url ? [linkButton(url)] : [])];
  return {
    content: "",
    embeds: [embed],
    components: [selectRow(PICK_ID.variant(mode, product.id), TEXT.pickPackagePlaceholder, options, view), new ActionRowBuilder().addComponents(...buttons)],
    allowedMentions: { parse: [] }
  };
}

/** What the bot posts in the ticket for the admin. Mentions nobody. */
function choiceMessage(product, option = null, { links, userId } = {}) {
  const chosen = option || (product.packages.length === 1 ? product.packages[0] : null);
  const price = chosen ? chosen.price : product.price;
  const embed = baseEmbed({
    title: TEXT.productChosenTitle,
    description: userId ? `${EMOJI.shop} <@${userId}>` : null,
    thumbnail: product.image,
    url: productUrl(links, product)
  }).addFields(
    { name: TEXT.productField, value: product.name.slice(0, 1024) },
    ...(chosen ? [{ name: TEXT.packageField, value: chosen.name.slice(0, 1024), inline: true }] : []),
    { name: TEXT.priceField, value: price == null ? TEXT.productChosenWait : `${formatPrice(price)} บาท`, inline: true }
  );
  return { embeds: [embed], allowedMentions: { parse: [] } };
}

module.exports = {
  CACHE_MS,
  MAX_OPTIONS,
  MODES,
  PAGE_SIZE,
  PICK_ID,
  catalogFor,
  categoryView,
  choiceMessage,
  cleanText,
  createProductCatalog,
  findPackage,
  findProduct,
  notice,
  packageView,
  pickerAvailable,
  plainDescription,
  productView,
  shopCategories
};
