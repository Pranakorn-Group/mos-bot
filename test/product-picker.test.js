const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PrefixStore } = require("../src/storage/prefix-store");
const picker = require("../src/support/product-picker");
const tickets = require("../src/support/tickets");

// Made-up products, ids and links only. Shape of the public store API (GET /api/products).
const LINKS = { shopUrl: "https://shop.example.test", topupUrl: "https://shop.example.test/topup", webRentalUrl: "https://rent.example.test" };
const CONFIG = { links: LINKS, seluna: { shopUrl: "https://api.example.test" } };
const NO_SHOP = { links: LINKS, seluna: { shopUrl: "" } };
const GUILD = "100000000000000001";
const CUSTOMER = "200000000000000001";

function fakeProducts(perCategory) {
  const out = [];
  perCategory.forEach((count, c) => {
    for (let i = 0; i < count; i += 1) {
      out.push({
        id: `prod_${c}_${i}`,
        name: `สินค้าทดลอง ${c}-${i}`,
        category: { id: `cat_${c}`, name: `หมวด ${c}` },
        displayPrice: 100 + i,
        price: "100",
        inStock: true
      });
    }
  });
  return out;
}

const json = (view) => view.components.map((row) => row.toJSON());
const selectOf = (view) => json(view)[0].components[0];
const textOf = (payload) => (payload.embeds || []).map((e) => e.data.description).join("\n");
const groups = (products, categories = []) => picker.shopCategories({ products, categories });

test("step 1 lists every category in the store's order, as an embed", () => {
  const products = fakeProducts([2, 3, 1]);
  const categories = [{ id: "cat_2", name: "หมวด 2", description: "คำอธิบาย", image: "https://img.example.test/c2.png" }, { id: "cat_0" }, { id: "cat_1" }];
  const view = picker.categoryView(groups(products, categories), { mode: "buy", links: LINKS });
  assert.equal(view.embeds[0].data.title, "เลือกหมวดสินค้า");
  assert.match(view.embeds[0].data.footer.text, /ขั้นที่ 1\/3/);
  const select = selectOf(view);
  assert.equal(select.custom_id, "p5t:buy-category");
  assert.deepEqual(select.options.map((o) => o.value), ["cat_2", "cat_0", "cat_1"]);
  assert.equal(select.options[0].description, "คำอธิบาย");
  assert.equal(select.options[1].description, "2 รายการ");
  const buttons = json(view)[1].components;
  assert.equal(buttons[0].custom_id, "p5t:buy-open", "buy mode can open a room without choosing");
  assert.equal(buttons[1].url, "https://shop.example.test");
  assert.equal(picker.categoryView(groups([])), null);
  // In a room ("pick") there is no open-room button.
  assert.ok(json(picker.categoryView(groups(products), { mode: "pick", links: LINKS }))[1].components.every((b) => !b.custom_id));
});

test("more than 25 entries are paged, so every product can be reached", () => {
  const products = fakeProducts([60]);
  const all = groups(products);
  const first = selectOf(picker.productView(all, "cat_0", { mode: "pick", links: LINKS }));
  assert.equal(first.custom_id, "p5t:pick-product:cat_0");
  assert.equal(first.options.length, 24, "23 products and a next page");
  assert.equal(first.options.at(-1).value, "page:2");
  const middle = selectOf(picker.productView(all, "cat_0", { page: 2 }));
  assert.equal(middle.options[0].value, "page:1");
  assert.equal(middle.options.at(-1).value, "page:3");
  const last = selectOf(picker.productView(all, "cat_0", { page: 3 }));
  const seen = [first, middle, last].flatMap((s) => s.options.map((o) => o.value)).filter((v) => !v.startsWith("page:"));
  assert.equal(new Set(seen).size, 60);
  assert.equal(picker.productView(all, "cat_missing"), null);

  const manyCategories = selectOf(picker.categoryView(groups(fakeProducts(Array(30).fill(1)))));
  assert.ok(manyCategories.options.length <= 25);
});

