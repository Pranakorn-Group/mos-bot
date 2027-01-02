// Tickets for the support bot. Only channels this bot created (rows in the tickets table)
// are ever changed, so the old Ticket Tool channels are never touched.
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits
} = require("discord.js");
const { loadLinks } = require("../config");
const { BUTTON, TEXT, ownerVars, render } = require("../messages");
const picker = require("./product-picker");

const TYPES = {
  order: { ...BUTTON.order, slug: "สั่งซื้อ" },
  issue: { ...BUTTON.issue, slug: "เคลม" },
  graphic: { ...BUTTON.graphic, slug: "กราฟฟิก" },
  // Web-rental rooms stay with the customer's website: only an admin can close them.
  web: { ...BUTTON.web, slug: "เช่าเว็บ", permanent: true }
};
// Panel buttons that open a ticket. Web rental is a link button now (see panelPayload).
const PANEL_TYPES = ["order", "issue", "graphic"];
const DEFAULT_ADMIN_ROLES = ["870581056426901526"];
const PREFIX = "p5t:";
const MAX_TRANSCRIPT_MESSAGES = 2000;
const CALL_ADMIN_COOLDOWN_MS = 10 * 60 * 1000;

const ID = {
  open: (type) => `${PREFIX}open:${type}`,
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

const ephemeral = (interaction, content) => {
  const payload = { content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } };
  return interaction.deferred || interaction.replied ? interaction.editReply(payload) : interaction.reply(payload);
};

/** Links from config, else the P5 defaults (tests and old callers pass nothing). */
const linksOf = (config) => config?.links || loadLinks();

/**
 * Order, issue and graphic open a ticket; "เช่าเว็บ" opens the web-rental site.
 * `p5t:open:web` is still handled, so panels posted before this change keep working.
 */
function panelPayload(config) {
  const row = new ActionRowBuilder().addComponents(
    ...PANEL_TYPES.map((type) =>
      new ButtonBuilder()
        .setCustomId(ID.open(type))
        .setLabel(TYPES[type].label)
        .setEmoji(TYPES[type].emoji)
        .setStyle(TYPES[type].primary ? ButtonStyle.Primary : ButtonStyle.Secondary)
    ),
    new ButtonBuilder().setURL(linksOf(config).webRentalUrl).setLabel(TYPES.web.label).setEmoji(TYPES.web.emoji).setStyle(ButtonStyle.Link)
  );
  return {
    content: `## ${TEXT.panelTitle}\n${render(TEXT.panelBody)}`,
    components: [row],
    allowedMentions: { parse: [] }
  };
}

/** Short rules posted under the banner, before the panel. Lines with unfilled blanks are left out. */
const rulesText = (store) => render(TEXT.rules, ownerVars(store));

const openButtons = (type) => {
  const close = TYPES[type]?.permanent ? BUTTON.closeAdmin : BUTTON.close;
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(ID.claim).setLabel(BUTTON.claim.label).setEmoji(BUTTON.claim.emoji).setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(ID.callAdmin).setLabel(BUTTON.callAdmin.label).setEmoji(BUTTON.callAdmin.emoji).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(ID.close).setLabel(close.label).setEmoji(close.emoji).setStyle(ButtonStyle.Secondary)
  );
};

/**
 * Web shortcuts under an order greeting: top-up and shop links, plus "เลือกสินค้า" when the
 * reseller API key is set. A later "my web account" button (once the storefront can link a
 * Discord user) belongs in this row too.
 */
function shopRow(config) {
  const links = linksOf(config);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setURL(links.topupUrl).setLabel(BUTTON.topup.label).setEmoji(BUTTON.topup.emoji).setStyle(ButtonStyle.Link),
    new ButtonBuilder().setURL(links.shopUrl).setLabel(BUTTON.shopWeb.label).setEmoji(BUTTON.shopWeb.emoji).setStyle(ButtonStyle.Link)
  );
  if (picker.pickerAvailable(config)) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(picker.PICK_ID.button)
        .setLabel(BUTTON.pickProduct.label)
        .setEmoji(BUTTON.pickProduct.emoji)
        .setStyle(ButtonStyle.Success)
    );
  }
  return row;
}

