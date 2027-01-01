const path = require("node:path");
const {
  ActivityType,
  Client,
  Events,
  GatewayIntentBits
} = require("discord.js");
const { loadConfig } = require("./config");
const { PrefixStore } = require("./storage/prefix-store");
const { createRegistry } = require("./commands/registry");
const { executeCommand } = require("./commands/execute");
const { syncCommands } = require("./sync-commands");
const reseller = require("./features/reseller");
const orderAlert = require("./features/order-alert");
const {
  announceStuck,
  createSlipChecker,
  createSlipHandler,
  handleRetryInteraction
} = require("./features/slips/check");
const { createVerifier } = require("./features/slips/pranakorn");

function createPrefixContext({ message, args, config, store, client }) {
  return {
    type: "prefix",
    client,
    config,
    store,
    guildId: message.guild?.id || null,
    message,
    args,
    rawArgsText: args.join(" "),
    member: message.member,
    memberPermissions: message.member?.permissions,
    user: message.author
  };
}

function createSlashContext({ interaction, config, store, client }) {
  return {
    type: "slash",
    client,
    config,
    store,
    guildId: interaction.guildId,
    interaction: interaction,
    options: interaction.options,
    member: interaction.member,
    memberPermissions: interaction.memberPermissions,
    user: interaction.user
  };
}

/**
 * The shop bot (first token): every command and feature it had before, plus the slip check,
 * which stays silent until an admin switches it on.
 */
function createShopBot({
  config = loadConfig(),
  store = new PrefixStore(config.databasePath, config.defaultPrefix),
  token = config.discordToken,
  ClientClass = Client,
  verify = createVerifier(config.slip || {})
} = {}) {
  // Original commands plus the new slip/total admin commands (kept in their own folder).
  const registry = createRegistry([
    path.join(__dirname, "commands"),
    path.join(__dirname, "shop-commands")
  ]);
  const slipChecker = createSlipChecker({ store, verify });
  const slipHandler = createSlipHandler({ store, checker: slipChecker });
  const intents = [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages
  ];

  if (config.enablePrefixCommands) {
    intents.push(GatewayIntentBits.MessageContent);
  }

  const client = new ClientClass({
    intents
  });

  client.on(Events.ClientReady, async (readyClient) => {
    console.log(`Logged in as ${readyClient.user.tag}`);
    readyClient.user.setStatus("idle");
    readyClient.user.setActivity("P5 Shop", { type: ActivityType.Watching });

    // Slip checks left half-done by a crash or redeploy get one admin notice with a retry button.
    const sweep = () => announceStuck({ client: readyClient, store, checker: slipChecker })
      .catch((error) => console.error("Stuck slip sweep failed:", error.message));
    sweep();
    setInterval(sweep, 60_000).unref?.();

    if (config.syncCommandsOnStartup) {
      try {
        const result = await syncCommands({ client: readyClient, config, registry, token });
        console.log(
          `Synchronized ${result.count} slash commands (${result.scope}).`
        );
      } catch (error) {
        // Logged, not thrown: a failed sync must not take the other bot down.
        console.error("Slash command sync failed (shop bot):", error.message);
      }
    }
  });

  client.on(Events.Error, (error) => {
    console.error("Discord client error:", error);
  });

  client.on(Events.MessageCreate, async (message) => {
    // Webhook alerts are posted by bots, so check them before the bot filter.
    if (await orderAlert.handleMessage(message, { config })) {
      return;
    }

    if (message.author.bot || !message.guild) {
      return;
    }

    if (await slipHandler(message).catch((error) => {
      console.error("Slip handler failed:", error);
      return false;
    })) {
      return;
    }

    if (await reseller.handleMessage(message, { config, store, client })) {
      return;
    }

    const prefix = store.getPrefix(message.guild.id);
    if (!message.content.startsWith(prefix)) {
      return;
    }

    const content = message.content.slice(prefix.length).trim();
    if (!content) {
      return;
    }

    const args = content.split(/\s+/);
    const commandName = args.shift()?.toLowerCase();
    if (!commandName) {
      return;
    }

    const command = registry.resolve(commandName);
    if (!command) {
      return;
    }

    const context = createPrefixContext({
      message,
      args,
      config,
      store,
      client
    });
    await executeCommand(command, context);
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) {
      try {
        if (await handleRetryInteraction(interaction, { store, checker: slipChecker })) return;
      } catch (error) {
        console.error("Slip retry failed:", error);
        return;
      }
      await reseller.handleInteraction(interaction, { config, store, client });
      return;
    }

    const command = registry.resolve(interaction.commandName);
    if (!command) {
      return;
    }

    const context = createSlashContext({
      interaction,
      config,
      store,
      client
    });
    await executeCommand(command, context);
  });

  return {
    name: "shop",
    client,
    config,
    store,
    registry,
    start() {
      return client.login(token);
    },
    syncCommands() {
      return syncCommands({ client, config, registry, token });
    }
  };
}

// Kept for scripts/sync-commands.js and older callers: the shop bot alone.
function createBot(options) {
  return createShopBot(options);
}

module.exports = {
  createBot,
  createContexts: { createPrefixContext, createSlashContext },
  createShopBot
};
