// Tickets for the support bot. Only channels this bot created (rows in the tickets table)
// are ever changed, so the old Ticket Tool channels are never touched.
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  StringSelectMenuBuilder
} = require("discord.js");
const { loadLinks } = require("../config");
const { BUTTON, COLOR, EMOJI, TEXT, ownerVars, render } = require("../messages");
const picker = require("./product-picker");

const TYPES = {
  ask: { ...BUTTON.ask, slug: "สอบถาม" },
  order: { ...BUTTON.order, slug: "สั่งซื้อ" },
  issue: { ...BUTTON.issue, slug: "เคลม" },
  graphic: { ...BUTTON.graphic, slug: "กราฟฟิก" },
  // Web-rental rooms stay with the customer's website: only an admin can close them.
  web: { ...BUTTON.web, slug: "เช่าเว็บ", permanent: true }
};
// Topics in the "ติดต่อแอดมิน" menu, in this order. "web" links to the rental site.
// Graphic is no longer offered, but old panels with its button still open a room.
const TOPICS = ["ask", "order", "issue", "web"];
const DEFAULT_ADMIN_ROLES = ["870581056426901526"];
const PREFIX = "p5t:";
const MAX_TRANSCRIPT_MESSAGES = 2000;
const CALL_ADMIN_COOLDOWN_MS = 10 * 60 * 1000;

const ID = {
  open: (type) => `${PREFIX}open:${type}`,
  contact: `${PREFIX}contact`,
  topic: `${PREFIX}topic`,
  claim: `${PREFIX}claim`,
  callAdmin: `${PREFIX}call-admin`,
  close: `${PREFIX}close`,
  closeYes: `${PREFIX}close-yes`,
  reopen: `${PREFIX}reopen`,
  remove: `${PREFIX}delete`,
  removeYes: `${PREFIX}delete-yes`
};

const USER_ALLOW = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.AttachFiles
];

function adminRoles(store) {
  const roles = store.data.getJsonSetting("ticket_admin_roles", null);
  return Array.isArray(roles) && roles.length ? roles : DEFAULT_ADMIN_ROLES;
}