test("step 2 shows prices, sold out and a back button", () => {
  const products = [
    { id: "a", name: "สินค้า A", displayPrice: 10, inStock: false, category: { id: "c", name: "หมวด" } },
    { id: "a", name: "สินค้า A ซ้ำ", displayPrice: 10, category: { id: "c" } },
    { id: "b", name: "   ", category: { id: "c" } },
    { id: "x".repeat(101), name: "id ยาวเกิน", category: { id: "c" } },
    { name: "ไม่มี id" },
    {
      id: "p",
      name: "หลายแพ็กเกจ",
      category: { id: "c" },
      variants: { options: [{ id: "v1", name: "1 เดือน", price: 40 }, { id: "v2", name: "3 เดือน", price: 100 }] }
    }
  ];
  const view = picker.productView(groups(products), "c", { mode: "buy", links: LINKS });
  const options = selectOf(view).options;
  assert.deepEqual(options.map((o) => o.value), ["p", "a"], "in stock first, duplicates and bad ids left out");
  assert.equal(options[0].description, "เริ่ม 40 บาท");
  assert.equal(options[1].description, "10 บาท · หมด");
  assert.match(textOf(view), /\*\*สินค้า A\*\* · 10 บาท · หมด/);
  assert.equal(json(view)[1].components[0].custom_id, "p5t:buy-back");
});

test("step 3 asks for the package; a single package goes straight to the choice", () => {
  const product = {
    id: "prod_pkg",
    name: "แพ็กทดลอง",
    description: "<h2><strong>ใช้ได้ 30 วัน</strong></h2><p>ห้าม&nbsp;แชร์</p>",
    image: "https://img.example.test/p.png",
    usesStock: true,
    variantStockCounts: { v2: 0 },
    category: { id: "c", name: "หมวด" },
    variants: { options: [{ id: "v1", name: "1 เดือน", price: 40 }, { id: "v2", name: "3 เดือน", price: 100 }] }
  };
  const { product: item, group } = picker.findProduct(groups([product]), "prod_pkg");
  const view = picker.packageView(item, { mode: "pick", categoryId: group.id, links: LINKS });
  assert.equal(view.embeds[0].data.title, "แพ็กทดลอง");
  assert.equal(view.embeds[0].data.url, "https://shop.example.test/shop/prod_pkg");
  assert.match(view.embeds[0].data.description, /^ใช้ได้ 30 วัน\nห้าม แชร์/);
  const select = selectOf(view);
  assert.equal(select.custom_id, "p5t:pick-variant:prod_pkg");
  assert.equal(select.options[0].description, "40 บาท");
  assert.equal(select.options[1].description, "100 บาท · หมด");
  assert.equal(json(view)[1].components[0].custom_id, "p5t:pick-back:c");

  const single = picker.findProduct(groups([{ id: "s", name: "เดี่ยว", displayPrice: 59, category: { id: "c" } }]), "s").product;
  assert.equal(picker.packageView(single), null);
});

test("the choice is an embed with the customer price and mentions nobody", () => {
  const sneaky = { id: "p1", name: "@everyone <@200000000000000001> **ตัวหนา**", displayPrice: 1290 };
  const { product } = picker.findProduct(groups([sneaky]), "p1");
  const message = picker.choiceMessage(product, null, { links: LINKS, userId: CUSTOMER });
  assert.deepEqual(message.allowedMentions, { parse: [] });
  const fields = message.embeds[0].data.fields;
  assert.doesNotMatch(fields[0].value, /@|<|>|\*/);
  assert.equal(fields.at(-1).value, "1,290 บาท");
  assert.equal(message.content, undefined);
});

test("the catalog caches and does not cache a failure", async () => {
  let calls = 0;
  let clock = 0;
  let fail = true;
  const catalog = picker.createProductCatalog({
    now: () => clock,
    load: async () => {
      calls += 1;
      if (fail) throw new Error("fake outage");
      return fakeProducts([2]);
    }
  });
  await assert.rejects(catalog.get(), /fake outage/);
  fail = false;
  assert.equal((await catalog.get()).length, 2);
  clock += picker.CACHE_MS - 1;
  await catalog.get();
  assert.equal(calls, 2, "served from cache");
  clock += 2;
  await catalog.get();
  assert.equal(calls, 3, "reloaded after the cache time");
});

