const fs = require("node:fs");
const path = require("node:path");

function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) {
    return;
  }

  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    const separator = line.indexOf("=");
    if (separator === -1) {
      continue;
    }

    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim().replace(/^['"]|['"]$/g, "");
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function parseBoolean(value, defaultValue) {
  if (value == null || value === "") {
    return defaultValue;
  }

  return !["false", "0", "no"].includes(String(value).toLowerCase());
}

function parseIdList(value, defaultValue = []) {
  if (value == null || value.trim() === "") {
    return defaultValue;
  }

  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => /^\d{15,25}$/.test(item));
}

function optionalId(value, defaultValue = null) {
  if (value == null) {
    return defaultValue;
  }

  const trimmed = value.trim();
  // Compose passes unset variables as "", so blank keeps the default; "none" turns it off.
  if (trimmed === "") {
    return defaultValue;
  }
  if (trimmed.toLowerCase() === "none") {
    return null;
  }

  return /^\d{15,25}$/.test(trimmed) ? trimmed : defaultValue;
}

// P5 SHOP defaults; override any of these through environment variables.
const P5_DEFAULTS = {
  resellerRoleIds: ["844077528754946078", "855671907084795906", "855847385283166219"],
  resellerApplyChannelId: "997090751110451290",
  resellerChatChannelId: "997111257863815188",
  resellerRatesChannelId: "997111133376888903",
  resellerGuideChannelId: "1042024000638947374",
  ticketChannelId: "997090825655820358",
  selunaShopUrl: "https://p5shop.seluna.cloud",
  // Public links shown on ticket buttons.
  shopWebUrl: "https://p5shop.in.th",
  shopTopupPath: "/topup",
  webRentalUrl: "https://seluna.cloud",
  // Legacy PromptPay receiver used by /pay and /qrpay until an admin sets `promptpay_id`
  // with /slip-setup. Kept only here; remove it once the setting is saved in production.
  promptpayId: "1102200281061"
};

/** An http(s) URL without a trailing slash, else the default (Discord rejects bad link buttons). */
function optionalUrl(value, defaultValue) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return defaultValue;
  try {
    const url = new URL(trimmed);
    return ["http:", "https:"].includes(url.protocol) ? trimmed.replace(/\/+$/, "") : defaultValue;
  } catch {
    return defaultValue;
  }
}

/** Links for ticket buttons. Every one has a default, so none of these env vars is required. */
function loadLinks() {
  const shopUrl = optionalUrl(process.env.SHOP_WEB_URL, P5_DEFAULTS.shopWebUrl);
  return {
    shopUrl,
    topupUrl: optionalUrl(process.env.SHOP_TOPUP_URL, `${shopUrl}${P5_DEFAULTS.shopTopupPath}`),
    webRentalUrl: optionalUrl(process.env.SELUNA_WEB_RENTAL_URL, P5_DEFAULTS.webRentalUrl)
  };
}

function loadResellerConfig() {
  const roleIds = parseIdList(process.env.RESELLER_ROLE_IDS, P5_DEFAULTS.resellerRoleIds);

  return {
    enabled: parseBoolean(process.env.RESELLER_ENABLED, true),
    // Index 0 = ระดับ 1 (given on sign-up), 1 = ระดับ 2, 2 = ระดับ 3.
    roleIds,
    applyChannelId: optionalId(process.env.RESELLER_APPLY_CHANNEL_ID, P5_DEFAULTS.resellerApplyChannelId),
    chatChannelId: optionalId(process.env.RESELLER_CHAT_CHANNEL_ID, P5_DEFAULTS.resellerChatChannelId),
    ratesChannelId: optionalId(process.env.RESELLER_RATES_CHANNEL_ID, P5_DEFAULTS.resellerRatesChannelId),
    guideChannelId: optionalId(process.env.RESELLER_GUIDE_CHANNEL_ID, P5_DEFAULTS.resellerGuideChannelId),
    ticketChannelId: optionalId(process.env.TICKET_CHANNEL_ID, P5_DEFAULTS.ticketChannelId),
    logChannelId: optionalId(process.env.RESELLER_LOG_CHANNEL_ID, null),
    autoReplyInApplyChannel: parseBoolean(process.env.RESELLER_AUTO_REPLY, true)
  };
}