function isSupportAdmin(member, store) {
  if (!member) return false;
  if (member.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  const roles = new Set([...adminRoles(store), ...DEFAULT_ADMIN_ROLES]);
  return [...roles].some((id) => member.roles?.cache?.has(id));
}

/** An ephemeral embed; edits the deferred reply (or the menu message) when there is one. */
const ephemeral = (interaction, text) => {
  const payload = picker.notice(text);
  return interaction.deferred || interaction.replied ? interaction.editReply(payload) : interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
};

const embed = (description, title) => {
  const e = new EmbedBuilder().setColor(COLOR);
  if (title) e.setTitle(title);
  if (description) e.setDescription(String(description).slice(0, 4096));
  return e;
};

/** Links from config, else the P5 defaults (tests and old callers pass nothing). */
const linksOf = (config) => config?.links || loadLinks();

const button = (id, { label, emoji }, style = ButtonStyle.Secondary) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setEmoji(emoji).setStyle(style);

/**
 * The panel: one embed and one "ติดต่อแอดมิน" button, which opens the topic menu.
 * `p5t:open:<type>` from older panels is still handled.
 */
function panelPayload() {
  return {
    embeds: [embed(render(TEXT.panelBody), TEXT.panelTitle)],
    components: [new ActionRowBuilder().addComponents(button(ID.contact, BUTTON.contact, ButtonStyle.Primary))],
    allowedMentions: { parse: [] }
  };
}

/** The topic menu shown (only to the presser) after "ติดต่อแอดมิน". */
function topicPayload() {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(ID.topic)
    .setPlaceholder(TEXT.topicPlaceholder)
    .addOptions(TOPICS.map((type) => ({ label: TEXT.topic[type].label, description: TEXT.topic[type].description, value: type, emoji: TYPES[type].emoji })));
  return {
    embeds: [embed(render(TEXT.topicBody), TEXT.topicTitle)],
    components: [new ActionRowBuilder().addComponents(menu)],
    allowedMentions: { parse: [] }
  };
}

/** "เช่าเว็บ": a link to the rental site (Seluna). */
function webPayload(config) {
  const url = linksOf(config).webRentalUrl;
  return {
    content: "",
    embeds: [embed(`${EMOJI.web} ${render(TEXT.webBody, { web_url: url })}`, TEXT.webTitle)],
    components: [
      new ActionRowBuilder().addComponents(new ButtonBuilder().setURL(url).setLabel(BUTTON.web.label).setEmoji(BUTTON.web.emoji).setStyle(ButtonStyle.Link))
    ],
    allowedMentions: { parse: [] }
  };
}

/** Short rules as an embed, posted under the banner before the panel. Lines with unfilled blanks are left out; null when none is left. */
function rulesPayload(store) {
  const lines = render(TEXT.rules, ownerVars(store)).split("\n").filter(Boolean);
  if (!lines.length) return null;
  return {
    embeds: [embed(lines.map((line) => `${EMOJI.rule} ${line}`).join("\n"), TEXT.rulesTitle)],
    allowedMentions: { parse: [] }
  };
}

const openButtons = (type) => {
  const close = TYPES[type]?.permanent ? BUTTON.closeAdmin : BUTTON.close;
  return new ActionRowBuilder().addComponents(
    button(ID.claim, BUTTON.claim, ButtonStyle.Primary),
    button(ID.callAdmin, BUTTON.callAdmin),
    button(ID.close, close)
  );
};

/**
 * Web shortcuts under an order greeting: top-up and shop links, plus "เลือกสินค้า" (the
 * product menu) when the store URL is set. A later "my web account" button (once the storefront can link a
 * Discord user) belongs in this row too.
 */
function shopRow(config) {
  const links = linksOf(config);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setURL(links.topupUrl).setLabel(BUTTON.topup.label).setEmoji(BUTTON.topup.emoji).setStyle(ButtonStyle.Link),
    new ButtonBuilder().setURL(links.shopUrl).setLabel(BUTTON.shopWeb.label).setEmoji(BUTTON.shopWeb.emoji).setStyle(ButtonStyle.Link)
  );
  if (picker.pickerAvailable(config)) {
    row.addComponents(button(picker.PICK_ID.button, BUTTON.pickProduct, ButtonStyle.Success));
  }
  return row;
}

/** Button rows for an open ticket: staff buttons, and web shortcuts in order rooms. */
const ticketComponents = (type, config) => [openButtons(type), ...(type === "order" ? [shopRow(config)] : [])];

const closedButtons = () =>
  new ActionRowBuilder().addComponents(
    button(ID.reopen, BUTTON.reopen),
    button(ID.remove, BUTTON.remove, ButtonStyle.Danger)
  );

const confirmRow = (id, label) =>
  new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(ButtonStyle.Danger));

// Last "เรียกแอดมิน" press per ticket, kept per store so each bot (and each test) has its own.
const callAdminAt = new WeakMap();

/**
 * Pings the admin roles once per cooldown. Anyone in the room may press it; only the admin
 * roles can be mentioned, never @everyone or a user.
 */
async function callAdmin(interaction, ticket, { store, now = Date.now }) {
  if (ticket.status !== "open") return ephemeral(interaction, "ticket นี้ปิดแล้ว");
  if (!callAdminAt.has(store)) callAdminAt.set(store, new Map());
  const last = callAdminAt.get(store);
  const at = now();
  const wait = (last.get(ticket.id) ?? -Infinity) + CALL_ADMIN_COOLDOWN_MS - at;
  if (wait > 0) return ephemeral(interaction, render(TEXT.callAdminWait, { minutes: Math.ceil(wait / 60_000) }));

  last.set(ticket.id, at);
  const roles = adminRoles(store);
  try {
    await interaction.channel.send({
      content: roles.map((id) => `<@&${id}>`).join(" "),
      embeds: [embed(render(TEXT.callAdmin, { user: `<@${interaction.user.id}>` }))],
      allowedMentions: { parse: [], roles }
    });
  } catch (error) {
    last.delete(ticket.id);
    console.error("Call admin failed:", error.message);
    return ephemeral(interaction, "เรียกแอดมินไม่สำเร็จ ลองพิมพ์ในห้องนี้แทนได้เลยครับ");
  }
  return ephemeral(interaction, TEXT.callAdminSent);
}

