// Reseller (ตัวแทนจำหน่าย) self sign-up flow.
//
// Replaces the manual admin flow:
//   member posts "อยากเป็นตัวแทน" in #ตัวแทน -> admin gives role
//   -> admin tags "@member 🔐・วิธีการเป็นตัวแทน" in #แชทตัวแทน
//
// Bot flow:
//   panel / auto-reply button -> form (modal) -> role "ตัวแทน ระดับ 1"
//   -> welcome tag in #แชทตัวแทน -> optional admin log with promote / revoke buttons.

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  CheckboxBuilder,
  ContainerBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle
} = require("discord.js");
const { isAdmin } = require("../commands/helpers");
const { fetchResellerProducts } = require("../services/seluna");
const { buildRateCardTexts } = require("./rate-card");

const IDS = {
  apply: "reseller:apply",
  modal: "reseller:modal",
  promotePrefix: "reseller:promote:",
  revokePrefix: "reseller:revoke:"
};
const FIELDS = {
  shopName: "shop_name",
  contact: "contact",
  salesPlan: "sales_plan",
  webEmail: "web_email",
  accept: "accept"
};
const ACCENT = 0x9b59b6;
const ACCEPT_WORD = "ยอมรับ";
const ACCEPT_TERMS = "โอนแค่ทุนให้ร้านก่อนรับของ ห้ามรัน .pay เล่น ไม่มียอดขายใน 7-14 วันอาจถูกปลด";
const AUTO_REPLY_COOLDOWN_MS = 6 * 60 * 60 * 1000;
const RATE_CARD_KEY = "reseller-rates";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const autoReplyCooldown = new Map();

function channelMention(id, fallback) {
  return id ? `<#${id}>` : fallback;
}

function v2(container, { ephemeral = false, mentionUserIds = [] } = {}) {
  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2 | (ephemeral ? MessageFlags.Ephemeral : 0),
    allowedMentions: { parse: [], users: mentionUserIds, repliedUser: false }
  };
}

function textContainer(content, accent = ACCENT) {
  return new ContainerBuilder()
    .setAccentColor(accent)
    .addTextDisplayComponents((text) => text.setContent(content.slice(0, 4000)));
}

function applyButtonRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(IDS.apply)
      .setLabel("สมัครเป็นตัวแทน")
      .setEmoji("📝")
      .setStyle(ButtonStyle.Success)
  );
}

function applyPanelText(config) {
  const r = config?.reseller || {};
  return [
    "## 🛒 สมัครเป็นตัวแทนจำหน่าย P5 SHOP",
    "รับสินค้าไปขายต่อในราคาตัวแทน กำไรส่วนต่างเป็นของคุณ",
    "",
    "**ขั้นตอน**",
    "1. กดปุ่ม **สมัครเป็นตัวแทน** ด้านล่าง แล้วกรอกฟอร์ม",
    `2. รับยศ **ตัวแทน ระดับ 1** ทันที และบอตจะแท็กคุณใน ${channelMention(r.chatChannelId, "ห้องแชทตัวแทน")}`,
    `3. อ่าน ${channelMention(r.guideChannelId, "ห้องวิธีการเป็นตัวแทน")} และดูราคาที่ ${channelMention(r.ratesChannelId, "ห้องเรทตัวแทน")}`,
    `4. สั่งของที่ ${channelMention(r.ticketChannelId, "ห้องกดตั๋ว")} แจ้งว่าเป็นราคาตัวแทน`,
    "",
    "-# ขายได้ 5-10 ออเดอร์ขึ้นไป เลื่อนเป็นระดับ 2 ได้ราคาถูกลง • ไม่มียอดขายเลยภายใน 7-14 วัน อาจถูกปลดจากการเป็นตัวแทน"
  ].join("\n");
}