// DISCORD_TOKEN may hold "shopToken,supportToken". One token runs only the shop bot, as before.
function parseTokens(value) {
  return String(value || "")
    .split(",")
    .map((token) => token.trim())
    .filter(Boolean);
}

// Shop token: DISCORD_TOKEN_1, else DISCORD_TOKEN (first part). Support token: DISCORD_TOKEN_2,
// else the second part of "shopToken,supportToken". No support token runs the shop bot only.
function readTokens() {
  const combined = parseTokens(process.env.DISCORD_TOKEN);
  const shop = process.env.DISCORD_TOKEN_1?.trim() || combined[0];
  const support = process.env.DISCORD_TOKEN_2?.trim() || combined[1];
  if (!shop) {
    throw new Error("Missing required environment variable: DISCORD_TOKEN (or DISCORD_TOKEN_1)");
  }
  return support ? [shop, support] : [shop];
}

// Slip key: env var when the stack passes it, else a file on the data volume (never in the repo).
function readSlipKey(databasePath) {
  const fromEnv = process.env.PRANAKORN_SLIP_APP_KEY?.trim();
  if (fromEnv) return fromEnv;
  const file = process.env.PRANAKORN_SLIP_KEY_FILE?.trim() || path.join(path.dirname(path.resolve(databasePath)), "pranakorn-slip.key");
  try {
    return fs.readFileSync(file, "utf8").trim() || null;
  } catch {
    return null;
  }
}

function loadConfig() {
  loadDotEnv();

  const discordTokens = readTokens();
  const databasePath = process.env.DATABASE_PATH || path.resolve(process.cwd(), "data", "bot.sqlite");

  const selunaShopUrl = (process.env.SELUNA_SHOP_URL || P5_DEFAULTS.selunaShopUrl).replace(/\/+$/, "");

  return {
    reseller: loadResellerConfig(),
    links: loadLinks(),
    seluna: {
      shopUrl: selunaShopUrl,
      resellerClientId: process.env.SELUNA_RESELLER_CLIENT_ID || null,
      resellerClientSecret: process.env.SELUNA_RESELLER_CLIENT_SECRET || null
    },
    orderAlert: {
      channelId: optionalId(process.env.ORDER_ALERT_CHANNEL_ID, null),
      mention: process.env.ORDER_ALERT_MENTION || ""
    },
    discordToken: discordTokens[0],
    discordTokens,
    slip: {
      apiUrl: (process.env.PRANAKORN_SLIP_API_URL || "https://mint.pranakorn.co.th").replace(/\/+$/, ""),
      backupUrl: (process.env.PRANAKORN_SLIP_BACKUP_URL || "https://mint2.pranakorn.co.th").replace(/\/+$/, ""),
      // Read on each check so a key file added later works without a restart.
      appKey: () => readSlipKey(databasePath)
    },
    ownerId: requireEnv("OWNER_ID"),
    defaultPrefix: process.env.DEFAULT_PREFIX || ".",
    databasePath,
    nodeEnv: process.env.NODE_ENV || "development",
    syncCommandsOnStartup: parseBoolean(process.env.SYNC_COMMANDS_ON_STARTUP, true),
    guildId: process.env.DISCORD_GUILD_ID || null,
    enablePrefixCommands: parseBoolean(process.env.ENABLE_PREFIX_COMMANDS, true),
    r2AccountId: process.env.R2_ACCOUNT_ID || null,
    r2AccessKeyId: process.env.R2_ACCESS_KEY_ID || null,
    r2SecretAccessKey: process.env.R2_SECRET_ACCESS_KEY || null,
    r2BucketName: process.env.R2_BUCKET_NAME || null,
    r2PublicUrl: process.env.R2_PUBLIC_URL || null
  };
}

module.exports = {
  P5_DEFAULTS,
  loadConfig,
  loadLinks,
  parseTokens
};
