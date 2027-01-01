// Level-up (replaces MEE6). Uses the same XP curve as MEE6 so old levels can be imported.
// Off until /feature name:levels state:on.
const { Events } = require("discord.js");
const { TEXT, render } = require("../messages");
const { TYPES } = require("./tickets");

const DEFAULT_CHANNEL = "997090748145090622";
const COOLDOWN_MS = 60_000;
const XP_MIN = 15;
const XP_MAX = 25;

/** XP needed to go from level l to l+1. */
const stepXp = (level) => 5 * level * level + 50 * level + 100;

function levelInfo(totalXp) {
  let level = 0;
  let left = Math.max(0, Math.floor(totalXp));
  while (left >= stepXp(level)) {
    left -= stepXp(level);
    level += 1;
  }
  return { level, xpInLevel: left, xpForNext: stepXp(level) };
}

/** Total XP at the start of a level (used by the import). */
function xpForLevel(level) {
  let total = 0;
  for (let l = 0; l < level; l += 1) total += stepXp(l);
  return total;
}

function noXpChannel(channel, store) {
  if (store.data.isBotTicketChannel(channel.id)) return true;
  const parents = [
    store.data.getSetting("ticket_category"),
    ...Object.keys(TYPES).map((type) => store.data.getSetting(`ticket_category:${type}`)),
    ...store.data.getJsonSetting("slip_categories", [])
  ].filter(Boolean);
  const ignored = store.data.getJsonSetting("level_ignore_channels", []);
  return parents.includes(channel.parentId) || ignored.includes(channel.id);
}

function attach(client, { store }, random = Math.random) {
  client.on(Events.MessageCreate, async (message) => {
    try {
      if (!message.guild || message.author?.bot || message.webhookId) return;
      if (!store.data.isEnabled("levels")) return;
      if (noXpChannel(message.channel, store)) return;

      const now = Date.now();
      const row = store.data.getLevelRow(message.guild.id, message.author.id);
      if (row && now - row.last_xp_at < COOLDOWN_MS) return;

      const before = levelInfo(row?.xp || 0).level;
      const gained = XP_MIN + Math.floor(random() * (XP_MAX - XP_MIN + 1));
      const updated = store.data.addXp(message.guild.id, message.author.id, gained, now);
      const after = levelInfo(updated.xp).level;
      if (after <= before) return;

      const channelId = store.data.getSetting("level_channel", DEFAULT_CHANNEL);
      const channel = await message.guild.channels.fetch(channelId).catch(() => null);
      if (!channel?.isTextBased?.()) return;
      await channel.send({
        content: render(TEXT.levelUp, { user: `<@${message.author.id}>`, level: after }),
        allowedMentions: { users: [message.author.id] }
      });
    } catch (error) {
      console.error("Level XP failed:", error.message);
    }
  });
}

module.exports = {
  attach,
  levelInfo,
  xpForLevel
};
