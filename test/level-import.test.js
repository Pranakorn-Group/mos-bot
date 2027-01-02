const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PrefixStore } = require("../src/storage/prefix-store");
const levelImport = require("../src/support/commands/level-import");

// Made-up ids only.
const GUILD = "100000000000000001";

test("level-import defers first, then answers in the deferred reply", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mos-bot-level-import-"));
  const store = new PrefixStore(path.join(dir, "bot.sqlite"), ".");
  const csv = ["discord_id,level", ...Array.from({ length: 3000 }, (_, i) => `${200000000000000000 + i},5`)].join("\n");

  const calls = [];
  t.mock.method(globalThis, "fetch", async () => {
    calls.push("fetch");
    return { ok: true, text: async () => csv };
  });
  const interaction = {
    deferred: false,
    replied: false,
    deferReply: async (payload) => {
      calls.push(["defer", payload.flags]);
      interaction.deferred = true;
    },
    reply: async () => calls.push("reply"),
    followUp: async () => calls.push("followUp")
  };
  const file = { url: "https://cdn.example.test/levels.csv", size: csv.length };
  await levelImport.execute({
    type: "slash",
    interaction,
    guildId: GUILD,
    store,
    options: { get: (name) => (name === "file" ? { attachment: file } : null) }
  });

  assert.deepEqual(calls[0], ["defer", 64], "ephemeral defer before the download");
  assert.equal(calls[1], "fetch");
  assert.deepEqual(calls.slice(2), ["followUp"], "no second reply() on a deferred interaction");
});
