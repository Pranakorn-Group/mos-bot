const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { ShopData } = require("./shop-data");

class PrefixStore {
  constructor(filename, defaultPrefix) {
    this.filename = path.resolve(filename);
    this.defaultPrefix = defaultPrefix;

    fs.mkdirSync(path.dirname(this.filename), { recursive: true });

    this.db = new DatabaseSync(this.filename);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS guild_prefixes (
        guild_id TEXT PRIMARY KEY,
        prefix TEXT NOT NULL
      )
    `);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS command_images (
        command_name TEXT PRIMARY KEY,
        object_key TEXT NOT NULL,
        public_url TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS reseller_applications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        user_tag TEXT,
        shop_name TEXT NOT NULL,
        contact TEXT NOT NULL,
        sales_plan TEXT NOT NULL,
        web_email TEXT,
        status TEXT NOT NULL,
        role_id TEXT,
        handled_by TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS reseller_applications_user
      ON reseller_applications (guild_id, user_id)
    `);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS bot_messages (
        message_key TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        message_ids TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    this.data = new ShopData(this.db);

    this.selectStatement = this.db.prepare(
      "SELECT prefix FROM guild_prefixes WHERE guild_id = ?"
    );
    this.upsertStatement = this.db.prepare(`
      INSERT INTO guild_prefixes (guild_id, prefix)
      VALUES (?, ?)
      ON CONFLICT(guild_id) DO UPDATE SET prefix = excluded.prefix
    `);
  }

  getPrefix(guildId) {
    if (!guildId) {
      return this.defaultPrefix;
    }

    const row = this.selectStatement.get(String(guildId));
    return row?.prefix || this.defaultPrefix;
  }

  setPrefix(guildId, prefix) {
    this.upsertStatement.run(String(guildId), prefix);
    return prefix;
  }

  getCommandImage(commandName) {
    const row = this.db
      .prepare("SELECT object_key, public_url FROM command_images WHERE command_name = ?")
      .get(String(commandName));
    return row ? { objectKey: row.object_key, url: row.public_url } : null;
  }

  setCommandImage(commandName, objectKey, publicUrl) {
    this.db.prepare(`
      INSERT INTO command_images (command_name, object_key, public_url)
      VALUES (?, ?, ?)
      ON CONFLICT(command_name) DO UPDATE SET
        object_key = excluded.object_key,
        public_url = excluded.public_url,
        updated_at = CURRENT_TIMESTAMP
    `).run(String(commandName), String(objectKey), String(publicUrl));
  }

  addResellerApplication(application) {
    const result = this.db.prepare(`
      INSERT INTO reseller_applications
        (guild_id, user_id, user_tag, shop_name, contact, sales_plan, web_email, status, role_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      String(application.guildId),
      String(application.userId),
      application.userTag ?? null,
      application.shopName,
      application.contact,
      application.salesPlan,
      application.webEmail ?? null,
      application.status,
      application.roleId ?? null
    );
    return Number(result.lastInsertRowid);
  }

  getLatestResellerApplication(guildId, userId) {
    return this.db.prepare(`
      SELECT * FROM reseller_applications
      WHERE guild_id = ? AND user_id = ?
      ORDER BY id DESC LIMIT 1
    `).get(String(guildId), String(userId)) ?? null;
  }

  updateResellerApplication(id, { status, roleId, handledBy }) {
    this.db.prepare(`
      UPDATE reseller_applications
      SET status = COALESCE(?, status),
          role_id = COALESCE(?, role_id),
          handled_by = COALESCE(?, handled_by),
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(status ?? null, roleId ?? null, handledBy ?? null, Number(id));
  }

  getBotMessage(key) {
    const row = this.db
      .prepare("SELECT channel_id, message_ids FROM bot_messages WHERE message_key = ?")
      .get(String(key));
    if (!row) {
      return null;
    }

    let messageIds = [];
    try {
      messageIds = JSON.parse(row.message_ids);
    } catch {
      messageIds = [];
    }
    return { channelId: row.channel_id, messageIds: Array.isArray(messageIds) ? messageIds : [] };
  }

  setBotMessage(key, channelId, messageIds) {
    this.db.prepare(`
      INSERT INTO bot_messages (message_key, channel_id, message_ids)
      VALUES (?, ?, ?)
      ON CONFLICT(message_key) DO UPDATE SET
        channel_id = excluded.channel_id,
        message_ids = excluded.message_ids,
        updated_at = CURRENT_TIMESTAMP
    `).run(String(key), String(channelId), JSON.stringify(messageIds));
  }
}

module.exports = {
  PrefixStore
};