/**
 * The first message in a new room: the greeting as an embed, and a short line above it that
 * pings the customer and the admin roles (mentions inside an embed never ping).
 */
function greetingPayload(ticket, roles, vars = {}, config) {
  const user = `<@${ticket.user_id}>`;
  const hello = render(TEXT.greeting[ticket.type], { ...vars, user });
  const staff = render(TEXT.staffNotice, {
    type: TYPES[ticket.type].label,
    user,
    staff_role: roles.map((id) => `<@&${id}>`).join(" ")
  });
  return {
    content: staff ? `${user}\n-# ${staff}` : user,
    embeds: [embed(hello, `${TYPES[ticket.type].label} #${String(ticket.number).padStart(4, "0")}`)],
    components: ticketComponents(ticket.type, config),
    allowedMentions: { users: [ticket.user_id], roles }
  };
}

function channelName(type, number) {
  return `${TYPES[type].slug}-${String(number).padStart(4, "0")}`;
}

/** Category for a new room: the one set for this type, else the shared one. */
const categoryFor = (store, type) => store.data.getSetting(`ticket_category:${type}`) || store.data.getSetting("ticket_category");

function overwrites({ guild, userId, roles, selfId, shopBotId }) {
  const list = [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    { id: userId, allow: USER_ALLOW },
    ...roles.map((id) => ({ id, allow: USER_ALLOW })),
    { id: selfId, allow: [...USER_ALLOW, PermissionFlagsBits.ManageChannels] }
  ];
  // The shop bot reads slips in tickets, so it needs to see the room too.
  if (shopBotId && shopBotId !== selfId) {
    list.push({ id: shopBotId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] });
  }
  return list;
}

function formatTranscript(ticket, messages) {
  const header = [
    `Ticket #${String(ticket.number).padStart(4, "0")} (${TYPES[ticket.type]?.label || ticket.type})`,
    `Customer: ${ticket.user_id}`,
    `Opened: ${ticket.created_at}`,
    `Closed: ${new Date().toISOString()}`,
    ""
  ];
  const body = messages.map((m) => {
    const files = [...(m.attachments?.values?.() || [])].map((a) => a.url);
    const text = m.content || (m.embeds?.length ? "[embed]" : "");
    return `[${new Date(m.createdTimestamp).toISOString().slice(0, 16).replace("T", " ")}] ${m.author?.username || "?"} (${m.author?.id || "?"}): ${text}${files.length ? ` [files: ${files.join(" ")}]` : ""}`;
  });
  return [...header, ...body].join("\n");
}

async function fetchAllMessages(channel) {
  const all = [];
  let before;
  while (all.length < MAX_TRANSCRIPT_MESSAGES) {
    const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
    if (!batch.size) break;
    all.push(...batch.values());
    before = batch.last().id;
    if (batch.size < 100) break;
  }
  return all.sort((a, b) => a.createdTimestamp - b.createdTimestamp);
}

async function sendTranscript(channel, ticket, store) {
  const logId = store.data.getSetting("ticket_log_channel");
  if (!logId) return false;
  const log = await channel.guild.channels.fetch(logId).catch(() => null);
  if (!log?.isTextBased?.()) return false;
  const text = formatTranscript(ticket, await fetchAllMessages(channel));
  await log.send({
    content: `${EMOJI.note} Transcript ทิกเก็ต #${String(ticket.number).padStart(4, "0")} (${TYPES[ticket.type]?.label}) ของ <@${ticket.user_id}>`,
    files: [{ attachment: Buffer.from(text, "utf8"), name: `transcript-${ticket.type}-${ticket.number}.txt` }],
    allowedMentions: { parse: [] }
  });
  return true;
}

/** Posts the product the customer chose; a failure here never undoes the room. */
async function postChoice(channel, choice) {
  if (!choice) return;
  await channel.send(choice).catch((error) => console.error("Could not post the chosen product:", error.message));
}

