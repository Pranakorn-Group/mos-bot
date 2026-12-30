const path = require("node:path");
const { ActivityType, Client, Events, GatewayIntentBits } = require("discord.js");
const { createRegistry } = require("../commands/registry");
const { executeCommand } = require("../commands/execute");
const { syncCommands } = require("../sync-commands");

const features = [];
for (const name of ["tickets", "welcome", "levels", "roles"]) {
  try {
    features.push(require(`./${name}`));
  } catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
  }
}

/**
 * "P5 SHOP Support" (second token): tickets, level-up, join/leave and the member role button.
 * Slash commands only. Every feature is OFF until an admin runs /feature.
 */
function createSupportBot({ config, store, token, ClientClass = Client, shopBot = null }) {
  const registry = createRegistry(path.join(__dirname, "commands"));
  const client = new ClientClass({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.GuildMembers, // privileged: join/leave
      GatewayIntentBits.MessageContent // privileged: ticket transcripts
    ]
  });
  const deps = { config, store, client, shopBot };

  client.on(Events.ClientReady, async (readyClient) => {
    console.log(`Support bot logged in as ${readyClient.user.tag}`);
    readyClient.user.setActivity("P5 SHOP Support", { type: ActivityType.Watching });
    if (config.syncCommandsOnStartup) {
      try {
        const result = await syncCommands({ client: readyClient, config, registry, token });
        console.log(`Support bot synchronized ${result.count} slash commands (${result.scope}).`);
      } catch (error) {
        console.error("Slash command sync failed (support bot):", error.message);
      }
    }
  });

  client.on(Events.Error, (error) => console.error("Support bot client error:", error));

  for (const feature of features) {
    feature.attach?.(client, deps);
  }

  client.on(Events.InteractionCreate, async (interaction) => {
    try {
      if (!interaction.isChatInputCommand()) {
        for (const feature of features) {
          if (await feature.handleInteraction?.(interaction, deps)) return;
        }
        return;
      }
      const command = registry.resolve(interaction.commandName);
      if (!command) return;
      await executeCommand(command, {
        type: "slash",
        client,
        config,
        store,
        shopBot,
        guildId: interaction.guildId,
        interaction,
        options: interaction.options,
        member: interaction.member,
        memberPermissions: interaction.memberPermissions,
        user: interaction.user
      });
    } catch (error) {
      console.error("Support bot interaction failed:", error);
    }
  });

  return {
    name: "support",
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

module.exports = {
  createSupportBot
};
