const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ButtonStyle, PermissionFlagsBits } = require("discord.js");
const { PrefixStore } = require("../src/storage/prefix-store");
const { TEXT, ownerVars, render } = require("../src/messages");
const tickets = require("../src/support/tickets");
const { joinText, leaveText } = require("../src/support/welcome");
const { unsafeReason } = require("../src/support/roles");

// Made-up ids only.
const GUILD = "100000000000000001";
const CUSTOMER = "200000000000000001";

function makeStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mos-bot-texts-"));
  return new PrefixStore(path.join(dir, "bot.sqlite"), ".");
}

const BOT_VARS = {
  user: "<@1>",
  username: "fake_user",
  count: "1,234",
  level: 17,
  amount: "500.00",
  expected: "450.00",
  time: "1 ม.ค. 2569 12:00",
  ref: "…000001",
  channel: "<#2>",
  type: "สั่งซื้อ",
  staff_role: "<@&3>",
  ticket_name: "สั่งซื้อ-0001",
  minutes: 10,
  name: "สินค้าทดลอง",
  price: "99",
  shop_url: "https://shop.example.test"
};

function allTexts() {
  const out = [];
  for (const [name, value] of Object.entries(TEXT)) {
    if (typeof value === "string") out.push([name, value]);
    else if (Array.isArray(value)) out.push([name, render(value, BOT_VARS)]);
    else for (const [sub, lines] of Object.entries(value)) out.push([`${name}.${sub}`, render(lines, BOT_VARS)]);
  }
  return out;
}