test("order rooms get web shortcuts and the product menu button", () => {
  const rows = tickets.ticketComponents("order", CONFIG).map((row) => row.toJSON());
  const shop = rows[1].components;
  assert.deepEqual(shop.map((b) => b.label), ["เติมเงิน", "ดูสินค้าบนเว็บ", "เลือกสินค้า"]);
  assert.equal(shop[0].url, "https://shop.example.test/topup");
  assert.equal(shop[2].custom_id, "p5t:pick");
  const noShop = tickets.ticketComponents("order", NO_SHOP).map((row) => row.toJSON());
  assert.deepEqual(noShop[1].components.map((b) => b.label), ["เติมเงิน", "ดูสินค้าบนเว็บ"]);
  assert.equal(tickets.ticketComponents("issue", CONFIG).length, 1, "other rooms: staff buttons only");
});

function makeStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mos-bot-picker-"));
  const store = new PrefixStore(path.join(dir, "bot.sqlite"), ".");
  store.data.setEnabled("tickets", true);
  const room = store.data.reserveTicket({ guildId: GUILD, userId: CUSTOMER, type: "order" });
  store.data.attachTicketChannel(room.id, "500000000000000010");
  return store;
}

function component({ customId, values, select = false, channelId = "500000000000000010" }) {
  const edits = [];
  const replies = [];
  const sent = [];
  const interaction = {
    isButton: () => !select,
    isStringSelectMenu: () => select,
    customId,
    values,
    guild: { id: GUILD },
    channelId,
    member: { permissions: { has: () => false }, roles: { cache: new Map() } },
    user: { id: CUSTOMER },
    channel: { send: async (payload) => sent.push(payload) },
    // Like Discord: a click may be acknowledged only once.
    deferReply: async () => {
      if (interaction.deferred || interaction.replied) throw new Error("InteractionAlreadyReplied");
      interaction.deferred = true;
    },
    deferUpdate: async () => {
      if (interaction.deferred || interaction.replied) throw new Error("InteractionAlreadyReplied");
      interaction.deferred = true;
    },
    reply: async (payload) => replies.push(payload),
    update: async (payload) => edits.push(payload),
    editReply: async (payload) => edits.push(payload)
  };
  return { interaction, edits, replies, sent };
}

test("in a room: category, product, package; the choice is posted there; nothing is bought", async () => {
  const store = makeStore();
  const products = [
    ...fakeProducts([2]),
    { id: "pkg", name: "แพ็ก", category: { id: "cat_0" }, variants: { options: [{ id: "v1", name: "1 เดือน", price: 40 }, { id: "v2", name: "3 เดือน", price: 100 }] } }
  ];
  const catalog = { get: async () => ({ products, categories: [] }) };
  const deps = { store, config: CONFIG, catalog };

  const open = component({ customId: "p5t:pick" });
  await tickets.handleInteraction(open.interaction, deps);
  assert.equal(selectOf(open.edits[0]).custom_id, "p5t:pick-category");

  const category = component({ customId: "p5t:pick-category", values: ["cat_0"], select: true });
  await tickets.handleInteraction(category.interaction, deps);
  assert.equal(selectOf(category.edits[0]).custom_id, "p5t:pick-product:cat_0");

  const product = component({ customId: "p5t:pick-product:cat_0", values: ["pkg"], select: true });
  await tickets.handleInteraction(product.interaction, deps);
  assert.equal(selectOf(product.edits[0]).custom_id, "p5t:pick-variant:pkg");

  const variant = component({ customId: "p5t:pick-variant:pkg", values: ["v2"], select: true });
  await tickets.handleInteraction(variant.interaction, deps);
  assert.equal(variant.sent.length, 1);
  assert.deepEqual(variant.sent[0].embeds[0].data.fields.map((f) => f.value), ["แพ็ก", "3 เดือน", "100 บาท"]);
  assert.match(textOf(variant.edits[0]), /ส่งสินค้าที่เลือกให้แอดมิน/);
  assert.deepEqual(variant.edits[0].components, []);

  const back = component({ customId: "p5t:pick-back:cat_0" });
  await tickets.handleInteraction(back.interaction, deps);
  assert.equal(selectOf(back.edits[0]).custom_id, "p5t:pick-product:cat_0");

  const stale = component({ customId: "p5t:pick-product:cat_0", values: ["prod_gone"], select: true });
  await tickets.handleInteraction(stale.interaction, deps);
  assert.equal(stale.sent.length, 0);
  assert.match(textOf(stale.edits[0]), /เปลี่ยนไปแล้ว/);
});

