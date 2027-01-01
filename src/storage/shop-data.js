// Tables for the slip check, accumulated totals, tickets, levels and feature switches.
// Every feature switch starts OFF, so deploying this code alone changes nothing in the server.

const FEATURES = {
  slip_check: "ตรวจสลิปในทิกเก็ต (บอทร้าน)",
  spend_total: "คำสั่ง /ยอดสะสม สำหรับลูกค้า (บอทร้าน)",
  tickets: "ระบบทิกเก็ต (บอท Support)",
  welcome: "ข้อความต้อนรับ/ลาก่อน (บอท Support)",
  levels: "ระบบเลเวล (บอท Support)",
  roles: "ปุ่มรับยศสมาชิก (บอท Support)"
};

// Slip rows that are done. Rows in any other state ('pending', 'released', 'retry') keep the QR
// text so an admin can check the same slip again; a done row forgets it.
const SLIP_DONE = new Set(["ok", "duplicate", "reject", "review", "wrong_receiver"]);

function nowIso(now = new Date()) {
  return now.toISOString();
}

class ShopData {
  constructor(db) {
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS features (
        name TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 0,
        updated_by TEXT,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS slip_checks (
        qr_hash TEXT PRIMARY KEY,
        guild_id TEXT,
        channel_id TEXT,
        user_id TEXT NOT NULL,
        message_id TEXT,
        status TEXT NOT NULL,
        qr_text TEXT,
        code TEXT,
        trans_ref TEXT,
        amount_satang INTEGER,
        reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS spend_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        amount_satang INTEGER NOT NULL,
        kind TEXT NOT NULL,
        source_ref TEXT UNIQUE,
        reason TEXT,
        created_by TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS spend_ledger_user ON spend_ledger (guild_id, user_id);
      CREATE TABLE IF NOT EXISTS payment_requests (
        channel_id TEXT PRIMARY KEY,
        guild_id TEXT,
        amount_satang INTEGER NOT NULL,
        status TEXT NOT NULL,
        created_by TEXT,
        trans_ref TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tickets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        type TEXT NOT NULL,
        number INTEGER NOT NULL,
        channel_id TEXT UNIQUE,
        status TEXT NOT NULL,
        claimed_by TEXT,
        closed_by TEXT,
        created_at TEXT NOT NULL,
        closed_at TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS tickets_one_open
        ON tickets (guild_id, user_id, type) WHERE status = 'open';
      CREATE TABLE IF NOT EXISTS member_levels (
        guild_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        xp INTEGER NOT NULL DEFAULT 0,
        messages INTEGER NOT NULL DEFAULT 0,
        last_xp_at INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (guild_id, user_id)
      );
    `);
    // Databases made by an earlier build of this branch have no qr_text column yet.
    const columns = db.prepare("PRAGMA table_info(slip_checks)").all().map((c) => c.name);
    if (!columns.includes("qr_text")) db.exec("ALTER TABLE slip_checks ADD COLUMN qr_text TEXT");
  }

  transaction(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  // ---- feature switches ----
  isEnabled(name) {
    const row = this.db.prepare("SELECT enabled FROM features WHERE name = ?").get(String(name));
    return row?.enabled === 1;
  }

  setEnabled(name, enabled, updatedBy = null) {
    if (!FEATURES[name]) throw new Error(`Unknown feature: ${name}`);
    this.db.prepare(`
      INSERT INTO features (name, enabled, updated_by) VALUES (?, ?, ?)
      ON CONFLICT(name) DO UPDATE SET enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP
    `).run(name, enabled ? 1 : 0, updatedBy);
  }

  // ---- settings ----
  getSetting(key, fallback = null) {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(String(key));
    return row ? row.value : fallback;
  }

  getJsonSetting(key, fallback = null) {
    const raw = this.getSetting(key);
    if (raw == null) return fallback;
    try {
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  setSetting(key, value) {
    if (value == null) {
      this.db.prepare("DELETE FROM settings WHERE key = ?").run(String(key));
      return;
    }
    this.db.prepare(`
      INSERT INTO settings (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
    `).run(String(key), typeof value === "string" ? value : JSON.stringify(value));
  }

  // ---- slip checks ----
  /**
   * Claims a QR before any paid API call. Atomic: a second copy of the same slip gets false,
   * even in parallel. A 'released' row (the provider never checked it, so nothing was billed)
   * can be claimed again.
   */
  claimSlip({ qrHash, qrText = null, guildId, channelId, userId, messageId, now = new Date() }) {
    const result = this.db.prepare(`
      INSERT INTO slip_checks (qr_hash, guild_id, channel_id, user_id, message_id, status, qr_text, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)
      ON CONFLICT(qr_hash) DO UPDATE SET status = 'pending', guild_id = excluded.guild_id,
        channel_id = excluded.channel_id, user_id = excluded.user_id, message_id = excluded.message_id,
        qr_text = excluded.qr_text, code = NULL, reason = NULL, updated_at = excluded.updated_at
      WHERE slip_checks.status = 'released'
    `).run(qrHash, guildId ?? null, channelId ?? null, String(userId), messageId ?? null, qrText, nowIso(now), nowIso(now));
    return result.changes === 1;
  }

  /**
   * Admin retry: takes the row back to 'pending' only if it is waiting for a retry, was released,
   * or has been pending since before `staleBefore` (a crash or redeploy mid-check). Atomic, so two
   * clicks cannot both run. The ledger key on the slip reference still stops a double count.
   */
  reclaimSlip(qrHash, { staleBefore, now = new Date() }) {
    const result = this.db.prepare(`
      UPDATE slip_checks SET status = 'pending', updated_at = ?
      WHERE qr_hash = ? AND qr_text IS NOT NULL
        AND (status IN ('retry', 'released') OR (status = 'pending' AND updated_at < ?))
    `).run(nowIso(now), qrHash, nowIso(staleBefore));
    return result.changes === 1;
  }

  /** Marks one pending row as stuck (waiting for an admin). True only for the caller that moved it. */
  markSlipStuck(qrHash, { staleBefore, reason, now = new Date() }) {
    const result = this.db.prepare(`
      UPDATE slip_checks SET status = 'retry', code = 'STUCK', reason = ?, updated_at = ?
      WHERE qr_hash = ? AND status = 'pending' AND updated_at < ? AND qr_text IS NOT NULL
    `).run(reason, nowIso(now), qrHash, nowIso(staleBefore));
    return result.changes === 1;
  }

  stalePendingSlips(staleBefore, limit = 20) {
    return this.db.prepare(
      "SELECT * FROM slip_checks WHERE status = 'pending' AND updated_at < ? ORDER BY updated_at LIMIT ?"
    ).all(nowIso(staleBefore), limit);
  }

  getSlip(qrHash) {
    return this.db.prepare("SELECT * FROM slip_checks WHERE qr_hash = ?").get(qrHash) ?? null;
  }

  /** The provider did not check it and did not bill it: the same slip may be checked again. */
  releaseSlip(qrHash, { code = null, reason = null, now = new Date() } = {}) {
    this.db.prepare(`
      UPDATE slip_checks SET status = 'released', code = ?, reason = ?, updated_at = ?
      WHERE qr_hash = ? AND status = 'pending'
    `).run(code, reason, nowIso(now), qrHash);
  }

  finishSlip(qrHash, { status, code = null, transRef = null, amountSatang = null, reason = null, now = new Date() }) {
    const done = SLIP_DONE.has(status);
    // A late "no verdict" answer must not reopen a slip that another check already finished.
    this.db.prepare(`
      UPDATE slip_checks SET status = ?, code = ?, trans_ref = ?, amount_satang = ?, reason = ?, updated_at = ?,
        qr_text = CASE WHEN ? THEN NULL ELSE qr_text END
      WHERE qr_hash = ? AND (? OR status IN ('pending', 'retry', 'released'))
    `).run(status, code, transRef, amountSatang, reason, nowIso(now), done ? 1 : 0, qrHash, done ? 1 : 0);
  }

  /**
   * Records an accepted slip: one ledger row keyed by the slip reference, in one transaction.
   * Returns false when the reference is already in the ledger (from any source, e.g. a later Seluna link).
   */
  recordSlip({ qrHash, guildId, userId, transRef, amountSatang, now = new Date() }) {
    return this.transaction(() => {
      const inserted = this.db.prepare(`
        INSERT INTO spend_ledger (guild_id, user_id, amount_satang, kind, source_ref, reason, created_by, created_at)
        VALUES (?, ?, ?, 'slip', ?, NULL, 'slip-check', ?)
        ON CONFLICT(source_ref) DO NOTHING
      `).run(String(guildId), String(userId), amountSatang, `slip:${transRef}`, nowIso(now));
      const ok = inserted.changes === 1;
      this.finishSlip(qrHash, {
        status: ok ? "ok" : "duplicate",
        code: ok ? "200200" : "LOCAL_DUPLICATE_REF",
        transRef,
        amountSatang,
        reason: ok ? null : "เลขอ้างอิงนี้เคยบันทึกแล้ว",
        now
      });
      return ok;
    });
  }

  // ---- accumulated total ----
  totalFor(guildId, userId) {
    const row = this.db.prepare(`
      SELECT COALESCE(SUM(amount_satang), 0) AS total, COUNT(*) AS entries
      FROM spend_ledger WHERE guild_id = ? AND user_id = ?
    `).get(String(guildId), String(userId));
    return { totalSatang: Number(row.total), entries: Number(row.entries) };
  }

  ledgerFor(guildId, userId, limit = 10) {
    return this.db.prepare(`
      SELECT amount_satang, kind, source_ref, reason, created_by, created_at FROM spend_ledger
      WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT ?
    `).all(String(guildId), String(userId), limit);
  }

  addAdjustment({ guildId, userId, amountSatang, reason, createdBy, now = new Date() }) {
    if (!Number.isInteger(amountSatang) || amountSatang === 0) throw new Error("ยอดปรับต้องไม่เป็นศูนย์");
    if (!reason?.trim()) throw new Error("ต้องใส่เหตุผลการปรับยอด");
    this.db.prepare(`
      INSERT INTO spend_ledger (guild_id, user_id, amount_satang, kind, source_ref, reason, created_by, created_at)
      VALUES (?, ?, ?, 'adjust', NULL, ?, ?, ?)
    `).run(String(guildId), String(userId), amountSatang, reason.trim(), String(createdBy), nowIso(now));
  }

  /** One import row per person; running the same import again adds nothing. */
  importTotal({ guildId, userId, amountSatang, reason, createdBy, now = new Date() }) {
    const result = this.db.prepare(`
      INSERT INTO spend_ledger (guild_id, user_id, amount_satang, kind, source_ref, reason, created_by, created_at)
      VALUES (?, ?, ?, 'import', ?, ?, ?, ?)
      ON CONFLICT(source_ref) DO NOTHING
    `).run(String(guildId), String(userId), amountSatang, `import:${guildId}:${userId}`, reason || "ยอดเก่าก่อนใช้บอท", String(createdBy), nowIso(now));
    return result.changes === 1;
  }

  // ---- open amount from /pay ----
  openPayment(channelId, { guildId, amountSatang, createdBy, now = new Date() }) {
    this.db.prepare(`
      INSERT INTO payment_requests (channel_id, guild_id, amount_satang, status, created_by, created_at, updated_at)
      VALUES (?, ?, ?, 'open', ?, ?, ?)
      ON CONFLICT(channel_id) DO UPDATE SET amount_satang = excluded.amount_satang, status = 'open',
        created_by = excluded.created_by, trans_ref = NULL, created_at = excluded.created_at, updated_at = excluded.updated_at
    `).run(String(channelId), guildId ?? null, amountSatang, createdBy ?? null, nowIso(now), nowIso(now));
  }

  getOpenPayment(channelId) {
    return this.db.prepare("SELECT * FROM payment_requests WHERE channel_id = ? AND status = 'open'").get(String(channelId)) ?? null;
  }

  /** Marks the open amount paid only if it is still open (a second slip cannot pay it again). */
  markPaymentPaid(channelId, transRef, now = new Date()) {
    const result = this.db.prepare(`
      UPDATE payment_requests SET status = 'paid', trans_ref = ?, updated_at = ?
      WHERE channel_id = ? AND status = 'open'
    `).run(transRef, nowIso(now), String(channelId));
    return result.changes === 1;
  }

  // ---- tickets ----
  isBotTicketChannel(channelId) {
    return Boolean(this.db.prepare("SELECT 1 FROM tickets WHERE channel_id = ?").get(String(channelId)));
  }

  getTicketByChannel(channelId) {
    return this.db.prepare("SELECT * FROM tickets WHERE channel_id = ?").get(String(channelId)) ?? null;
  }

  getOpenTicket(guildId, userId, type) {
    return this.db.prepare(
      "SELECT * FROM tickets WHERE guild_id = ? AND user_id = ? AND type = ? AND status = 'open'"
    ).get(String(guildId), String(userId), type) ?? null;
  }

  /** Reserves the one open ticket per person and type. Returns null when one is already open. */
  reserveTicket({ guildId, userId, type, now = new Date() }) {
    return this.transaction(() => {
      const existing = this.getOpenTicket(guildId, userId, type);
      if (existing) return null;
      const key = `ticket_counter:${guildId}`;
      const number = Number(this.getSetting(key, "0")) + 1;
      this.setSetting(key, String(number));
      const result = this.db.prepare(`
        INSERT INTO tickets (guild_id, user_id, type, number, status, created_at) VALUES (?, ?, ?, ?, 'open', ?)
      `).run(String(guildId), String(userId), type, number, nowIso(now));
      return { id: Number(result.lastInsertRowid), number };
    });
  }

  attachTicketChannel(id, channelId) {
    this.db.prepare("UPDATE tickets SET channel_id = ? WHERE id = ?").run(String(channelId), id);
  }

  dropTicket(id) {
    this.db.prepare("DELETE FROM tickets WHERE id = ?").run(id);
  }

  claimTicket(id, adminId) {
    this.db.prepare("UPDATE tickets SET claimed_by = ? WHERE id = ?").run(String(adminId), id);
  }

  closeTicket(id, closedBy, now = new Date()) {
    const result = this.db.prepare(
      "UPDATE tickets SET status = 'closed', closed_by = ?, closed_at = ? WHERE id = ? AND status = 'open'"
    ).run(String(closedBy), nowIso(now), id);
    return result.changes === 1;
  }

  reopenTicket(id) {
    try {
      const result = this.db.prepare(
        "UPDATE tickets SET status = 'open', closed_by = NULL, closed_at = NULL WHERE id = ? AND status = 'closed'"
      ).run(id);
      return result.changes === 1;
    } catch (error) {
      // The partial unique index refuses a second open ticket of the same type.
      if (String(error.message).includes("UNIQUE")) return false;
      throw error;
    }
  }

  markTicketDeleted(id) {
    this.db.prepare("UPDATE tickets SET status = 'deleted' WHERE id = ?").run(id);
  }

  // ---- levels ----
  getLevelRow(guildId, userId) {
    return this.db.prepare("SELECT * FROM member_levels WHERE guild_id = ? AND user_id = ?").get(String(guildId), String(userId)) ?? null;
  }

  addXp(guildId, userId, xp, atMs) {
    this.db.prepare(`
      INSERT INTO member_levels (guild_id, user_id, xp, messages, last_xp_at) VALUES (?, ?, ?, 1, ?)
      ON CONFLICT(guild_id, user_id) DO UPDATE SET xp = xp + excluded.xp, messages = messages + 1, last_xp_at = excluded.last_xp_at
    `).run(String(guildId), String(userId), xp, atMs);
    return this.getLevelRow(guildId, userId);
  }

  /** Import keeps the higher XP, so running it twice is harmless. */
  importXp(guildId, userId, xp) {
    this.db.prepare(`
      INSERT INTO member_levels (guild_id, user_id, xp) VALUES (?, ?, ?)
      ON CONFLICT(guild_id, user_id) DO UPDATE SET xp = MAX(xp, excluded.xp)
    `).run(String(guildId), String(userId), xp);
  }

  leaderboard(guildId, limit = 10) {
    return this.db.prepare(
      "SELECT user_id, xp FROM member_levels WHERE guild_id = ? ORDER BY xp DESC LIMIT ?"
    ).all(String(guildId), limit);
  }

  rankOf(guildId, xp) {
    const row = this.db.prepare("SELECT COUNT(*) AS higher FROM member_levels WHERE guild_id = ? AND xp > ?").get(String(guildId), xp);
    return Number(row.higher) + 1;
  }
}

module.exports = {
  FEATURES,
  ShopData
};