/**
 * Opens (or points to) the customer's room for `type`. With `update`, the answer replaces the
 * ephemeral menu the customer used; `choice` is a product from the menu, posted in the room.
 */
async function openTicket(interaction, type, deps, { update = false, choice = null } = {}) {
  const { store, client, shopBot } = deps;
  // The product menu has already acknowledged the click; Discord rejects a second one.
  if (!interaction.deferred && !interaction.replied) {
    if (update) await interaction.deferUpdate();
    else await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  }
  const guild = interaction.guild;
  const userId = interaction.user.id;

  const existing = store.data.getOpenTicket(guild.id, userId, type);
  if (existing) {
    const channel = existing.channel_id ? await guild.channels.fetch(existing.channel_id).catch(() => null) : null;
    if (channel) {
      if (choice) {
        await postChoice(channel, choice);
        return ephemeral(interaction, render(TEXT.pickSentRoom, { channel: `<#${channel.id}>` }));
      }
      return ephemeral(interaction, render(TEXT.alreadyOpen, { channel: `<#${channel.id}>` }));
    }
    // The room was removed by hand; free the slot.
    store.data.markTicketDeleted(existing.id);
  }

  const reserved = store.data.reserveTicket({ guildId: guild.id, userId, type });
  if (!reserved) return ephemeral(interaction, render(TEXT.alreadyOpen, { channel: "ห้องเดิม" }));

  const roles = adminRoles(store);
  try {
    const category = categoryFor(store, type);
    const channel = await guild.channels.create({
      name: channelName(type, reserved.number),
      type: ChannelType.GuildText,
      parent: category || undefined,
      topic: `P5 SHOP ticket ${TYPES[type].label} #${reserved.number}`,
      permissionOverwrites: overwrites({ guild, userId, roles, selfId: client.user.id, shopBotId: shopBot?.client?.user?.id })
    });
    store.data.attachTicketChannel(reserved.id, channel.id);
    const ticket = store.data.getTicketByChannel(channel.id);
    await channel.send(greetingPayload(ticket, roles, ownerVars(store), deps.config));
    await postChoice(channel, choice);
    return ephemeral(interaction, render(TEXT.opened, { channel: `<#${channel.id}>` }));
  } catch (error) {
    store.data.dropTicket(reserved.id);
    console.error("Ticket create failed:", error);
    return ephemeral(interaction, TEXT.openFailed);
  }
}

async function closeTicket(interaction, ticket, { store }) {
  await interaction.update(picker.notice("กำลังปิด ticket..."));
  if (!store.data.closeTicket(ticket.id, interaction.user.id)) return;
  const channel = interaction.channel;
  const saved = await sendTranscript(channel, ticket, store).catch((error) => {
    console.error("Transcript failed:", error);
    return false;
  });
  await channel.permissionOverwrites.edit(ticket.user_id, { ViewChannel: false, SendMessages: false }).catch((error) => {
    console.error("Could not lock ticket:", error.message);
  });
  await channel.send({
    embeds: [embed(`${EMOJI.close} ticket ปิดแล้วโดย <@${interaction.user.id}>${saved ? "" : "\n-# ยังไม่ได้บันทึก transcript: ตั้งห้องด้วย /ticket-setup"}`)],
    components: [closedButtons()],
    allowedMentions: { parse: [] }
  });
}

/**
 * The product menu, all embeds: category -> product -> package. Read-only: it lists the
 * store's products and posts the choice; it never buys. Steps look products up again by id,
 * so a list that changed in between is caught.
 *
 * `mode` "buy" comes from the panel (the choice opens an order room), "pick" from the
 * "เลือกสินค้า" button in an order room (the choice is posted in that room).
 * `step` is start, category, product, variant or back; `arg` is the id in the custom_id.
 */
