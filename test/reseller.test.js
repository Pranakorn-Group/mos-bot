const test = require("node:test");
const assert = require("node:assert/strict");
const { MessageFlags } = require("discord.js");
const {
  applyButtonRow,
  applyPanelText,
  buildApplyModal,
  parseApplication,
  resellerLevel,
  readModalApplication
} = require("../src/features/reseller");
const { buildRateCardTexts, MAX_TEXT_PER_MESSAGE } = require("../src/features/rate-card");
const { fetchResellerProducts } = require("../src/services/seluna");
const { shouldPing } = require("../src/features/order-alert");

const config = {
  reseller: {
    enabled: true,
    roleIds: ["100000000000000001", "100000000000000002", "100000000000000003"],
    applyChannelId: "200000000000000001",
    chatChannelId: "200000000000000002",
    ratesChannelId: "200000000000000003",
    guideChannelId: "200000000000000004",
    ticketChannelId: "200000000000000005",
    logChannelId: null,
    autoReplyInApplyChannel: true
  },
  seluna: { shopUrl: "https://shop.example", resellerClientId: "rc_x", resellerClientSecret: "secret" },
  orderAlert: { channelId: "300000000000000001", mention: "<@&400000000000000001>" }
};

test("parseApplication accepts a complete form", () => {
  const { application, errors } = parseApplication({
    shopName: "  Mew   Shop ",
    contact: "LINE: mew",
    salesPlan: "ขายให้เพื่อน",
    webEmail: "Mew@Example.com",
    accepted: true
  });
  assert.deepEqual(errors, []);
  assert.equal(application.shopName, "Mew Shop");
  assert.equal(application.webEmail, "mew@example.com");
});

test("parseApplication rejects missing consent and bad email", () => {
  const { errors } = parseApplication({
    shopName: "Mew",
    contact: "LINE: mew",
    salesPlan: "ขายให้เพื่อน",
    webEmail: "not-an-email",
    accepted: false
  });
  assert.equal(errors.length, 2);
});

test("apply modal has five labelled fields and a valid shape", () => {
  const json = buildApplyModal().toJSON();
  assert.equal(json.custom_id, "reseller:modal");
  assert.ok(json.title.length <= 45);
  assert.equal(json.components.length, 5);
  for (const label of json.components) {
    assert.ok(label.label.length <= 45, label.label);
    assert.ok(!label.description || label.description.length <= 100, label.description);
  }
});

test("apply panel text links the reseller channels and the button applies", () => {
  const text = applyPanelText(config);
  assert.ok(text.includes("<#200000000000000002>"));
  assert.ok(text.includes("<#200000000000000005>"));
  assert.ok(JSON.stringify(applyButtonRow().toJSON()).includes("reseller:apply"));
});

test("resellerLevel returns the highest reseller role", () => {
  const member = { roles: { cache: new Set(["100000000000000001", "100000000000000003"]) } };
  assert.equal(resellerLevel(member, config.reseller.roleIds), 3);
  assert.equal(resellerLevel({ roles: { cache: new Set() } }, config.reseller.roleIds), 0);
});

test("rate card lists variant reseller prices and splits long lists", () => {
  const products = [
    {
      name: "Netflix Premium (TV)",
      price: 60,
      category: { name: "Streaming" },
      variants: { options: [{ name: "7 วัน", price: 60 }, { name: "30 วัน", price: 150, stock: 0 }] }
    },
    { name: "Sticker Line Coins", price: 20, inStock: true, category: { name: "Other" }, variants: null }
  ];
  const [text] = buildRateCardTexts(products, { updatedAt: new Date(0) });
  assert.match(text, /NETFLIX PREMIUM \(TV\)/);
  assert.match(text, /7 วัน〔 60฿ 〕/);
  assert.match(text, /30 วัน〔 150฿ 〕 ʚ หมด ɞ/);
  assert.match(text, /ราคาตัวแทน〔 20฿ 〕/);

  const many = Array.from({ length: 120 }, (_, index) => ({
    name: `Product ${index}`,
    price: 10,
    variants: { options: [{ name: "30 วัน", price: 10 }, { name: "90 วัน", price: 25 }] }
  }));
  const pages = buildRateCardTexts(many);
  assert.ok(pages.length > 1);
  assert.ok(pages.every((page) => page.length <= MAX_TEXT_PER_MESSAGE));
});

