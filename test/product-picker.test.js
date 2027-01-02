const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ButtonStyle } = require("discord.js");
const { PrefixStore } = require("../src/storage/prefix-store");
const picker = require("../src/support/product-picker");
const tickets = require("../src/support/tickets");

// Made-up products, ids and links only.
const LINKS = { shopUrl: "https://shop.example.test", topupUrl: "https://shop.example.test/topup", webRentalUrl: "https://rent.example.test" };
const WITH_KEY = { links: LINKS, seluna: { shopUrl: "https://api.example.test", resellerClientId: "rc_fake", resellerClientSecret: "fake-secret" } };
const NO_KEY = { links: LINKS, seluna: { shopUrl: "https://api.example.test", resellerClientId: null, resellerClientSecret: null } };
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
        regularPrice: 100 + i,
        price: 50 + i, // tier (reseller) price: never shown
        inStock: true
      });
    }
  });
  return out;
}

const json = (view) => view.components.map((row) => row.toJSON());
const selectOf = (view) => json(view)[0].components[0];

test("up to 25 products: one product select with the customer price", () => {
  const view = picker.buildPicker(fakeProducts([10, 5]), { links: LINKS });
  const select = selectOf(view);
  assert.equal(select.custom_id, "p5t:pick-product");
  assert.equal(select.options.length, 15);
  const first = select.options.find((o) => o.value === "prod_0_0");
  assert.equal(first.description, "100 บาท", "regularPrice, not the reseller price");
});

test("more than 25 products: category first, then at most 25 products", () => {
  const products = fakeProducts([30, 4, 2]);
  const view = picker.buildPicker(products, { links: LINKS });
  const select = selectOf(view);
  assert.equal(select.custom_id, "p5t:pick-category");
  assert.deepEqual(select.options.map((o) => o.value), ["cat_0", "cat_1", "cat_2"]);
  assert.equal(select.options[0].description, "30 รายการ");

  const big = picker.buildPicker(products, { categoryId: "cat_0", links: LINKS });
  assert.equal(selectOf(big).options.length, 25, "Discord caps a select at 25");
  assert.match(big.content, /ไม่เกิน 25 รายการ ดูทั้งหมดได้ที่ https:\/\/shop\.example\.test/);
  assert.equal(selectOf(picker.buildPicker(products, { categoryId: "cat_2" })).options.length, 2);
  assert.equal(picker.buildPicker(products, { categoryId: "cat_missing" }), null);
  assert.equal(picker.buildPicker([]), null);

  // More than 25 categories are capped too.
  const many = picker.buildPicker(fakeProducts(Array(30).fill(1)), { links: LINKS });
  assert.equal(selectOf(many).options.length, 25);
});

test("duplicates and unusable products are left out; sold out is marked", () => {
  const products = [
    { id: "a", name: "สินค้า A", regularPrice: 10, inStock: false },
    { id: "a", name: "สินค้า A ซ้ำ", regularPrice: 10 },
    { id: "b", name: "   " },
    { id: "x".repeat(101), name: "id ยาวเกิน" },
    { name: "ไม่มี id" }
  ];
  const options = selectOf(picker.buildPicker(products)).options;
  assert.deepEqual(options.map((o) => o.value), ["a"]);
  assert.equal(options[0].description, "10 บาท · หมด");
});

test("a product with several packages asks for the package; ids stay under 100 chars", () => {
  const product = {
    id: "prod_pkg",
    name: "แพ็กทดลอง",
    regularPrice: 99,
    variants: { options: [{ id: "v1", name: "1 เดือน", price: 40 }, { id: "v2", name: "3 เดือน", price: 100, regularPrice: 250, stock: 0 }] }
  };
  const view = picker.buildPackagePicker(product, { links: LINKS });
  const select = selectOf(view);
  assert.equal(select.custom_id, "p5t:pick-variant:prod_pkg");
  assert.ok(select.custom_id.length < 100);
  assert.equal(select.options[0].description, undefined, "no customer price for the package: none shown");
  assert.equal(select.options[1].description, "250 บาท · หมด");
  assert.equal(picker.buildPackagePicker({ id: "p", name: "ไม่มีแพ็กเกจ" }), null);

  assert.equal(picker.choiceMessage(product, product.variants.options[1]).content, "🛒 ลูกค้าเลือก: แพ็กทดลอง (3 เดือน) ราคา 250 บาท");
  assert.equal(picker.choiceMessage(product, product.variants.options[0]).content, "🛒 ลูกค้าเลือก: แพ็กทดลอง (1 เดือน) (รอแอดมินแจ้งราคา)");
});