async function productMenu(interaction, mode, step, arg, deps) {
  const { config } = deps;
  const links = linksOf(config);
  const unavailable = render(TEXT.pickUnavailable, { shop_url: links.shopUrl });
  if (!picker.pickerAvailable(config)) return ephemeral(interaction, unavailable);

  if (step === "start" && mode === "pick") await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  else await interaction.deferUpdate();
  const show = (view) => interaction.editReply(view);

  let groups;
  try {
    groups = picker.shopCategories(await (deps.catalog || picker.catalogFor(config)).get());
  } catch (error) {
    console.error("Product menu: could not load products:", error.message);
    return show(picker.notice(unavailable));
  }
  const value = interaction.values?.[0];
  const page = value?.startsWith("page:") ? Number(value.slice(5)) : null;

  if (step === "start" || (step === "back" && !arg) || (step === "category" && page)) {
    return show(picker.categoryView(groups, { mode, page: page || 1, links }) || picker.notice(unavailable));
  }
  if (step === "category" || step === "back" || (step === "product" && page)) {
    const view = picker.productView(groups, step === "category" ? value : arg, { mode, page: page || 1, links });
    return show(view || picker.notice(TEXT.pickStale));
  }

  const found = picker.findProduct(groups, step === "product" ? value : arg);
  if (!found) return show(picker.notice(TEXT.pickStale));
  let option = null;
  if (step === "product" || page) {
    const view = picker.packageView(found.product, { mode, categoryId: found.group.id, page: page || 1, links });
    if (view) return show(view);
    if (page) return show(picker.notice(TEXT.pickStale));
  } else {
    option = picker.findPackage(found.product, value);
    if (!option) return show(picker.notice(TEXT.pickStale));
  }

  const choice = picker.choiceMessage(found.product, option, { links, userId: interaction.user.id });
  if (mode === "buy") return openTicket(interaction, "order", deps, { update: true, choice });
  try {
    await interaction.channel.send(choice);
  } catch (error) {
    console.error("Product menu: could not post the choice:", error.message);
    return show(picker.notice(unavailable));
  }
  return show(picker.notice(TEXT.pickSent));
}

/** The answer to a pick in the "ติดต่อแอดมิน" menu. */
async function chooseTopic(interaction, deps) {
  const topic = interaction.values?.[0];
  if (topic === "web") return interaction.update(webPayload(deps.config));
  if (topic === "order" && picker.pickerAvailable(deps.config)) return productMenu(interaction, "buy", "start", "", deps);
  if (TOPICS.includes(topic)) return openTicket(interaction, topic, deps, { update: true });
  return ephemeral(interaction, TEXT.pickStale);
}

/** custom_id action "buy-product" -> ["buy", "product"]; null when it is not a menu step. */
function menuStep(action) {
  const match = /^(buy|pick)-(category|product|variant|back)$/.exec(action);
  return match ? [match[1], match[2]] : null;
}