test("fetchResellerProducts uses Basic auth and follows pagination", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, auth: options.headers.Authorization });
    const page = Number(new URL(url).searchParams.get("page"));
    return {
      ok: true,
      status: 200,
      json: async () => ({ success: true, products: [{ name: `p${page}` }], pagination: { totalPages: 2 } })
    };
  };
  const products = await fetchResellerProducts(config.seluna, { fetchImpl });
  assert.deepEqual(products.map((product) => product.name), ["p1", "p2"]);
  assert.equal(calls[0].auth, `Basic ${Buffer.from("rc_x:secret").toString("base64")}`);
  assert.ok(calls[0].url.startsWith("https://shop.example/api/reseller/products?page=1"));
});

test("fetchResellerProducts explains missing credentials", async () => {
  await assert.rejects(
    fetchResellerProducts({ shopUrl: "https://shop.example" }),
    /SELUNA_RESELLER_CLIENT_ID/
  );
});

test("order alert pings only for backend webhook alerts in the alert channel", () => {
  const base = { channelId: "300000000000000001", webhookId: "1", embeds: [{ title: "🛒 คำสั่งซื้อใหม่ #ABC" }] };
  assert.equal(shouldPing(base, config.orderAlert), true);
  assert.equal(shouldPing({ ...base, webhookId: null }, config.orderAlert), false);
  assert.equal(shouldPing({ ...base, channelId: "1" }, config.orderAlert), false);
  assert.equal(shouldPing({ ...base, embeds: [{ title: "ทดสอบการแจ้งเตือน" }] }, config.orderAlert), false);
  assert.equal(shouldPing(base, { channelId: base.channelId, mention: "" }), false);
});

test("fallback modal uses a typed confirmation instead of a checkbox", () => {
  const json = buildApplyModal({ checkbox: false }).toJSON();
  const last = json.components.at(-1).component;
  assert.equal(last.type, 4);
  assert.equal(last.custom_id, "accept");

  const values = {
    shop_name: "มิวช็อป",
    contact: "LINE: mewshop",
    sales_plan: "ขายให้เพื่อน",
    web_email: "",
    accept: "ยอมรับ"
  };
  const fields = {
    getTextInputValue: (id) => values[id],
    getCheckbox: () => {
      throw new Error("not a checkbox");
    }
  };
  assert.deepEqual(readModalApplication(fields).errors, []);
  values.accept = "ok";
  assert.equal(readModalApplication(fields).errors.length, 1);
});

test("blank reseller env values (as passed by compose) keep the P5 defaults", () => {
  const keys = ["DISCORD_TOKEN", "OWNER_ID", "RESELLER_ROLE_IDS", "RESELLER_CHAT_CHANNEL_ID", "RESELLER_LOG_CHANNEL_ID", "TICKET_CHANNEL_ID"];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    process.env.DISCORD_TOKEN = "test-token";
    process.env.OWNER_ID = "123456789012345678";
    process.env.RESELLER_ROLE_IDS = "";
    process.env.RESELLER_CHAT_CHANNEL_ID = "";
    process.env.RESELLER_LOG_CHANNEL_ID = "";
    process.env.TICKET_CHANNEL_ID = "none";
    const { loadConfig } = require("../src/config");
    const { reseller } = loadConfig();
    assert.equal(reseller.roleIds.length, 3);
    assert.equal(reseller.chatChannelId, "997111257863815188");
    assert.equal(reseller.logChannelId, null);
    assert.equal(reseller.ticketChannelId, null);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