function buildApplyModal({ checkbox = true } = {}) {
  const textInput = (customId, style, { required = true, max = 100, placeholder } = {}) => {
    const input = new TextInputBuilder()
      .setCustomId(customId)
      .setStyle(style)
      .setRequired(required)
      .setMaxLength(max);
    if (placeholder) {
      input.setPlaceholder(placeholder);
    }
    return input;
  };

  return new ModalBuilder()
    .setCustomId(IDS.modal)
    .setTitle("สมัครเป็นตัวแทนจำหน่าย P5 SHOP")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("ชื่อเรียก / ชื่อร้าน")
        .setTextInputComponent(
          textInput(FIELDS.shopName, TextInputStyle.Short, { max: 60, placeholder: "เช่น มิวช็อป" })
        ),
      new LabelBuilder()
        .setLabel("ช่องทางติดต่อ")
        .setDescription("Facebook, LINE ID หรือ IG ที่ใช้คุยกับลูกค้า")
        .setTextInputComponent(
          textInput(FIELDS.contact, TextInputStyle.Short, { max: 120, placeholder: "เช่น LINE: mewshop" })
        ),
      new LabelBuilder()
        .setLabel("จะขายให้ใคร / ขายผ่านช่องทางไหน")
        .setTextInputComponent(
          textInput(FIELDS.salesPlan, TextInputStyle.Paragraph, {
            max: 500,
            placeholder: "เช่น ขายให้เพื่อนในคณะ ลงขายในกลุ่ม Facebook"
          })
        ),
      new LabelBuilder()
        .setLabel("อีเมลที่สมัครสมาชิกบนเว็บร้าน (ถ้ามี)")
        .setDescription("ใส่ไว้เพื่อให้แอดมินเปิดราคาตัวแทนบนเว็บให้")
        .setTextInputComponent(
          textInput(FIELDS.webEmail, TextInputStyle.Short, { required: false, max: 120, placeholder: "you@example.com" })
        ),
      checkbox
        ? new LabelBuilder()
            .setLabel("ยอมรับเงื่อนไขตัวแทน")
            .setDescription(ACCEPT_TERMS)
            .setCheckboxComponent(new CheckboxBuilder().setCustomId(FIELDS.accept))
        : new LabelBuilder()
            .setLabel("พิมพ์คำว่า ยอมรับ เพื่อยอมรับเงื่อนไข")
            .setDescription(ACCEPT_TERMS)
            .setTextInputComponent(
              textInput(FIELDS.accept, TextInputStyle.Short, { max: 20, placeholder: ACCEPT_WORD })
            )
    );
}

// Pure validation so it can be unit tested.
function parseApplication(raw) {
  const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
  const application = {
    shopName: clean(raw.shopName),
    contact: clean(raw.contact),
    salesPlan: String(raw.salesPlan ?? "").trim(),
    webEmail: clean(raw.webEmail).toLowerCase() || null,
    accepted: raw.accepted === true
  };

  const errors = [];
  if (application.shopName.length < 2) errors.push("กรุณากรอกชื่อเรียก / ชื่อร้าน");
  if (application.contact.length < 3) errors.push("กรุณากรอกช่องทางติดต่อ");
  if (application.salesPlan.length < 3) errors.push("กรุณาบอกว่าจะขายให้ใคร / ขายผ่านช่องทางไหน");
  if (application.webEmail && !EMAIL_PATTERN.test(application.webEmail)) errors.push("อีเมลไม่ถูกต้อง");
  if (!application.accepted) errors.push("ต้องติ๊กยอมรับเงื่อนไขตัวแทนก่อนสมัคร");

  return { application, errors };
}

function readModalApplication(fields) {
  const text = (id) => {
    try {
      return fields.getTextInputValue(id);
    } catch {
      return "";
    }
  };
  let accepted = false;
  try {
    accepted = fields.getCheckbox(FIELDS.accept) === true;
  } catch {
    // Fallback form (no checkbox support): the user types the accept word.
    accepted = text(FIELDS.accept).trim() === ACCEPT_WORD;
  }

  return parseApplication({
    shopName: text(FIELDS.shopName),
    contact: text(FIELDS.contact),
    salesPlan: text(FIELDS.salesPlan),
    webEmail: text(FIELDS.webEmail),
    accepted
  });
}

function resellerLevel(member, roleIds) {
  if (!member?.roles?.cache) return 0;
  for (let index = roleIds.length - 1; index >= 0; index -= 1) {
    if (member.roles.cache.has(roleIds[index])) return index + 1;
  }
  return 0;
}

async function fetchTextChannel(client, channelId) {
  if (!channelId) return null;
  try {
    const channel = await client.channels.fetch(channelId);
    return channel?.isTextBased?.() ? channel : null;
  } catch (error) {
    console.error(`Cannot fetch channel ${channelId}:`, error.message);
    return null;
  }
}

