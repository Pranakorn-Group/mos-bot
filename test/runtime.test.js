const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { GatewayIntentBits } = require("discord.js");
const { createBots, startBots } = require("../src/runtime");
const { PrefixStore } = require("../src/storage/prefix-store");

// No Discord connection: a fake client only records the token it was given.
function fakeClientClass(failTokens = []) {
  const created = [];
  class FakeClient extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      created.push(this);
    }
    async login(token) {
      this.loginToken = token;
      if (failTokens.includes(token)) throw new Error("An invalid token was provided.");
      return token;
    }
  }
  return { FakeClient, created };
}

function config(tokens) {
  return {
    discordTokens: tokens,
    discordToken: tokens[0],
    ownerId: "1",
    defaultPrefix: ".",
    syncCommandsOnStartup: false,
    enablePrefixCommands: true,
    reseller: { enabled: false },
    orderAlert: {},
    slip: { appKey: () => null }
  };
}

const store = () => new PrefixStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mos-bot-rt-")), "bot.sqlite"), ".");

test("one token starts only the shop bot, as before", async () => {
  const { FakeClient, created } = fakeClientClass();
  const { bots } = createBots({ config: config(["tokenA"]), store: store(), ClientClass: FakeClient });
  assert.deepEqual(bots.map((b) => b.name), ["shop"]);
  const result = await startBots(bots);
  assert.deepEqual(result, { started: ["shop"], failed: [] });
  assert.deepEqual(created.map((c) => c.loginToken), ["tokenA"]);
  assert.ok(bots[0].registry.resolve("pay"), "existing commands are still there");
  assert.ok(bots[0].registry.resolve("reseller-panel"));
});

test("two tokens start the shop bot and the support bot from one process", async () => {
  const { FakeClient, created } = fakeClientClass();
  const { bots } = createBots({ config: config(["tokenA", "tokenB"]), store: store(), ClientClass: FakeClient });
  assert.deepEqual(bots.map((b) => b.name), ["shop", "support"]);
  await startBots(bots);
  assert.deepEqual(created.map((c) => c.loginToken), ["tokenA", "tokenB"]);
  const supportIntents = created[1].options.intents;
  assert.ok(supportIntents.includes(GatewayIntentBits.GuildMembers));
  assert.ok(supportIntents.includes(GatewayIntentBits.MessageContent));
  assert.equal(bots[1].registry.resolve("pay"), undefined, "support bot has no shop commands");
  assert.ok(bots[1].registry.resolve("feature"));
});

test("one bot failing to log in does not stop the other", async () => {
  const { FakeClient } = fakeClientClass(["tokenA"]);
  const { bots } = createBots({ config: config(["tokenA", "tokenB"]), store: store(), ClientClass: FakeClient });
  assert.deepEqual(await startBots(bots), { started: ["support"], failed: ["shop"] });
});

test("startup fails only when no bot can log in", async () => {
  const { FakeClient } = fakeClientClass(["tokenA", "tokenB"]);
  const { bots } = createBots({ config: config(["tokenA", "tokenB"]), store: store(), ClientClass: FakeClient });
  await assert.rejects(startBots(bots), /No bot could log in/);
});

test("DISCORD_TOKEN accepts one token or a comma pair", () => {
  process.env.OWNER_ID = "123";
  delete require.cache[require.resolve("../src/config")];
  const { loadConfig } = require("../src/config");
  process.env.DISCORD_TOKEN = "only";
  assert.deepEqual(loadConfig().discordTokens, ["only"]);
  process.env.DISCORD_TOKEN = " first , second ";
  const both = loadConfig();
  assert.deepEqual(both.discordTokens, ["first", "second"]);
  assert.equal(both.discordToken, "first");
});

test("DISCORD_TOKEN_1 and DISCORD_TOKEN_2 work as separate variables", () => {
  process.env.OWNER_ID = "123";
  delete require.cache[require.resolve("../src/config")];
  const { loadConfig } = require("../src/config");
  try {
    process.env.DISCORD_TOKEN = "shopA";
    process.env.DISCORD_TOKEN_2 = " supportB ";
    assert.deepEqual(loadConfig().discordTokens, ["shopA", "supportB"]);
    delete process.env.DISCORD_TOKEN;
    process.env.DISCORD_TOKEN_1 = "shopC";
    assert.deepEqual(loadConfig().discordTokens, ["shopC", "supportB"]);
    process.env.DISCORD_TOKEN_2 = "";
    assert.deepEqual(loadConfig().discordTokens, ["shopC"]);
    delete process.env.DISCORD_TOKEN_1;
    assert.throws(() => loadConfig(), /DISCORD_TOKEN/);
  } finally {
    delete process.env.DISCORD_TOKEN_1;
    delete process.env.DISCORD_TOKEN_2;
    process.env.DISCORD_TOKEN = "only";
  }
});
