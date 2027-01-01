const { Client } = require("discord.js");
const { loadConfig } = require("./config");
const { PrefixStore } = require("./storage/prefix-store");
const { createShopBot } = require("./bot");
const { createSupportBot } = require("./support/bot");

/**
 * One process, one SQLite file, up to two bots:
 *   DISCORD_TOKEN (or DISCORD_TOKEN_1) only    -> shop bot only (same as before)
 *   plus DISCORD_TOKEN_2, or "shop,support"  -> shop bot + P5 SHOP Support bot
 */
function createBots({ config = loadConfig(), store, ClientClass = Client, verify } = {}) {
  const sharedStore = store || new PrefixStore(config.databasePath, config.defaultPrefix);
  const [shopToken, supportToken, ...extra] = config.discordTokens || [config.discordToken];
  if (extra.length) console.warn(`DISCORD_TOKEN has ${extra.length} extra token(s); only the first two are used.`);

  const shop = createShopBot({ config, store: sharedStore, token: shopToken, ClientClass, ...(verify ? { verify } : {}) });
  const bots = [shop];
  if (supportToken) {
    bots.push(createSupportBot({ config, store: sharedStore, token: supportToken, ClientClass, shopBot: shop }));
  }
  return { bots, store: sharedStore };
}

/** Logs in every bot independently. One failing login never stops the other. */
async function startBots(bots) {
  const results = await Promise.allSettled(bots.map((bot) => bot.start()));
  const started = [];
  const failed = [];
  results.forEach((result, index) => {
    const bot = bots[index];
    if (result.status === "fulfilled") {
      started.push(bot.name);
    } else {
      failed.push(bot.name);
      console.error(`The ${bot.name} bot could not log in:`, result.reason?.message || result.reason);
    }
  });
  if (!started.length) {
    throw new Error("No bot could log in.");
  }
  return { started, failed };
}

module.exports = {
  createBots,
  startBots
};