/** Button rows for an open ticket: staff buttons, and web shortcuts in order rooms. */
const ticketComponents = (type, config) => [openButtons(type), ...(type === "order" ? [shopRow(config)] : [])];

const closedButtons = () =>
  new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(ID.reopen).setLabel("เปิดอีกครั้ง").setEmoji("🔓").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(ID.remove).setLabel("ลบห้อง").setEmoji("🗑️").setStyle(ButtonStyle.Danger)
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
      content: render(TEXT.callAdmin, { user: `<@${interaction.user.id}>`, staff_role: roles.map((id) => `<@&${id}>`).join(" ") }),
      allowedMentions: { parse: [], roles }
    });
  } catch (error) {
    last.delete(ticket.id);
    console.error("Call admin failed:", error.message);
    return ephemeral(interaction, "เรียกแอดมินไม่สำเร็จ ลองพิมพ์ในห้องนี้แทนได้เลยครับ");
  }
  return ephemeral(interaction, TEXT.callAdminSent);
}

/** Greeting for the ticket type, then the staff notice with the admin role ping. */
function greeting(ticket, roles, vars = {}) {
  const user = `<@${ticket.user_id}>`;
  const hello = render(TEXT.greeting[ticket.type], { ...vars, user });
  const staff = render(TEXT.staffNotice, {
    type: TYPES[ticket.type].label,
    user,
    staff_role: roles.map((id) => `<@&${id}>`).join(" ")
  });
  return staff ? `${hello}\n\n-# ${staff}` : hello;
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
    content: `📄 Transcript ทิกเก็ต #${String(ticket.number).padStart(4, "0")} (${TYPES[ticket.type]?.label}) ของ <@${ticket.user_id}>`,
    files: [{ attachment: Buffer.from(text, "utf8"), name: `transcript-${ticket.type}-${ticket.number}.txt` }],
    allowedMentions: { parse: [] }
  });
  return true;
}

async function openTicket(interaction, type, deps) {
  const { store, client, shopBot } = deps;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const guild = interaction.guild;
  const userId = interaction.user.id;

  const existing = store.data.getOpenTicket(guild.id, userId, type);
  if (existing) {
    const channel = existing.channel_id ? await guild.channels.fetch(existing.channel_id).catch(() => null) : null;
    if (channel) return ephemeral(interaction, render(TEXT.alreadyOpen, { channel: `<#${channel.id}>` }));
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
    await channel.send({
      content: greeting(ticket, roles, ownerVars(store)),
      components: ticketComponents(type, deps.config),
      allowedMentions: { users: [userId], roles }
    });
    return ephemeral(interaction, `เปิด ticket แล้วที่ <#${channel.id}>`);
  } catch (error) {
    store.data.dropTicket(reserved.id);
    console.error("Ticket create failed:", error);
    return ephemeral(interaction, "เปิด ticket ไม่สำเร็จ แจ้งแอดมินได้เลยครับ");
  }
}

async function closeTicket(interaction, ticket, { store }) {
  await interaction.update({ content: "กำลังปิด ticket...", components: [] });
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
    content: `🔒 ticket ปิดแล้วโดย <@${interaction.user.id}>${saved ? "" : "\n(ยังไม่ได้บันทึก transcript: ตั้งห้องด้วย /ticket-setup)"}`,
    components: [closedButtons()],
    allowedMentions: { parse: [] }
  });
}

/** Replaces the ephemeral picker message with plain text. */
const pickerText = (interaction, content) => interaction.editReply({ content, components: [], allowedMentions: { parse: [] } });

/**
 * The "เลือกสินค้า" steps. Read-only: it lists products and posts the choice; it never buys.
 * Select steps look products up again by id, so a list that changed in between is caught.
 */