test("from the panel: ซื้อของ starts the menu; the choice opens an order room and is posted in it", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mos-bot-buy-"));
  const store = new PrefixStore(path.join(dir, "bot.sqlite"), ".");
  store.data.setEnabled("tickets", true);
  const roomSent = [];
  const created = [];
  const guild = {
    id: GUILD,
    roles: { everyone: { id: GUILD } },
    channels: {
      create: async (options) => {
        created.push(options);
        return { id: "500000000000000077", send: async (payload) => roomSent.push(payload) };
      },
      fetch: async () => null
    }
  };
  const catalog = { get: async () => ({ products: fakeProducts([1]), categories: [] }) };
  const deps = { store, config: CONFIG, catalog, client: { user: { id: "400000000000000001" } } };

  const topic = component({ customId: "p5t:topic", values: ["order"], select: true, channelId: "500000000000000001" });
  topic.interaction.guild = guild;
  await tickets.handleInteraction(topic.interaction, deps);
  assert.equal(selectOf(topic.edits[0]).custom_id, "p5t:buy-category");

  const pick = component({ customId: "p5t:buy-product:cat_0", values: ["prod_0_0"], select: true, channelId: "500000000000000001" });
  pick.interaction.guild = guild;
  await tickets.handleInteraction(pick.interaction, deps);
  assert.equal(created.length, 1);
  assert.equal(created[0].name, "สั่งซื้อ-0001");
  assert.equal(roomSent.length, 2, "greeting, then the choice");
  assert.deepEqual(roomSent[1].embeds[0].data.fields.map((f) => f.value), ["สินค้าทดลอง 0-0", "100 บาท"]);
  assert.match(textOf(pick.edits[0]), /เปิด ticket แล้วที่ <#500000000000000077>/);

  const web = component({ customId: "p5t:topic", values: ["web"], select: true, channelId: "500000000000000001" });
  web.interaction.guild = guild;
  await tickets.handleInteraction(web.interaction, deps);
  assert.equal(web.edits[0].components[0].toJSON().components[0].url, "https://rent.example.test");
});

test("no store URL or a failing store: the customer is pointed to the website", async () => {
  const store = makeStore();
  const noShop = component({ customId: "p5t:pick" });
  await tickets.handleInteraction(noShop.interaction, { store, config: NO_SHOP });
  assert.match(textOf(noShop.replies[0]), /ดูสินค้าได้ที่ https:\/\/shop\.example\.test/);

  const down = component({ customId: "p5t:pick" });
  const catalog = { get: async () => Promise.reject(new Error("fake outage")) };
  await tickets.handleInteraction(down.interaction, { store, config: CONFIG, catalog });
  assert.match(textOf(down.edits[0]), /ดึงรายการสินค้าไม่ได้/);
  assert.equal(down.sent.length, 0);
});

test("the store client reads only the public product and category lists", async () => {
  const { fetchShopCatalog } = require("../src/services/seluna");
  const urls = [];
  const fetchImpl = async (url, options) => {
    urls.push(url);
    assert.equal(options.headers.Authorization, undefined, "no key is sent");
    return { ok: true, json: async () => (url.endsWith("/api/products") ? fakeProducts([1]) : [{ id: "cat_0", name: "หมวด 0" }]) };
  };
  const data = await fetchShopCatalog({ shopUrl: "https://api.example.test" }, { fetchImpl });
  assert.deepEqual(urls.sort(), ["https://api.example.test/api/categories", "https://api.example.test/api/products"]);
  assert.equal(data.products.length, 1);

  const noCategories = async (url) => (url.endsWith("/api/products") ? { ok: true, json: async () => [] } : { ok: false, status: 500 });
  assert.deepEqual((await fetchShopCatalog({ shopUrl: "https://api.example.test" }, { fetchImpl: noCategories })).categories, []);
  const down = async () => ({ ok: false, status: 503 });
  await assert.rejects(fetchShopCatalog({ shopUrl: "https://api.example.test" }, { fetchImpl: down }), /HTTP 503/);
});
