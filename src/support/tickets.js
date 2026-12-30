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

const TYPES = {
  order: { label: "สั่งซื้อ", emoji: "🛒" },
  issue: { label: "แจ้งปัญหา", emoji: "⚠️" },
  graphic: { label: "กราฟฟิก", emoji: "🎨" },
  web: { label: "เช่าเว็บ", emoji: "🌐" }
};
const DEFAULT_ADMIN_ROLES = ["870581056426901526"];
const PREFIX = "p5t:";
const MAX_TRANSCRIPT_MESSAGES = 2000;

const ID = {
  open: (type) => `${PREFIX}open:${type}`,
  claim: `${PREFIX}claim`,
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

function panelPayload() {
  const row = new ActionRowBuilder().addComponents(
    ...Object.entries(TYPES).map(([type, t]) =>
      new ButtonBuilder().setCustomId(ID.open(type)).setLabel(t.label).setEmoji(t.emoji).setStyle(ButtonStyle.Secondary)
    )
  );
  return {
    content: "## ติดต่อร้านค้า P5 SHOP\nเลือกหัวข้อที่ต้องการ บอทจะเปิดห้องส่วนตัวให้คุณกับแอดมินครับ",
    components: [row],
    allowedMentions: { parse: [] }
  };
}

const openButtons = () =>
  new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(ID.claim).setLabel("รับเรื่อง").setEmoji("🙋").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(ID.close).setLabel("ปิดทิกเก็ต").setEmoji("🔒").setStyle(ButtonStyle.Danger)
  );

const closedButtons = () =>
  new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(ID.reopen).setLabel("เปิดอีกครั้ง").setEmoji("🔓").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(ID.remove).setLabel("ลบทิกเก็ต").setEmoji("🗑️").setStyle(ButtonStyle.Danger)
  );

const confirmRow = (id, label) =>
  new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(ButtonStyle.Danger));

function greeting(ticket, roles, slipCheckOn) {
  const lines = [
    `สวัสดีครับคุณ <@${ticket.user_id}>`,
    "ร้านค้า P5 SHOP ยินดีให้บริการครับ",
    `หัวข้อ: ${TYPES[ticket.type].emoji} ${TYPES[ticket.type].label}`
  ];
  if (slipCheckOn && ticket.type === "order") lines.push("ส่งรูปสลิปในห้องนี้ได้เลย ระบบจะตรวจให้อัตโนมัติครับ");
  if (roles.length) lines.push(roles.map((id) => `<@&${id}>`).join(" "));
  return lines.join("\n");
}

function channelName(type, number) {
  return `${TYPES[type].label}-${String(number).padStart(4, "0")}`;
}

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

async function openTicket(interaction, type, { store, client, shopBot }) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const guild = interaction.guild;
  const userId = interaction.user.id;

  const existing = store.data.getOpenTicket(guild.id, userId, type);
  if (existing) {
    const channel = existing.channel_id ? await guild.channels.fetch(existing.channel_id).catch(() => null) : null;
    if (channel) return ephemeral(interaction, `คุณมีทิกเก็ต ${TYPES[type].label} เปิดอยู่แล้ว: <#${channel.id}>`);
    // The room was removed by hand; free the slot.
    store.data.markTicketDeleted(existing.id);
  }

  const reserved = store.data.reserveTicket({ guildId: guild.id, userId, type });
  if (!reserved) return ephemeral(interaction, `คุณมีทิกเก็ต ${TYPES[type].label} เปิดอยู่แล้ว`);

  const roles = adminRoles(store);
  try {
    const category = store.data.getSetting("ticket_category");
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
      content: greeting(ticket, roles, store.data.isEnabled("slip_check")),
      components: [openButtons()],
      allowedMentions: { users: [userId], roles }
    });
    return ephemeral(interaction, `เปิดทิกเก็ตแล้ว: <#${channel.id}>`);
  } catch (error) {
    store.data.dropTicket(reserved.id);
    console.error("Ticket create failed:", error);
    return ephemeral(interaction, "เปิดทิกเก็ตไม่สำเร็จ กรุณาแจ้งแอดมินครับ");
  }
}