async function pickProduct(interaction, ticket, action, arg, { config, catalog }) {
  const links = linksOf(config);
  const unavailable = render(TEXT.pickUnavailable, { shop_url: links.shopUrl });
  if (ticket.type !== "order" || ticket.status !== "open") return ephemeral(interaction, "ใช้ได้เฉพาะในห้องสั่งซื้อที่ยังเปิดอยู่ครับ");
  if (!picker.pickerAvailable(config)) return ephemeral(interaction, unavailable);

  const first = action === "pick";
  if (first) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  else await interaction.deferUpdate();

  let products;
  try {
    products = await (catalog || picker.catalogFor(config)).get();
  } catch (error) {
    console.error("Product picker: could not load products:", error.message);
    return pickerText(interaction, unavailable);
  }
  const value = interaction.values?.[0];
  const show = (view) => interaction.editReply({ ...view, allowedMentions: { parse: [] } });

  if (first || action === "pick-category") {
    const view = picker.buildPicker(products, { categoryId: first ? null : value, links });
    if (view) return show(view);
    return pickerText(interaction, first ? unavailable : TEXT.pickStale);
  }

  const product = picker.findProduct(products, action === "pick-product" ? value : arg);
  if (!product) return pickerText(interaction, TEXT.pickStale);
  let option = null;
  if (action === "pick-product") {
    const view = picker.buildPackagePicker(product, { links });
    if (view) return show(view);
  } else {
    option = picker.findPackage(product, value);
    if (!option) return pickerText(interaction, TEXT.pickStale);
  }
  try {
    await interaction.channel.send(picker.choiceMessage(product, option));
  } catch (error) {
    console.error("Product picker: could not post the choice:", error.message);
    return pickerText(interaction, unavailable);
  }
  return pickerText(interaction, TEXT.pickSent);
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
  if (action === "open") {
    if (!TYPES[type]) return true;
    await openTicket(interaction, type, deps);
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
      await interaction.reply({ content: `🙋 แอดมิน <@${interaction.user.id}> รับเรื่องนี้แล้วครับ`, allowedMentions: { parse: [] } });
      return true;
    case "call-admin":
      await callAdmin(interaction, ticket, deps);
      return true;
    case "pick":
    case "pick-category":
    case "pick-product":
    case "pick-variant":
      await pickProduct(interaction, ticket, action, [type, ...rest].join(":"), deps);
      return true;
    case "close":
      if (ticket.status !== "open") return ephemeral(interaction, "ticket นี้ปิดแล้ว").then(() => true);
      if (!mayClose) {
        const why = TYPES[ticket.type]?.permanent ? "ห้องนี้อยู่กับเว็บของคุณไปตลอด ไม่ต้องปิดครับ" : "ปิดได้เฉพาะเจ้าของ ticket หรือแอดมิน";
        return ephemeral(interaction, why).then(() => true);
      }
      await interaction.reply({
        content: render(TEXT.closeConfirm),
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
        content: `🔓 เปิด ticket อีกครั้งแล้ว <@${ticket.user_id}>`,
        components: ticketComponents(ticket.type, deps.config),
        allowedMentions: { users: [ticket.user_id] }
      });
      return true;
    }
    case "delete":
      if (!admin) return ephemeral(interaction, "ลบได้เฉพาะแอดมิน").then(() => true);
      await interaction.reply({
        content: "ลบห้อง ticket นี้ถาวรเลยไหมครับ",
        components: [confirmRow(ID.removeYes, "ยืนยันลบ")],
        flags: MessageFlags.Ephemeral
      });
      return true;
    case "delete-yes":
      if (!admin) return true;
      await interaction.update({ content: "กำลังลบ...", components: [] });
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
  rulesText,
  shopRow,
  ticketComponents,
  formatTranscript,
  greeting,
  handleInteraction,
  isSupportAdmin,
  panelPayload
};
