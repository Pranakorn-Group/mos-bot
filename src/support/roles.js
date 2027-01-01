// One "รับยศสมาชิก" button. The role is picked by an admin with /role-panel and is never a role
// that carries staff powers. Off until /feature name:roles state:on.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, PermissionFlagsBits } = require("discord.js");
const { BUTTON, TEXT, render } = require("../messages");

const BUTTON_ID = "p5r:member";
const SETTING = "member_role";

// A role with any of these is refused: a member button must never hand out staff powers.
const STAFF_POWERS = [
  "Administrator",
  "ManageGuild",
  "ManageRoles",
  "ManageChannels",
  "ManageMessages",
  "ManageWebhooks",
  "ManageNicknames",
  "ManageGuildExpressions",
  "ManageEvents",
  "ManageThreads",
  "KickMembers",
  "BanMembers",
  "ModerateMembers",
  "MentionEveryone",
  "ViewAuditLog",
  "ViewGuildInsights",
  "MuteMembers",
  "DeafenMembers",
  "MoveMembers"
].filter((name) => PermissionFlagsBits[name] != null);

/** Why this role cannot be the member role, or null when it is safe. */
function unsafeReason(role, botMember) {
  if (!role) return "ไม่พบยศนี้";
  if (role.id === role.guild?.id) return "ใช้ @everyone ไม่ได้";
  if (role.managed) return "ยศนี้เป็นของบอทหรือระบบอื่น";
  const powers = STAFF_POWERS.filter((name) => role.permissions?.has?.(PermissionFlagsBits[name], false));
  if (powers.length) return `ยศนี้มีสิทธิ์แอดมิน (${powers.join(", ")})`;
  const top = botMember?.roles?.highest;
  if (!top || role.comparePositionTo?.(top) >= 0) return "ยศนี้อยู่สูงกว่าหรือเท่ากับยศของบอท ย้ายยศบอทขึ้นก่อน";
  return null;
}

function panelPayload() {
  return {
    content: render(TEXT.rolePanel),
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(BUTTON_ID)
          .setLabel(BUTTON.member.label)
          .setEmoji(BUTTON.member.emoji)
          .setStyle(ButtonStyle.Primary)
      )
    ],
    allowedMentions: { parse: [] }
  };
}

async function handleInteraction(interaction, { store }) {
  if (!interaction.isButton?.() || interaction.customId !== BUTTON_ID) return false;
  const answer = (content) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  if (!interaction.guild || !store.data.isEnabled("roles")) {
    await answer("ปุ่มนี้ยังไม่เปิดใช้งานครับ");
    return true;
  }
  const roleId = store.data.getSetting(SETTING);
  const role = roleId ? await interaction.guild.roles.fetch(roleId).catch(() => null) : null;
  // Checked again on every click, in case someone gave the role more powers later.
  const unsafe = unsafeReason(role, interaction.guild.members.me);
  if (unsafe) {
    console.error("Member role refused:", unsafe);
    await answer("ตอนนี้รับยศไม่ได้ครับ แจ้งแอดมินได้เลย");
    return true;
  }
  const member = interaction.member;
  if (member.roles.cache.has(role.id)) {
    await answer(TEXT.roleAlready);
    return true;
  }
  await member.roles.add(role, "รับยศสมาชิกจากปุ่ม");
  await answer(TEXT.roleGiven);
  return true;
}

module.exports = {
  BUTTON_ID,
  SETTING,
  handleInteraction,
  panelPayload,
  unsafeReason
};
