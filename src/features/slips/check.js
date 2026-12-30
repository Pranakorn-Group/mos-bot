// Slip check in ticket channels (shop bot). Off until an admin runs /feature slip_check on.
const crypto = require("node:crypto");
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, PermissionFlagsBits } = require("discord.js");
const { isSlipQr, readQr } = require("./qr");
const { CODE_TEXT, evaluateSlip, promptPayReceiver } = require("./evaluate");
const { promptPayId } = require("../promptpay");
const { BUTTON, TEXT, ownerVars, render } = require("../../messages");

const MAX_BYTES = 8 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/jpg"]);
const MAX_IMAGES_PER_MESSAGE = 3;
const RATE_LIMIT = { count: 6, windowMs: 10 * 60_000 };
const DEFAULT_LOOKBACK_MS = 3 * 24 * 60 * 60_000;
const PAY_GRACE_MS = 30 * 60_000;
// A check takes at most about 100 s (see pranakorn.js), so a row pending longer is stuck.
const STUCK_MS = 2 * 60_000;
const DEFAULT_ADMIN_ROLE = "870581056426901526";
const ALLOWED_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);
const RETRY_PREFIX = "p5s:retry:";

// What a provider answer means for the claim (https://slip.pranakorn.co.th/docs, Billing):
// - a verdict (billed): the slip is done.
// - "retry": billed or maybe billed, but no verdict (timeout, bad answer, bank down, not found yet).
//   Never retried by itself; an admin may press the retry button once the cause is fixed.
// - "release": the bank was never asked, so nothing was billed (no key, bad key, IP not allowed,
//   no credit, rate limit, 4xx, 5xx, network). The same slip may simply be checked again.
const VERDICTS = new Set(["200200", "200401", "200403", "200500", "200501"]);
const NO_VERDICT = new Set(["PN_TIMEOUT", "PN_BAD_ANSWER", "PN_UNVERIFIED"]);

function claimEffect(code) {
  if (VERDICTS.has(code)) return "verdict";
  if (NO_VERDICT.has(code) || /^200\d{3}$/.test(code)) return "retry";
  return "release";
}

function qrHash(qr) {
  return crypto.createHash("sha256").update(String(qr).replace(/\s/g, "").toUpperCase()).digest("hex");
}

function shopReceivers(store) {
  const list = store.data.getJsonSetting("slip_receivers", null);
  if (Array.isArray(list) && list.length) {
    return list.filter((r) => r && /^\d{5}$/.test(r.accountType) && /^\d{6,20}$/.test(r.accountNumber));
  }
  const fromPromptPay = promptPayReceiver(promptPayId(store));
  return fromPromptPay ? [fromPromptPay] : [];
}

const reasonFor = (code) => `${CODE_TEXT[code] || "ระบบตรวจสลิปใช้งานไม่ได้ชั่วคราว"} (${code})`;

