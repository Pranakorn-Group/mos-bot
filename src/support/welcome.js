// Join/leave messages (replaces Koya). Off until /feature name:welcome state:on.
const { Events } = require("discord.js");
const { TEXT, ownerVars, render } = require("../messages");

const DEFAULT_CHANNEL = "997090739488051200";

function joinText(member, vars = {}) {
  return render(TEXT.join, { ...vars, user: `<@${member.id}>`, count: member.guild.memberCount.toLocaleString("th-TH") });
}

/** A member who left cannot be mentioned, so the username is used. */
function leaveText(member) {
  const username = member.user?.username || member.displayName || "สมาชิก";
  return render(TEXT.leave, { username });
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
    post(member, store, joinText(member, ownerVars(store)), true).catch((error) => console.error("Welcome failed:", error.message));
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
