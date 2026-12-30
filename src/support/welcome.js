// Join/leave messages (replaces Koya). Off until /feature name:welcome state:on.
const { Events } = require("discord.js");

const DEFAULT_CHANNEL = "997090739488051200";

function joinText(member) {
  return `ยินดีต้อนรับคุณ <@${member.id}> เข้าสู่ P5 SHOP | ร้านขายของ\nคุณเป็นสมาชิกคนที่ ${member.guild.memberCount.toLocaleString("th-TH")}`;
}

function leaveText(member) {
  const name = member.user?.username || member.displayName || member.id;
  return `ลาก่อนครับคุณ <@${member.id}> (${name}) แล้วพบกันใหม่\nคงเหลือสมาชิก ${member.guild.memberCount.toLocaleString("th-TH")} คน`;
}

async function post(member, store, content, mention) {
  const channelId = store.data.getSetting("welcome_channel", DEFAULT_CHANNEL);
  const channel = await member.guild.channels.fetch(channelId).catch(() => null);
  if (!channel?.isTextBased?.()) return;
  await channel.send({ content, allowedMentions: { users: mention ? [member.id] : [] } });
}

function attach(client, { store }) {
  client.on(Events.GuildMemberAdd, (member) => {
    if (!store.data.isEnabled("welcome") || member.user?.bot) return;
    post(member, store, joinText(member), true).catch((error) => console.error("Welcome failed:", error.message));
  });
  client.on(Events.GuildMemberRemove, (member) => {
    if (!store.data.isEnabled("welcome") || member.user?.bot) return;
    post(member, store, leaveText(member), false).catch((error) => console.error("Goodbye failed:", error.message));
  });
}

module.exports = {
  attach,
  joinText,
  leaveText
};