function welcomeMessage(config, userId) {
  const r = config.reseller;
  const content = [
    `<@${userId}> ยินดีต้อนรับสู่ทีมตัวแทน P5 SHOP 🎉`,
    "",
    `📖 อ่านก่อนเริ่มขาย: ${channelMention(r.guideChannelId, "ห้องวิธีการเป็นตัวแทน")}`,
    `💸 เรทราคาตัวแทน: ${channelMention(r.ratesChannelId, "ห้องเรทตัวแทน")}`,
    `🎫 สั่งซื้อ: ${channelMention(r.ticketChannelId, "ห้องกดตั๋ว")} (แจ้งว่าเป็นราคาตัวแทน)`,
    "",
    "-# มีคำถามถามในห้องนี้ได้เลย"
  ].join("\n");
  return v2(textContainer(content), { mentionUserIds: [userId] });
}

function adminLogMessage(config, { applicationId, user, application, roleGiven, roleError }) {
  const shopUrl = config.seluna?.shopUrl;
  const lines = [
    `### 📝 ตัวแทนใหม่ #${applicationId}`,
    `**สมาชิก:** <@${user.id}> (${user.tag ?? user.username})`,
    `**ชื่อร้าน:** ${application.shopName}`,
    `**ติดต่อ:** ${application.contact}`,
    `**ขายผ่าน:** ${application.salesPlan.slice(0, 500)}`,
    `**อีเมลบนเว็บ:** ${application.webEmail ?? "-"}`,
    roleGiven
      ? "✅ ให้ยศ ตัวแทน ระดับ 1 แล้ว"
      : `⚠️ ให้ยศไม่สำเร็จ: ${roleError ?? "unknown"} (เช็กว่ายศบอตอยู่สูงกว่ายศตัวแทน และมีสิทธิ์ Manage Roles)`
  ];
  if (application.webEmail && shopUrl) {
    lines.push(`-# เปิดราคาตัวแทนบนเว็บ: ${shopUrl}/backend/users → ค้นหาอีเมล → ตั้งระดับเป็น RESELLER`);
  }

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${IDS.promotePrefix}${user.id}:2`)
      .setLabel("เลื่อนเป็นระดับ 2")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`${IDS.promotePrefix}${user.id}:3`)
      .setLabel("เลื่อนเป็นระดับ 3")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`${IDS.revokePrefix}${user.id}`)
      .setLabel("ปลดตัวแทน")
      .setStyle(ButtonStyle.Danger)
  );

  return v2(textContainer(lines.join("\n")).addActionRowComponents(row));
}

async function replyEphemeral(interaction, content) {
  if (interaction.deferred || interaction.replied) {
    // A deferred reply is a plain message; keep it plain instead of switching to Components V2.
    await interaction.editReply({ content: content.slice(0, 2000), allowedMentions: { parse: [] } });
  } else {
    await interaction.reply(v2(textContainer(content), { ephemeral: true }));
  }
}

async function handleApplyButton(interaction, { config }) {
  if (!interaction.inGuild()) {
    await replyEphemeral(interaction, "ใช้ได้ในเซิร์ฟเวอร์เท่านั้น");
    return;
  }

  const level = resellerLevel(interaction.member, config.reseller.roleIds);
  if (level > 0) {
    await replyEphemeral(
      interaction,
      `คุณเป็น **ตัวแทน ระดับ ${level}** อยู่แล้ว 🎉 ดูเรทได้ที่ ${channelMention(config.reseller.ratesChannelId, "ห้องเรทตัวแทน")}`
    );
    return;
  }

  try {
    await interaction.showModal(buildApplyModal());
  } catch (error) {
    // Older clients/API may reject the checkbox component; retry with a text confirmation.
    console.warn("Checkbox modal rejected, using text fallback:", error.message);
    await interaction.showModal(buildApplyModal({ checkbox: false }));
  }
}

async function handleApplySubmit(interaction, { config, store, client }) {
  if (!interaction.inGuild()) return;

  const { application, errors } = readModalApplication(interaction.fields);
  if (errors.length) {
    await replyEphemeral(interaction, `สมัครไม่สำเร็จ:\n- ${errors.join("\n- ")}\n\nกดปุ่มสมัครอีกครั้งเพื่อแก้ไขได้เลย`);
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const r = config.reseller;
  const member = await interaction.guild.members.fetch(interaction.user.id);
  const level = resellerLevel(member, r.roleIds);
  if (level > 0) {
    await replyEphemeral(interaction, `คุณเป็น **ตัวแทน ระดับ ${level}** อยู่แล้ว 🎉`);
    return;
  }

  const roleId = r.roleIds[0];
  let roleGiven = false;
  let roleError = null;
  try {
    await member.roles.add(roleId, `สมัครตัวแทนผ่านบอต (${application.shopName})`);
    roleGiven = true;
  } catch (error) {
    roleError = error.message;
    console.error("Failed to give reseller role:", error);
  }

  const applicationId = store.addResellerApplication({
    guildId: interaction.guildId,
    userId: interaction.user.id,
    userTag: interaction.user.tag ?? interaction.user.username,
    ...application,
    status: roleGiven ? "approved" : "role_failed",
    roleId: roleGiven ? roleId : null
  });

  if (roleGiven) {
    const chat = await fetchTextChannel(client, r.chatChannelId);
    await chat?.send(welcomeMessage(config, interaction.user.id)).catch((error) => {
      console.error("Failed to post reseller welcome:", error.message);
    });
  }

  const log = await fetchTextChannel(client, r.logChannelId);
  await log
    ?.send(adminLogMessage(config, { applicationId, user: interaction.user, application, roleGiven, roleError }))
    .catch((error) => console.error("Failed to post reseller log:", error.message));

  if (roleGiven) {
    await replyEphemeral(
      interaction,
      [
        "## สมัครสำเร็จ 🎉",
        "คุณได้รับยศ **ตัวแทน ระดับ 1** แล้ว",
        `บอตแท็กคุณไว้ที่ ${channelMention(r.chatChannelId, "ห้องแชทตัวแทน")} อ่านวิธีการที่ ${channelMention(r.guideChannelId, "ห้องวิธีการเป็นตัวแทน")} ก่อนเริ่มขายนะ`
      ].join("\n")
    );
  } else {
    await replyEphemeral(
      interaction,
      "รับใบสมัครแล้ว แต่บอตให้ยศอัตโนมัติไม่สำเร็จ แอดมินจะตรวจสอบและให้ยศให้เร็วที่สุด"
    );
  }
}

async function setResellerLevel(member, roleIds, level, reason) {
  const keep = level > 0 ? roleIds[level - 1] : null;
  const remove = roleIds.filter((id) => id !== keep && member.roles.cache.has(id));
  if (remove.length) await member.roles.remove(remove, reason);
  if (keep && !member.roles.cache.has(keep)) await member.roles.add(keep, reason);
}

async function handleAdminButton(interaction, { config, store }) {
  if (!interaction.inGuild()) return;
  if (!isAdmin({ member: interaction.member, memberPermissions: interaction.memberPermissions })) {
    await replyEphemeral(interaction, "ปุ่มนี้สำหรับแอดมินเท่านั้น");
    return;
  }

  const r = config.reseller;
  const isRevoke = interaction.customId.startsWith(IDS.revokePrefix);
  const [userId, levelText] = interaction.customId
    .slice((isRevoke ? IDS.revokePrefix : IDS.promotePrefix).length)
    .split(":");
  const level = isRevoke ? 0 : Number(levelText);
  if (!/^\d+$/.test(userId) || (!isRevoke && !(level >= 1 && level <= r.roleIds.length))) {
    await replyEphemeral(interaction, "ปุ่มนี้ไม่ถูกต้อง");
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  let member;
  try {
    member = await interaction.guild.members.fetch(userId);
  } catch {
    await replyEphemeral(interaction, "ไม่พบสมาชิกคนนี้ในเซิร์ฟเวอร์แล้ว");
    return;
  }

  const reason = `${isRevoke ? "ปลดตัวแทน" : `เลื่อนเป็นตัวแทนระดับ ${level}`} โดย ${interaction.user.tag ?? interaction.user.id}`;
  try {
    await setResellerLevel(member, r.roleIds, level, reason);
  } catch (error) {
    await replyEphemeral(interaction, `เปลี่ยนยศไม่สำเร็จ: ${error.message}`);
    return;
  }

  const latest = store.getLatestResellerApplication(interaction.guildId, userId);
  if (latest) {
    store.updateResellerApplication(latest.id, {
      status: isRevoke ? "revoked" : `level_${level}`,
      roleId: isRevoke ? null : r.roleIds[level - 1],
      handledBy: interaction.user.id
    });
  }

  const summary = isRevoke
    ? `🚫 <@${userId}> ถูกปลดจากการเป็นตัวแทนโดย <@${interaction.user.id}>`
    : `⬆️ <@${userId}> เลื่อนเป็น **ตัวแทน ระดับ ${level}** โดย <@${interaction.user.id}>`;
  await interaction.channel?.send({ content: summary, allowedMentions: { parse: [] } }).catch(() => {});
  await replyEphemeral(interaction, "เรียบร้อย ✅");
}

// Returns true when the interaction belonged to this feature.
async function handleInteraction(interaction, deps) {
  if (!deps.config.reseller.enabled) return false;

  try {
    if (interaction.isButton() && interaction.customId === IDS.apply) {
      await handleApplyButton(interaction, deps);
      return true;
    }
    if (interaction.isModalSubmit() && interaction.customId === IDS.modal) {
      await handleApplySubmit(interaction, deps);
      return true;
    }
    if (
      interaction.isButton() &&
      (interaction.customId.startsWith(IDS.promotePrefix) || interaction.customId.startsWith(IDS.revokePrefix))
    ) {
      await handleAdminButton(interaction, deps);
      return true;
    }
  } catch (error) {
    console.error("Reseller interaction failed:", error);
    await replyEphemeral(interaction, "เกิดข้อผิดพลาด ลองใหม่อีกครั้ง หรือแจ้งแอดมิน").catch(() => {});
    return true;
  }

  return false;
}

// Auto-reply under "อยากเป็นตัวแทน" posts in the apply channel with the sign-up button.
async function handleMessage(message, { config }) {
  const r = config.reseller;
  if (!r.enabled || !r.autoReplyInApplyChannel || !r.applyChannelId) return false;
  if (message.channelId !== r.applyChannelId || message.author.bot || !message.guild) return false;

  const member = message.member;
  if (resellerLevel(member, r.roleIds) > 0) return false;
  if (isAdmin({ member, memberPermissions: member?.permissions })) return false;

  const now = Date.now();
  const last = autoReplyCooldown.get(message.author.id) ?? 0;
  if (now - last < AUTO_REPLY_COOLDOWN_MS) return false;
  autoReplyCooldown.set(message.author.id, now);

  const content = [
    "สนใจเป็นตัวแทน กดปุ่มด้านล่างเพื่อกรอกฟอร์มได้เลย ได้ยศทันทีไม่ต้องรอแอดมิน ✨",
    `-# ถ้าต้องการสอบถามหรือสั่งซื้อสินค้า กดตั๋วที่ ${channelMention(r.ticketChannelId, "ห้องกดตั๋ว")}`
  ].join("\n");
  await message.reply(v2(textContainer(content).addActionRowComponents(applyButtonRow()))).catch((error) => {
    console.error("Failed to auto-reply in reseller channel:", error.message);
  });
  return true;
}