function createSlipChecker({ store, verify, now = () => new Date() }) {
  const staleBefore = () => new Date(now().getTime() - STUCK_MS);

  /** Verifies a claimed row and finishes it. Same reference never counts twice (ledger key). */
  async function run(hash, { qr, guildId, channelId, userId }) {
    const receivers = shopReceivers(store);
    const open = channelId ? store.data.getOpenPayment(channelId) : null;
    const notBefore = open
      ? new Date(new Date(open.created_at).getTime() - PAY_GRACE_MS)
      : new Date(now().getTime() - DEFAULT_LOOKBACK_MS);

    let result;
    try {
      result = await verify(qr, { receivers, notBefore });
    } catch (error) {
      console.error("Slip verify failed:", error.message);
      result = { code: "PN_UNREACHABLE", data: null };
    }

    const effect = claimEffect(result.code);
    if (effect === "release") {
      store.data.releaseSlip(hash, { code: result.code, reason: reasonFor(result.code), now: now() });
      return { status: "RELEASED", reason: reasonFor(result.code), qrHash: hash };
    }
    if (effect === "retry") {
      store.data.finishSlip(hash, { status: "retry", code: result.code, reason: reasonFor(result.code), now: now() });
      return { status: "RETRY", reason: reasonFor(result.code), qrHash: hash };
    }

    const verdict = evaluateSlip(result, {
      receivers,
      notBefore,
      now: now(),
      openAmountSatang: open ? open.amount_satang : null
    });
    if (verdict.kind !== "OK") {
      store.data.finishSlip(hash, { status: verdict.kind.toLowerCase(), code: result.code, reason: verdict.reason, now: now() });
      return { status: verdict.kind, reason: verdict.reason };
    }

    const recorded = store.data.recordSlip({ qrHash: hash, guildId, userId, transRef: verdict.transRef, amountSatang: verdict.satang });
    if (!recorded) return { status: "duplicate_ref", verdict };

    let amount = verdict.amount;
    if (amount === "match" && !store.data.markPaymentPaid(channelId, verdict.transRef)) amount = "none";
    return { status: "OK", verdict, amount, openAmountSatang: open?.amount_satang ?? null };
  }

  /** A customer posted a slip. */
  async function checkQr({ qr, guildId, channelId, userId, messageId }) {
    if (!isSlipQr(qr)) return { status: "not_slip" };
    if (!shopReceivers(store).length) return { status: "REVIEW", reason: "ยังไม่ได้ตั้งค่าบัญชีรับเงินของร้าน" };

    const hash = qrHash(qr);
    // Claim before the paid call: a second copy of the same slip stops here, even in parallel.
    if (!store.data.claimSlip({ qrHash: hash, qrText: qr, guildId, channelId, userId, messageId, now: now() })) {
      const previous = store.data.getSlip(hash);
      if (previous?.status === "pending" && store.data.markSlipStuck(hash, { staleBefore: staleBefore(), reason: "ตรวจค้าง (บอทหยุดระหว่างตรวจ)", now: now() })) {
        return { status: "RETRY", reason: "ตรวจค้าง (บอทหยุดระหว่างตรวจ)", qrHash: hash };
      }
      return { status: "seen", previous };
    }
    return run(hash, { qr, guildId, channelId, userId });
  }

  /**
   * Admin pressed retry. The claim is taken at once (synchronously), so two clicks never both run.
   * Returns null when there is nothing to retry, else a promise of the outcome.
   */
  function retry(hash) {
    if (!store.data.reclaimSlip(hash, { staleBefore: staleBefore(), now: now() })) return null;
    const row = store.data.getSlip(hash);
    return run(hash, { qr: row.qr_text, guildId: row.guild_id, channelId: row.channel_id, userId: row.user_id });
  }

  /** Rows left 'pending' by a crash or redeploy. Each row is returned once. */
  function takeStuck() {
    const before = staleBefore();
    return store.data
      .stalePendingSlips(before)
      .filter((row) => store.data.markSlipStuck(row.qr_hash, { staleBefore: before, reason: "ตรวจค้าง (บอทหยุดระหว่างตรวจ)", now: now() }));
  }

  return { checkQr, retry, takeStuck };
}

function baht(satang) {
  return (satang / 100).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function thaiTime(date) {
  return date.toLocaleString("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short" });
}

const shortRef = (ref) => `…${String(ref).slice(-6)}`;

/**
 * Text for the ticket. No names, no account numbers.
 * `admin` = ping the admin role; `note` = small line for the admin; `retryHash` = add the retry button.
 */
function formatOutcome(outcome, vars = {}) {
  const say = (lines, extra = {}) => render(lines, { ...vars, ...extra });
  switch (outcome.status) {
    case "OK": {
      const { verdict } = outcome;
      if (outcome.amount === "mismatch") {
        return {
          content: say(TEXT.slipMismatch, { amount: baht(verdict.satang), expected: baht(outcome.openAmountSatang) }),
          admin: true
        };
      }
      return {
        content: say(TEXT.slipPass, { amount: baht(verdict.satang), time: thaiTime(verdict.at), ref: shortRef(verdict.transRef) }),
        admin: outcome.amount !== "match"
      };
    }
    case "seen": {
      const previous = outcome.previous?.status;
      if (previous === "pending") return { content: say(TEXT.slipWait), admin: false };
      if (previous === "ok" || previous === "duplicate") return { content: say(TEXT.slipUsed), admin: true };
      if (previous === "wrong_receiver") return { content: say(TEXT.slipWrongReceiver), admin: true };
      const waiting = previous === "retry";
      return {
        content: say(TEXT.slipWait),
        admin: true,
        note: outcome.previous?.reason || null,
        retryHash: waiting ? outcome.previous.qr_hash : null
      };
    }
    case "duplicate_ref":
      return { content: say(TEXT.slipUsed), admin: true };
    case "WRONG_RECEIVER":
      return { content: say(TEXT.slipWrongReceiver), admin: true };
    case "not_slip":
      return { content: say(TEXT.slipUnreadable), admin: false };
    case "RETRY":
    case "RELEASED":
      return { content: say(TEXT.slipWait), admin: true, note: outcome.reason, retryHash: outcome.qrHash };
    default:
      return { content: say(TEXT.slipWait), admin: true, note: outcome.reason || null };
  }
}