test("the choice message mentions nobody", () => {
  const sneaky = { id: "p1", name: "@everyone <@200000000000000001> <@&300000000000000001> **ตัวหนา**", regularPrice: 1290 };
  const message = picker.choiceMessage(sneaky);
  assert.deepEqual(message.allowedMentions, { parse: [] });
  assert.doesNotMatch(message.content, /@|<|>|\*/);
  assert.match(message.content, /^🛒 ลูกค้าเลือก: .+ ราคา 1,290 บาท$/);
});

test("the catalog caches for 10 minutes and does not cache a failure", async () => {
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
  assert.equal(calls, 3, "reloaded after 10 minutes");
});

test("order rooms get web shortcuts; the picker button only with an API key", () => {
  const rows = tickets.ticketComponents("order", WITH_KEY).map((row) => row.toJSON());
  assert.ok(rows.length <= 5 && rows.every((r) => r.components.length <= 5));
  const shop = rows[1].components;
  assert.deepEqual(shop.map((b) => b.label), ["เติมเงิน", "ดูสินค้าบนเว็บ", "เลือกสินค้า"]);
  assert.equal(shop[0].style, ButtonStyle.Link);
  assert.equal(shop[0].url, "https://shop.example.test/topup");
  assert.equal(shop[1].url, "https://shop.example.test");
  assert.equal(shop[2].custom_id, "p5t:pick");
  for (const row of rows) for (const b of row.components) assert.ok(!b.custom_id || b.custom_id.length < 100);

  const noKey = tickets.ticketComponents("order", NO_KEY).map((row) => row.toJSON());
  assert.deepEqual(noKey[1].components.map((b) => b.label), ["เติมเงิน", "ดูสินค้าบนเว็บ"]);
  assert.equal(tickets.ticketComponents("issue", WITH_KEY).length, 1, "other rooms: staff buttons only");
});

function makeStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mos-bot-picker-"));
  const store = new PrefixStore(path.join(dir, "bot.sqlite"), ".");
  store.data.setEnabled("tickets", true);
  const room = store.data.reserveTicket({ guildId: GUILD, userId: CUSTOMER, type: "order" });
  store.data.attachTicketChannel(room.id, "500000000000000010");
  return store;
}

function component({ customId, values, select = false }) {
  const edits = [];
  const replies = [];
  const sent = [];
  const interaction = {
    isButton: () => !select,
    isStringSelectMenu: () => select,
    customId,
    values,
    guild: { id: GUILD },
    channelId: "500000000000000010",
    member: { permissions: { has: () => false }, roles: { cache: new Map() } },
    user: { id: CUSTOMER },
    channel: { send: async (payload) => sent.push(payload) },
    deferReply: async () => {
      interaction.deferred = true;
    },
    deferUpdate: async () => {
      interaction.deferred = true;
    },
    reply: async (payload) => replies.push(payload),
    editReply: async (payload) => edits.push(payload)
  };
  return { interaction, edits, replies, sent };
}

test("picking a product posts it in the room; nothing is bought", async () => {
  const store = makeStore();
  const loads = [];
  const catalog = { get: async () => (loads.push(1), fakeProducts([3])) };
  const deps = { store, config: WITH_KEY, catalog };

  const open = component({ customId: "p5t:pick" });
  await tickets.handleInteraction(open.interaction, deps);
  assert.equal(selectOf(open.edits[0]).custom_id, "p5t:pick-product");

  const pick = component({ customId: "p5t:pick-product", values: ["prod_0_1"], select: true });
  await tickets.handleInteraction(pick.interaction, deps);
  assert.equal(pick.sent.length, 1);
  assert.equal(pick.sent[0].content, "🛒 ลูกค้าเลือก: สินค้าทดลอง 0-1 ราคา 101 บาท");
  assert.deepEqual(pick.sent[0].allowedMentions, { parse: [] });
  assert.deepEqual(pick.edits[0].components, []);

  const stale = component({ customId: "p5t:pick-product", values: ["prod_gone"], select: true });
  await tickets.handleInteraction(stale.interaction, deps);
  assert.equal(stale.sent.length, 0);
  assert.match(stale.edits[0].content, /เปลี่ยนไปแล้ว/);
});

test("no API key or a failing API: the customer is pointed to the website", async () => {
  const store = makeStore();
  const noKey = component({ customId: "p5t:pick" });
  await tickets.handleInteraction(noKey.interaction, { store, config: NO_KEY });
  assert.match(noKey.replies[0].content, /ดูสินค้าได้ที่ https:\/\/shop\.example\.test/);

  const down = component({ customId: "p5t:pick" });
  const catalog = { get: async () => Promise.reject(new Error("fake outage")) };
  await tickets.handleInteraction(down.interaction, { store, config: WITH_KEY, catalog });
  assert.match(down.edits[0].content, /ดึงรายการสินค้าไม่ได้/);
  assert.equal(down.sent.length, 0);
});