// Posts or updates the reseller price list using the backend's reseller prices.
async function publishRateCard({ client, config, store, channelId }) {
  const targetId = channelId || config.reseller.ratesChannelId;
  if (!targetId) throw new Error("ยังไม่ได้ตั้งค่าห้องเรทตัวแทน (RESELLER_RATES_CHANNEL_ID)");

  const products = await fetchResellerProducts(config.seluna);
  const texts = buildRateCardTexts(products, { shopUrl: config.seluna.shopUrl });
  const channel = await fetchTextChannel(client, targetId);
  if (!channel) throw new Error("บอตเข้าถึงห้องเรทตัวแทนไม่ได้ เช็กสิทธิ์ View Channel / Send Messages");

  const previous = store.getBotMessage(RATE_CARD_KEY);
  const previousIds = previous?.channelId === targetId ? previous.messageIds : [];
  const messageIds = [];

  for (let index = 0; index < texts.length; index += 1) {
    const payload = v2(textContainer(texts[index]));
    const existingId = previousIds[index];
    let sent = null;
    if (existingId) {
      sent = await channel.messages
        .edit(existingId, { components: payload.components, allowedMentions: payload.allowedMentions })
        .catch(() => null);
    }
    if (!sent) sent = await channel.send(payload);
    messageIds.push(sent.id);
  }

  for (const staleId of previousIds.slice(texts.length)) {
    await channel.messages.delete(staleId).catch(() => {});
  }
  if (previous && previous.channelId !== targetId) {
    const oldChannel = await fetchTextChannel(client, previous.channelId);
    for (const staleId of previous.messageIds) {
      await oldChannel?.messages.delete(staleId).catch(() => {});
    }
  }

  store.setBotMessage(RATE_CARD_KEY, targetId, messageIds);
  return { productCount: products.length, messageCount: messageIds.length, channelId: targetId };
}

module.exports = {
  IDS,
  applyButtonRow,
  applyPanelText,
  buildApplyModal,
  handleInteraction,
  handleMessage,
  parseApplication,
  publishRateCard,
  readModalApplication,
  resellerLevel
};
