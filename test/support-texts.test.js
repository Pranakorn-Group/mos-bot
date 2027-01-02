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
  shop_url: "https://shop.example.test",
  web_url: "https://rent.example.test",
  step: 1,
  page: 2,
  pages: 3
};

/** The text a member reads: the message text, else the embed descriptions. */
const textOf = (payload) => payload.content || (payload.embeds || []).map((e) => (e.data || e).description).join("\n");

function allTexts() {
  const out = [];
  for (const [name, value] of Object.entries(TEXT)) {
    if (typeof value === "string") out.push([name, value]);
    else if (Array.isArray(value)) out.push([name, render(value, BOT_VARS)]);
    else
      for (const [sub, lines] of Object.entries(value)) {
        if (Array.isArray(lines)) out.push([`${name}.${sub}`, render(lines, BOT_VARS)]);
        else for (const [key, text] of Object.entries(lines)) out.push([`${name}.${sub}.${key}`, text]);
      }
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

test("panel: one contact button with a server emoji; the menu has the four topics", () => {
  const panel = tickets.panelPayload();
  assert.equal(panel.embeds[0].data.title, "P5 SHOP | ติดต่อแอดมิน");
  const buttons = panel.components.flatMap((row) => row.toJSON().components);
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].custom_id, "p5t:contact");
  assert.equal(buttons[0].label, "ติดต่อแอดมิน");
  assert.equal(buttons[0].style, ButtonStyle.Primary);
  assert.match(buttons[0].emoji.id, /^\d{17,20}$/, "a server emoji, not a default one");

  const menu = tickets.topicPayload().components[0].toJSON().components[0];
  assert.equal(menu.custom_id, "p5t:topic");
  assert.deepEqual(menu.options.map((o) => o.label), ["สอบถาม", "ซื้อของ", "เคลมของ", "เช่าเว็บ"]);
  assert.deepEqual(menu.options.map((o) => o.value), ["ask", "order", "issue", "web"]);
  assert.ok(menu.options.every((o) => /^\d{17,20}$/.test(o.emoji?.id)));

  // Old panels still carry p5t:open:graphic and p5t:open:web, so the types stay known.
  assert.ok(tickets.TYPES.graphic && tickets.TYPES.web && tickets.TYPES.ask);
});

test("no default emoji on any ticket button or text", () => {
  const defaultEmoji = /\p{Extended_Pictographic}/u;
  const rows = [
    ...tickets.panelPayload().components,
    ...tickets.topicPayload().components,
    ...tickets.ticketComponents("order", { links: { shopUrl: "https://s.test", topupUrl: "https://s.test/t", webRentalUrl: "https://r.test" }, seluna: { shopUrl: "https://s.test" } }),
    ...tickets.ticketComponents("web")
  ].map((row) => row.toJSON());
  for (const row of rows) {
    for (const part of row.components) {
      for (const emoji of [part.emoji, ...(part.options || []).map((o) => o.emoji)].filter(Boolean)) {
        assert.ok(emoji.id, `server emoji on ${part.label || part.custom_id}`);
      }
    }
  }
  for (const [name, text] of allTexts()) assert.doesNotMatch(text, defaultEmoji, name);
});

test("web rental answers with a link to the rental site", () => {
  const config = { links: { shopUrl: "https://shop.example.test", topupUrl: "https://shop.example.test/topup", webRentalUrl: "https://rent.example.test" } };
  const link = tickets.webPayload(config).components[0].toJSON().components[0];
  assert.equal(link.style, ButtonStyle.Link);
  assert.equal(link.url, "https://rent.example.test");
  assert.equal(tickets.webPayload().components[0].toJSON().components[0].url, "https://seluna.cloud");
});

test("rules are an embed; greetings ping only in the text above the embed", () => {
  const store = makeStore();
  const rules = tickets.rulesPayload(store);
  assert.equal(rules.embeds[0].data.title, "ข้อควรทราบก่อนเปิด ticket");
  assert.doesNotMatch(rules.embeds[0].data.description, /เวลาทำการ/, "left out until the status room is set");
  store.data.setSetting("msg:status_channel", "900000000000000002");
  assert.match(tickets.rulesPayload(store).embeds[0].data.description, /เวลาทำการดูที่ <#900000000000000002>/);

  const hello = tickets.greetingPayload({ user_id: CUSTOMER, type: "order", number: 5540 }, ["300000000000000003"]);
  assert.match(hello.embeds[0].data.description, new RegExp(`^สวัสดีครับคุณ <@${CUSTOMER}> ร้าน P5 SHOP`));
  assert.equal(hello.embeds[0].data.title, "ซื้อของ #5540");
  assert.match(hello.content, /ticket ใหม่: ซื้อของ จาก/);
  assert.match(hello.content, /<@&300000000000000003>/);
  assert.deepEqual(hello.allowedMentions, { users: [CUSTOMER], roles: ["300000000000000003"] });

  const member = { id: CUSTOMER, user: { username: "fake_user" }, guild: { memberCount: 1234 } };
  assert.equal(leaveText(member), "ลาก่อนคุณ fake_user ไว้แวะมาใหม่นะครับ");
  assert.doesNotMatch(joinText(member), /รับยศ/, "role room link is left out until set");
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
  assert.match(textOf(onWeb.replies[0]), /ไม่ต้องปิด/);
  assert.deepEqual(onWeb.replies[0].components, []);

  const yes = ticketButton(store, { customId: "p5t:close-yes", channelId: "500000000000000001", userId: CUSTOMER });
  await tickets.handleInteraction(yes.interaction, { store });
  assert.equal(store.data.getTicketByChannel("500000000000000001").status, "open", "still open");

  const onOrder = ticketButton(store, { customId: "p5t:close", channelId: "500000000000000002", userId: CUSTOMER });
  await tickets.handleInteraction(onOrder.interaction, { store });
  assert.equal(textOf(onOrder.replies[0]), "ปิด ticket นี้เลยไหมครับ ปิดแล้วเปิดกลับไม่ได้");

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
  assert.match(textOf({ embeds: sent[0].embeds }), new RegExp(`คุณ <@${CUSTOMER}> เรียกแอดมิน`));
  assert.deepEqual(sent[0].allowedMentions, { parse: [], roles: ["300000000000000001", "300000000000000002"] });
  assert.equal(sent[0].allowedMentions.users, undefined, "the customer is named, never pinged");
  assert.doesNotMatch(sent[0].content, /@everyone|@here/);
  assert.ok(first.flags, "the presser gets an ephemeral answer");

  clock += 4 * 60 * 1000;
  const again = await press();
  assert.equal(sent.length, 1, "no second ping inside the cooldown");
  assert.match(textOf(again), /รออีก 6 นาที/);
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
  assert.match(textOf(replies[0]), /ไม่ใช่ ticket ของบอทนี้/);
});
