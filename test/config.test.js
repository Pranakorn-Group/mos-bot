const test = require("node:test");
const assert = require("node:assert/strict");

test("loadConfig reads values from environment", async () => {
  process.env.DISCORD_TOKEN = "abc";
  process.env.OWNER_ID = "123";
  process.env.DEFAULT_PREFIX = "!";
  process.env.DATABASE_PATH = "./tmp/test.sqlite";
  process.env.SYNC_COMMANDS_ON_STARTUP = "false";

  delete require.cache[require.resolve("../src/config")];
  const { loadConfig } = require("../src/config");
  const config = loadConfig();

  assert.equal(config.discordToken, "abc");
  assert.equal(config.ownerId, "123");
  assert.equal(config.defaultPrefix, "!");
  assert.equal(config.databasePath, "./tmp/test.sqlite");
  assert.equal(config.syncCommandsOnStartup, false);
});

test("ticket links have defaults and accept only http(s) overrides", () => {
  const { loadLinks } = require("../src/config");
  const saved = { ...process.env };
  try {
    delete process.env.SHOP_WEB_URL;
    delete process.env.SHOP_TOPUP_URL;
    delete process.env.SELUNA_WEB_RENTAL_URL;
    assert.deepEqual(loadLinks(), {
      shopUrl: "https://p5shop.in.th",
      topupUrl: "https://p5shop.in.th/topup",
      webRentalUrl: "https://seluna.cloud"
    });

    process.env.SHOP_WEB_URL = "https://shop.example.test/";
    process.env.SELUNA_WEB_RENTAL_URL = "javascript:alert(1)";
    process.env.SHOP_TOPUP_URL = "";
    const links = loadLinks();
    assert.equal(links.shopUrl, "https://shop.example.test");
    assert.equal(links.topupUrl, "https://shop.example.test/topup");
    assert.equal(links.webRentalUrl, "https://seluna.cloud", "a bad URL keeps the default");
  } finally {
    for (const key of ["SHOP_WEB_URL", "SHOP_TOPUP_URL", "SELUNA_WEB_RENTAL_URL"]) {
      if (key in saved) process.env[key] = saved[key];
      else delete process.env[key];
    }
  }
});