async function handleInteraction(interaction, deps) {
  const component = interaction.isButton?.() || interaction.isStringSelectMenu?.();
  if (!component || !interaction.customId.startsWith(PREFIX)) return false;
  const { store } = deps;
  if (!interaction.guild) return true;

  if (!store.data.isEnabled("tickets")) {
    await ephemeral(interaction, "ระบบ ticket ยังไม่เปิดใช้งานครับ");
    return true;
  }

  const [action, type, ...rest] = interaction.customId.slice(PREFIX.length).split(":");
  const arg = [type, ...rest].filter((part) => part != null).join(":");
  if (action === "open") {
    if (!TYPES[type]) return true;
    await openTicket(interaction, type, deps);
    return true;
  }
  if (action === "contact") {
    await interaction.reply({ ...topicPayload(), flags: MessageFlags.Ephemeral });
    return true;
  }
  if (action === "topic") {
    await chooseTopic(interaction, deps);
    return true;
  }
  if (action === "buy-open") {
    await openTicket(interaction, "order", deps, { update: true });
    return true;
  }
  const menu = menuStep(action);
  if (menu?.[0] === "buy") {
    await productMenu(interaction, "buy", menu[1], arg, deps);
    return true;
  }

  // Everything below works only in a channel this bot created.
  const ticket = store.data.getTicketByChannel(interaction.channelId);
  if (!ticket || ticket.status === "deleted") {
    await ephemeral(interaction, "ห้องนี้ไม่ใช่ ticket ของบอทนี้");
    return true;
  }
  const admin = isSupportAdmin(interaction.member, store);
  // The customer may close their own room, except a permanent (web-rental) room.
  const mayClose = admin || (interaction.user.id === ticket.user_id && !TYPES[ticket.type]?.permanent);

  switch (action) {
    case "claim":
      if (!admin) return ephemeral(interaction, "เฉพาะแอดมินเท่านั้น").then(() => true);
      if (ticket.claimed_by) return ephemeral(interaction, `<@${ticket.claimed_by}> รับเรื่องนี้แล้ว`).then(() => true);
      store.data.claimTicket(ticket.id, interaction.user.id);
      await interaction.reply({ embeds: [embed(`${EMOJI.take} แอดมิน <@${interaction.user.id}> รับเรื่องนี้แล้วครับ`)], allowedMentions: { parse: [] } });
      return true;
    case "call-admin":
      await callAdmin(interaction, ticket, deps);
      return true;
    case "pick":
    case "pick-category":
    case "pick-product":
    case "pick-variant":
    case "pick-back":
      if (ticket.type !== "order" || ticket.status !== "open") return ephemeral(interaction, "ใช้ได้เฉพาะในห้องสั่งซื้อที่ยังเปิดอยู่ครับ").then(() => true);
      await productMenu(interaction, "pick", action === "pick" ? "start" : menuStep(action)[1], arg, deps);
      return true;
    case "close":
      if (ticket.status !== "open") return ephemeral(interaction, "ticket นี้ปิดแล้ว").then(() => true);
      if (!mayClose) {
        const why = TYPES[ticket.type]?.permanent ? "ห้องนี้อยู่กับเว็บของคุณไปตลอด ไม่ต้องปิดครับ" : "ปิดได้เฉพาะเจ้าของ ticket หรือแอดมิน";
        return ephemeral(interaction, why).then(() => true);
      }
      await interaction.reply({
        embeds: [embed(render(TEXT.closeConfirm))],
        components: [confirmRow(ID.closeYes, "ปิด ticket")],
        flags: MessageFlags.Ephemeral
      });
      return true;
    case "close-yes":
      if (!mayClose) return true;
      await closeTicket(interaction, ticket, deps);
      return true;
    case "reopen": {
      if (!admin) return ephemeral(interaction, "เฉพาะแอดมินเท่านั้น").then(() => true);
      if (!store.data.reopenTicket(ticket.id)) {
        return ephemeral(interaction, "เปิดอีกครั้งไม่ได้: ticket ยังเปิดอยู่ หรือลูกค้ามี ticket เรื่องนี้เปิดอยู่แล้ว").then(() => true);
      }
      await interaction.channel.permissionOverwrites.edit(ticket.user_id, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
        AttachFiles: true
      });
      await interaction.reply({
        content: `<@${ticket.user_id}>`,
        embeds: [embed(`${EMOJI.reopen} เปิด ticket อีกครั้งแล้ว`)],
        components: ticketComponents(ticket.type, deps.config),
        allowedMentions: { users: [ticket.user_id] }
      });
      return true;
    }
    case "delete":
      if (!admin) return ephemeral(interaction, "ลบได้เฉพาะแอดมิน").then(() => true);
      await interaction.reply({
        embeds: [embed("ลบห้อง ticket นี้ถาวรเลยไหมครับ")],
        components: [confirmRow(ID.removeYes, "ยืนยันลบ")],
        flags: MessageFlags.Ephemeral
      });
      return true;
    case "delete-yes":
      if (!admin) return true;
      await interaction.update(picker.notice("กำลังลบ..."));
      if (ticket.status === "open") await sendTranscript(interaction.channel, ticket, store).catch(() => false);
      store.data.markTicketDeleted(ticket.id);
      await interaction.channel.delete(`Ticket deleted by ${interaction.user.id}`).catch((error) => {
        console.error("Ticket delete failed:", error.message);
      });
      return true;
    default:
      return true;
  }
}

module.exports = {
  CALL_ADMIN_COOLDOWN_MS,
  ID,
  TYPES,
  adminRoles,
  categoryFor,
  openButtons,
  shopRow,
  ticketComponents,
  formatTranscript,
  greetingPayload,
  handleInteraction,
  isSupportAdmin,
  panelPayload,
  rulesPayload,
  topicPayload,
  webPayload
};