const retryRow = (hash) =>
  new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${RETRY_PREFIX}${hash}`)
      .setLabel(BUTTON.slipRetry.label)
      .setEmoji(BUTTON.slipRetry.emoji)
      .setStyle(ButtonStyle.Secondary)
  );

/** Message payload for a slip answer: text, admin ping, admin note, retry button. */
function slipPayload(store, reply) {
  const role = store.data.getSetting("slip_admin_role", DEFAULT_ADMIN_ROLE);
  const lines = [reply.content];
  if (reply.admin && role) lines.push(`-# <@&${role}>${reply.note ? ` ${reply.note}` : ""}`);
  return {
    content: lines.join("\n"),
    components: reply.retryHash ? [retryRow(reply.retryHash)] : [],
    allowedMentions: { parse: [], roles: reply.admin && role ? [role] : [], repliedUser: false }
  };
}

function isSlipAdmin(member, store) {
  if (!member) return false;
  if (member.permissions?.has?.(PermissionFlagsBits.ManageGuild)) return true;
  const roles = [
    store.data.getSetting("slip_admin_role", DEFAULT_ADMIN_ROLE),
    ...(store.data.getJsonSetting("ticket_admin_roles", []) || [])
  ].filter(Boolean);
  return roles.some((id) => member.roles?.cache?.has(id));
}

/** The admin-only retry button. Handled by the shop bot. */
async function handleRetryInteraction(interaction, { store, checker }) {
  if (!interaction.isButton?.() || !interaction.customId.startsWith(RETRY_PREFIX)) return false;
  const hash = interaction.customId.slice(RETRY_PREFIX.length);
  const answer = (content) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  if (!interaction.guild || !isSlipAdmin(interaction.member, store)) {
    await answer("ปุ่มนี้สำหรับแอดมินเท่านั้นครับ");
    return true;
  }
  if (!store.data.isEnabled("slip_check")) {
    await answer("ระบบตรวจสลิปปิดอยู่ (/feature name:slip_check state:on)");
    return true;
  }
  const row = store.data.getSlip(hash);
  const running = checker.retry(hash);
  if (!running) {
    await answer("สลิปนี้ตรวจเสร็จแล้ว หรือกำลังตรวจอยู่ครับ");
    return true;
  }
  // Take the button away from the old notice; the new answer brings its own if still needed.
  await interaction.update({ components: [] }).catch(() => {});
  const result = await running;
  const payload = slipPayload(store, formatOutcome(result, ownerVars(store)));
  await interaction.channel.send({
    ...payload,
    ...(row?.message_id ? { reply: { messageReference: row.message_id, failIfNotExists: false } } : {})
  });
  return true;
}

/** Posts one notice per stuck row (crash or redeploy mid-check) with the retry button. */
async function announceStuck({ client, store, checker }) {
  if (!store.data.isEnabled("slip_check")) return 0;
  let sent = 0;
  for (const row of checker.takeStuck()) {
    const channel = row.channel_id ? await client.channels.fetch(row.channel_id).catch(() => null) : null;
    if (!channel?.isTextBased?.()) continue;
    const reply = { content: render(TEXT.slipWait, ownerVars(store)), admin: true, note: row.reason || "ตรวจค้าง", retryHash: row.qr_hash };
    await channel
      .send({ ...slipPayload(store, reply), ...(row.message_id ? { reply: { messageReference: row.message_id, failIfNotExists: false } } : {}) })
      .then(() => { sent += 1; })
      .catch((error) => console.error("Stuck slip notice failed:", error.message));
  }
  return sent;
}

function createRateLimiter({ count, windowMs } = RATE_LIMIT, now = () => Date.now()) {
  const hits = new Map();
  return function allow(userId) {
    const t = now();
    const recent = (hits.get(userId) || []).filter((at) => t - at < windowMs);
    if (recent.length >= count) {
      hits.set(userId, recent);
      return false;
    }
    recent.push(t);
    hits.set(userId, recent);
    return true;
  };
}