test("an owner blank that is not filled never reaches a member", () => {
  for (const [name, text] of allTexts()) {
    assert.doesNotMatch(text, /[[\]{}]/, `${name}: ${text}`);
    assert.ok(text.trim(), `${name} is not empty`);
  }
  // Left out while empty, shown once the admin fills it.
  assert.doesNotMatch(render(TEXT.greeting.issue, BOT_VARS), /เงื่อนไขการเคลม/);
  assert.match(render(TEXT.greeting.issue, { ...BOT_VARS, claim_terms: "ภายใน 7 วัน" }), /เงื่อนไขการเคลม: ภายใน 7 วัน/);
  assert.match(render(TEXT.greeting.order, BOT_VARS), /รอแอดมินแจ้งยอดก่อนแล้วค่อยโอน$/);

  const store = makeStore();
  store.data.setSetting("msg:pay_channel", "900000000000000001");
  assert.match(render(TEXT.greeting.order, ownerVars(store)), /วิธีจ่ายอยู่ที่ <#900000000000000001>/);
});

test("panel and greetings use the final wording", () => {
  const panel = tickets.panelPayload();
  assert.match(panel.content, /P5 SHOP \| บริการ/);
  const buttons = panel.components[0].components.map((b) => b.data);
  assert.deepEqual(buttons.map((b) => b.label), ["สั่งซื้อ", "แจ้งปัญหา/เคลม", "กราฟฟิก", "เช่าเว็บ"]);
  assert.equal(buttons[0].style, ButtonStyle.Primary);
  assert.equal(buttons[1].emoji.name, "🔧");
  assert.ok(buttons.slice(1, 3).every((b) => b.style === ButtonStyle.Secondary));

  const hello = tickets.greeting({ user_id: CUSTOMER, type: "order" }, ["300000000000000003"]);
  assert.match(hello, new RegExp(`^สวัสดีครับคุณ <@${CUSTOMER}> ร้าน P5 SHOP`));
  assert.match(hello, /ticket ใหม่: สั่งซื้อ จาก/);

  const member = { id: CUSTOMER, user: { username: "fake_user" }, guild: { memberCount: 1234 } };
  assert.equal(leaveText(member), "ลาก่อนคุณ fake_user ไว้แวะมาใหม่นะครับ");
  assert.doesNotMatch(joinText(member), /รับยศ/, "role room link is left out until set");
});

test("panel: order, issue and graphic open tickets; web rental is a link to the config URL", () => {
  const config = { links: { shopUrl: "https://shop.example.test", topupUrl: "https://shop.example.test/topup", webRentalUrl: "https://rent.example.test" } };
  const buttons = tickets.panelPayload(config).components[0].components.map((b) => b.toJSON());
  assert.deepEqual(buttons.slice(0, 3).map((b) => b.custom_id), ["p5t:open:order", "p5t:open:issue", "p5t:open:graphic"]);
  const web = buttons[3];
  assert.equal(web.style, ButtonStyle.Link);
  assert.equal(web.url, "https://rent.example.test");
  assert.equal(web.custom_id, undefined);
  // Without config the default site is used.
  assert.equal(tickets.panelPayload().components[0].components[3].toJSON().url, "https://seluna.cloud");
  // Old panels still carry p5t:open:web, so the type stays known.
  assert.ok(tickets.TYPES.web);
});

function ticketButton(store, { customId, channelId, userId }) {
  const replies = [];
  return {
    replies,
    interaction: {
      isButton: () => true,
      customId,
      guild: { id: GUILD },
      channelId,
      member: { permissions: { has: () => false }, roles: { cache: new Map() } },
      user: { id: userId },
      reply: async (payload) => replies.push(payload)
    }
  };
}

test("a customer cannot close a web-rental room; other rooms show the close confirm", async () => {
  const store = makeStore();
  store.data.setEnabled("tickets", true);
  const web = store.data.reserveTicket({ guildId: GUILD, userId: CUSTOMER, type: "web" });
  store.data.attachTicketChannel(web.id, "500000000000000001");
  const order = store.data.reserveTicket({ guildId: GUILD, userId: CUSTOMER, type: "order" });
  store.data.attachTicketChannel(order.id, "500000000000000002");

  const onWeb = ticketButton(store, { customId: "p5t:close", channelId: "500000000000000001", userId: CUSTOMER });
  await tickets.handleInteraction(onWeb.interaction, { store });
  assert.match(onWeb.replies[0].content, /ไม่ต้องปิด/);
  assert.equal(onWeb.replies[0].components, undefined);

  const yes = ticketButton(store, { customId: "p5t:close-yes", channelId: "500000000000000001", userId: CUSTOMER });
  await tickets.handleInteraction(yes.interaction, { store });
  assert.equal(store.data.getTicketByChannel("500000000000000001").status, "open", "still open");

  const onOrder = ticketButton(store, { customId: "p5t:close", channelId: "500000000000000002", userId: CUSTOMER });
  await tickets.handleInteraction(onOrder.interaction, { store });
  assert.equal(onOrder.replies[0].content, "ปิด ticket นี้เลยไหมครับ ปิดแล้วเปิดกลับไม่ได้");

  const webRow = tickets.openButtons("web").components.map((b) => b.data.label);
  assert.ok(webRow.includes("ปิดห้อง (แอดมิน)"));
});

test("a ticket type can have its own category, else the shared one", () => {
  const store = makeStore();
  store.data.setSetting("ticket_category", "600000000000000001");
  store.data.setSetting("ticket_category:web", "600000000000000002");
  assert.equal(tickets.categoryFor(store, "web"), "600000000000000002");
  assert.equal(tickets.categoryFor(store, "order"), "600000000000000001");
});

test("the member role button refuses any role with staff powers or above the bot", () => {
  const bot = { roles: { highest: { position: 10 } } };
  const role = (perms, position = 5, extra = {}) => ({
    id: "700000000000000001",
    guild: { id: GUILD },
    managed: false,
    permissions: { has: (flag) => perms.includes(flag) },
    comparePositionTo: (other) => position - other.position,
    ...extra
  });
  assert.equal(unsafeReason(role([]), bot), null);
  assert.ok(unsafeReason(role([PermissionFlagsBits.Administrator]), bot));
  assert.ok(unsafeReason(role([PermissionFlagsBits.ManageRoles]), bot));
  assert.ok(unsafeReason(role([PermissionFlagsBits.KickMembers]), bot));
  assert.ok(unsafeReason(role([], 12), bot), "above the bot");
  assert.ok(unsafeReason(role([], 5, { managed: true }), bot));
  assert.ok(unsafeReason(role([], 5, { id: GUILD }), bot), "@everyone");
  assert.ok(unsafeReason(null, bot));
});

test("call admin pings only the admin roles, then waits out the cooldown", async () => {
  const store = makeStore();
  store.data.setEnabled("tickets", true);
  store.data.setSetting("ticket_admin_roles", ["300000000000000001", "300000000000000002"]);
  const room = store.data.reserveTicket({ guildId: GUILD, userId: CUSTOMER, type: "order" });
  store.data.attachTicketChannel(room.id, "500000000000000003");

  const sent = [];
  let clock = 1_000_000;
  const press = async () => {
    const { interaction, replies } = ticketButton(store, { customId: "p5t:call-admin", channelId: "500000000000000003", userId: CUSTOMER });
    interaction.channel = { send: async (payload) => sent.push(payload) };
    await tickets.handleInteraction(interaction, { store, now: () => clock });
    return replies[0];
  };

  const first = await press();
  assert.equal(sent.length, 1);
  assert.match(sent[0].content, /<@&300000000000000001> <@&300000000000000002>/);
  assert.deepEqual(sent[0].allowedMentions, { parse: [], roles: ["300000000000000001", "300000000000000002"] });
  assert.equal(sent[0].allowedMentions.users, undefined, "the customer is named, never pinged");
  assert.doesNotMatch(sent[0].content, /@everyone|@here/);
  assert.ok(first.flags, "the presser gets an ephemeral answer");

  clock += 4 * 60 * 1000;
  const again = await press();
  assert.equal(sent.length, 1, "no second ping inside the cooldown");
  assert.match(again.content, /รออีก 6 นาที/);
  assert.ok(again.flags);

  clock += tickets.CALL_ADMIN_COOLDOWN_MS;
  await press();
  assert.equal(sent.length, 2, "works again after the cooldown");

  assert.ok(tickets.openButtons("order").components.some((b) => b.data.custom_id === "p5t:call-admin"));
  assert.ok(tickets.openButtons("web").components.some((b) => b.data.custom_id === "p5t:call-admin"));
});

test("call admin works only in rooms this bot made", async () => {
  const store = makeStore();
  store.data.setEnabled("tickets", true);
  const { interaction, replies } = ticketButton(store, { customId: "p5t:call-admin", channelId: "500000000000000099", userId: CUSTOMER });
  const sent = [];
  interaction.channel = { send: async (payload) => sent.push(payload) };
  await tickets.handleInteraction(interaction, { store });
  assert.equal(sent.length, 0);
  assert.match(replies[0].content, /ไม่ใช่ ticket ของบอทนี้/);
});