async function closeTicket(interaction, ticket, { store }) {
  await interaction.update({ content: "กำลังปิดทิกเก็ต...", components: [] });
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
    content: `🔒 ทิกเก็ตถูกปิดโดย <@${interaction.user.id}>${saved ? "" : "\n(ยังไม่ได้บันทึก transcript: ตั้งห้องด้วย /ticket-setup)"}`,
    components: [closedButtons()],
    allowedMentions: { parse: [] }
  });
}

async function handleInteraction(interaction, deps) {
  if (!interaction.isButton?.() || !interaction.customId.startsWith(PREFIX)) return false;
  const { store } = deps;
  if (!interaction.guild) return true;

  if (!store.data.isEnabled("tickets")) {
    await ephemeral(interaction, "ระบบทิกเก็ตยังไม่เปิดใช้งานครับ");
    return true;
  }

  const [, action, type] = interaction.customId.split(":");
  if (action === "open") {
    if (!TYPES[type]) return true;
    await openTicket(interaction, type, deps);
    return true;
  }

  // Everything below works only in a channel this bot created.
  const ticket = store.data.getTicketByChannel(interaction.channelId);
  if (!ticket || ticket.status === "deleted") {
    await ephemeral(interaction, "ห้องนี้ไม่ใช่ทิกเก็ตของบอทนี้");
    return true;
  }
  const admin = isSupportAdmin(interaction.member, store);

  switch (action) {
    case "claim":
      if (!admin) return ephemeral(interaction, "เฉพาะแอดมินเท่านั้น").then(() => true);
      if (ticket.claimed_by) return ephemeral(interaction, `<@${ticket.claimed_by}> รับเรื่องนี้แล้ว`).then(() => true);
      store.data.claimTicket(ticket.id, interaction.user.id);
      await interaction.reply({ content: `🙋 แอดมิน <@${interaction.user.id}> รับเรื่องนี้แล้วครับ`, allowedMentions: { parse: [] } });
      return true;
    case "close":
      if (ticket.status !== "open") return ephemeral(interaction, "ทิกเก็ตนี้ปิดแล้ว").then(() => true);
      if (!admin && interaction.user.id !== ticket.user_id) return ephemeral(interaction, "ปิดได้เฉพาะเจ้าของทิกเก็ตหรือแอดมิน").then(() => true);
      await interaction.reply({
        content: "ยืนยันปิดทิกเก็ตนี้ไหมครับ?",
        components: [confirmRow(ID.closeYes, "ยืนยันปิด")],
        flags: MessageFlags.Ephemeral
      });
      return true;
    case "close-yes":
      if (!admin && interaction.user.id !== ticket.user_id) return true;
      await closeTicket(interaction, ticket, deps);
      return true;
    case "reopen": {
      if (!admin) return ephemeral(interaction, "เฉพาะแอดมินเท่านั้น").then(() => true);
      if (!store.data.reopenTicket(ticket.id)) {
        return ephemeral(interaction, "เปิดอีกครั้งไม่ได้: ทิกเก็ตยังเปิดอยู่ หรือลูกค้ามีทิกเก็ตหัวข้อนี้เปิดอยู่แล้ว").then(() => true);
      }
      await interaction.channel.permissionOverwrites.edit(ticket.user_id, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
        AttachFiles: true
      });
      await interaction.reply({
        content: `🔓 เปิดทิกเก็ตอีกครั้งแล้ว <@${ticket.user_id}>`,
        components: [openButtons()],
        allowedMentions: { users: [ticket.user_id] }
      });
      return true;
    }
    case "delete":
      if (!admin) return ephemeral(interaction, "ลบได้เฉพาะแอดมิน").then(() => true);
      await interaction.reply({
        content: "ยืนยันลบห้องทิกเก็ตนี้ถาวรไหมครับ?",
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
  TYPES,
  adminRoles,
  formatTranscript,
  greeting,
  handleInteraction,
  isSupportAdmin,
  panelPayload
};