async function download(attachment, fetchImpl = fetch) {
  const url = new URL(attachment.url);
  if (url.protocol !== "https:" || !ALLOWED_HOSTS.has(url.hostname)) throw new Error("bad host");
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(15_000), redirect: "error" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const length = Number(res.headers.get("content-length") || 0);
  if (length > MAX_BYTES) throw new Error("too big");
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > MAX_BYTES) throw new Error("too big");
  return buffer;
}

function isSlipChannel(channel, store) {
  if (!channel) return false;
  if (store.data.isBotTicketChannel(channel.id)) return true;
  // Admin can add more categories (for example the old ticket category) with /slip-setup.
  const categories = store.data.getJsonSetting("slip_categories", []);
  return Boolean(channel.parentId && Array.isArray(categories) && categories.includes(channel.parentId));
}

function imageAttachments(message) {
  return [...(message.attachments?.values?.() || [])].filter((a) =>
    IMAGE_TYPES.has(String(a.contentType || "").split(";")[0].toLowerCase())
  );
}

function createSlipHandler({ store, checker, fetchImpl = fetch, limiter = createRateLimiter() }) {
  const queues = new Map();

  function enqueue(channelId, task) {
    const previous = queues.get(channelId) || Promise.resolve();
    const next = previous.then(task, task).finally(() => {
      if (queues.get(channelId) === next) queues.delete(channelId);
    });
    queues.set(channelId, next);
    return next;
  }

  const say = (lines) => render(lines, ownerVars(store));

  async function reply(message, outcome) {
    await message.reply(slipPayload(store, outcome));
  }

  // Images in issue or graphic tickets are often screenshots, so stay quiet when there is no QR.
  function expectsSlip(message) {
    const ticket = store.data.getTicketByChannel(message.channelId);
    return !ticket || ticket.type === "order";
  }

  async function processOne(message, attachment) {
    const loud = expectsSlip(message);
    if (attachment.size > MAX_BYTES) {
      return loud ? reply(message, { content: say(TEXT.slipWait), admin: true, note: "รูปใหญ่เกิน 8 MB" }) : null;
    }
    let buffer;
    try {
      buffer = await download(attachment, fetchImpl);
    } catch (error) {
      console.error("Slip download failed:", error.message);
      return loud ? reply(message, { content: say(TEXT.slipWait), admin: true, note: "โหลดรูปไม่สำเร็จ" }) : null;
    }
    const qr = readQr(buffer);
    if (!qr || !isSlipQr(qr)) {
      return loud ? reply(message, formatOutcome({ status: "not_slip" }, ownerVars(store))) : null;
    }
    const outcome = await checker.checkQr({
      qr,
      guildId: message.guild.id,
      channelId: message.channelId,
      userId: message.author.id,
      messageId: message.id
    });
    return reply(message, formatOutcome(outcome, ownerVars(store)));
  }

  return async function handleMessage(message) {
    if (!message.guild || message.author?.bot) return false;
    if (!store.data.isEnabled("slip_check")) return false;
    if (!isSlipChannel(message.channel, store)) return false;
    const images = imageAttachments(message);
    if (!images.length) return false;

    if (!limiter(message.author.id)) {
      await reply(message, { content: say(TEXT.slipTooFast), admin: false }).catch(() => {});
      return true;
    }

    // Pictures in a channel are checked one after another, in the order they arrive.
    await enqueue(message.channelId, async () => {
      for (const attachment of images.slice(0, MAX_IMAGES_PER_MESSAGE)) {
        await processOne(message, attachment).catch((error) => console.error("Slip check failed:", error));
      }
      if (images.length > MAX_IMAGES_PER_MESSAGE) {
        await reply(message, { content: say(TEXT.slipWait), admin: true, note: `ตรวจอัตโนมัติได้ครั้งละ ${MAX_IMAGES_PER_MESSAGE} รูป` }).catch(() => {});
      }
    });
    return true;
  };
}

module.exports = {
  STUCK_MS,
  announceStuck,
  baht,
  claimEffect,
  handleRetryInteraction,
  isSlipAdmin,
  slipPayload,
  createRateLimiter,
  createSlipChecker,
  createSlipHandler,
  formatOutcome,
  isSlipChannel,
  qrHash,
  shopReceivers
};
