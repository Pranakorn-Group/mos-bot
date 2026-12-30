// Slip check in ticket channels (shop bot). Off until an admin runs /feature slip_check on.
const crypto = require("node:crypto");
const { isSlipQr, readQr } = require("./qr");
const { evaluateSlip, promptPayReceiver } = require("./evaluate");
const { promptPayId } = require("../promptpay");

const MAX_BYTES = 8 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/jpg"]);
const MAX_IMAGES_PER_MESSAGE = 3;
const RATE_LIMIT = { count: 6, windowMs: 10 * 60_000 };
const DEFAULT_LOOKBACK_MS = 3 * 24 * 60 * 60_000;
const PAY_GRACE_MS = 30 * 60_000;
const DEFAULT_ADMIN_ROLE = "870581056426901526";
const ALLOWED_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);
// Not billed by the provider, so the same picture may be sent again later.
const RETRYABLE = new Set(["PN_UNREACHABLE", "PN_PROVIDER_UNAVAILABLE", "PN_NO_KEY"]);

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

function createSlipChecker({ store, verify, now = () => new Date() }) {
  /** Core rules for one QR text. Same QR or same reference never counts twice. */
  async function checkQr({ qr, guildId, channelId, userId, messageId }) {
    if (!isSlipQr(qr)) return { status: "not_slip" };
    const receivers = shopReceivers(store);
    if (!receivers.length) return { status: "REVIEW", reason: "ยังไม่ได้ตั้งค่าบัญชีรับเงินของร้าน" };

    const hash = qrHash(qr);
    const at = now();
    // Claim before the paid call: a second copy of the same slip stops here, even in parallel.
    if (!store.data.claimSlip({ qrHash: hash, guildId, channelId, userId, messageId, now: at })) {
      return { status: "seen", previous: store.data.getSlip(hash) };
    }

    const open = channelId ? store.data.getOpenPayment(channelId) : null;
    const notBefore = open
      ? new Date(new Date(open.created_at).getTime() - PAY_GRACE_MS)
      : new Date(at.getTime() - DEFAULT_LOOKBACK_MS);

    let result;
    try {
      result = await verify(qr, { receivers, notBefore });
    } catch (error) {
      console.error("Slip verify failed:", error.message);
      result = { code: "PN_UNREACHABLE", data: null };
    }

    if (RETRYABLE.has(result.code)) {
      store.data.releaseSlip(hash);
    }

    const verdict = evaluateSlip(result, {
      receivers,
      notBefore,
      now: now(),
      openAmountSatang: open ? open.amount_satang : null
    });

    if (verdict.kind !== "OK") {
      if (!RETRYABLE.has(result.code)) {
        store.data.finishSlip(hash, { status: verdict.kind.toLowerCase(), code: result.code, reason: verdict.reason });
      }
      return { status: verdict.kind, reason: verdict.reason };
    }

    const recorded = store.data.recordSlip({
      qrHash: hash,
      guildId,
      userId,
      transRef: verdict.transRef,
      amountSatang: verdict.satang
    });
    if (!recorded) return { status: "duplicate_ref", verdict };

    let amount = verdict.amount;
    if (amount === "match" && !store.data.markPaymentPaid(channelId, verdict.transRef)) {
      amount = "none";
    }
    return { status: "OK", verdict, amount, openAmountSatang: open?.amount_satang ?? null };
  }

  return { checkQr };
}

function baht(satang) {
  return (satang / 100).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function thaiTime(date) {
  return date.toLocaleString("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short" });
}

const shortRef = (ref) => `…${String(ref).slice(-6)}`;

/** Customer-facing text. No names, no account numbers. `admin` = ping the admin role. */
function formatOutcome(outcome) {
  switch (outcome.status) {
    case "OK": {
      const { verdict } = outcome;
      const lines = [
        `✅ ตรวจสอบสำเร็จ ยอดเงิน ${baht(verdict.satang)} บาท`,
        `เวลาโอน: ${thaiTime(verdict.at)}`,
        `เลขอ้างอิง: ${shortRef(verdict.transRef)}`
      ];
      if (outcome.amount === "match") {
        lines.push("ยอดตรงกับยอดที่ต้องชำระในทิกเก็ตนี้ แอดมินจะดำเนินการต่อให้ครับ");
        return { content: lines.join("\n"), admin: false };
      }
      if (outcome.amount === "mismatch") {
        lines.push(`ยอดในสลิปไม่ตรงกับยอดที่ต้องชำระ (${baht(outcome.openAmountSatang)} บาท) รอแอดมินตรวจสอบสักครู่ครับ`);
        return { content: lines.join("\n"), admin: true };
      }
      lines.push("สลิปถูกต้อง รอแอดมินยืนยันรายการสั่งซื้อครับ");
      return { content: lines.join("\n"), admin: true };
    }
    case "seen":
      return {
        content: outcome.previous?.status === "pending"
          ? "สลิปนี้กำลังตรวจอยู่ครับ"
          : "สลิปนี้ถูกส่งตรวจไปแล้ว ไม่นับซ้ำครับ หากมีปัญหารอแอดมินตรวจสอบ",
        admin: outcome.previous?.status !== "pending"
      };
    case "duplicate_ref":
      return { content: "สลิปนี้เคยถูกใช้แล้ว ไม่นับซ้ำครับ รอแอดมินตรวจสอบ", admin: true };
    case "WRONG_RECEIVER":
      return { content: "❌ สลิปนี้ไม่ได้โอนเข้าบัญชีของร้าน รอแอดมินตรวจสอบครับ", admin: true };
    case "REJECT":
      return { content: `❌ ตรวจสลิปไม่ผ่าน: ${outcome.reason} รอแอดมินตรวจสอบครับ`, admin: true };
    case "not_slip":
      return { content: "ไม่พบ QR ของสลิปโอนเงินในรูปนี้ รอแอดมินตรวจสอบครับ", admin: true };
    default:
      return { content: `ตรวจสลิปอัตโนมัติไม่ได้ (${outcome.reason || "ไม่ทราบสาเหตุ"}) รอแอดมินตรวจสอบครับ`, admin: true };
  }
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

  async function reply(message, { content, admin }) {
    const role = store.data.getSetting("slip_admin_role", DEFAULT_ADMIN_ROLE);
    const text = admin && role ? `${content}\n<@&${role}>` : content;
    await message.reply({
      content: text,
      allowedMentions: { parse: [], roles: admin && role ? [role] : [], repliedUser: false }
    });
  }

  async function processOne(message, attachment) {
    if (attachment.size > MAX_BYTES) {
      return reply(message, { content: "รูปใหญ่เกิน 8 MB ตรวจอัตโนมัติไม่ได้ รอแอดมินตรวจสอบครับ", admin: true });
    }
    let buffer;
    try {
      buffer = await download(attachment, fetchImpl);
    } catch (error) {
      console.error("Slip download failed:", error.message);
      return reply(message, { content: "โหลดรูปสลิปไม่สำเร็จ รอแอดมินตรวจสอบครับ", admin: true });
    }
    const qr = readQr(buffer);
    if (!qr) return reply(message, formatOutcome({ status: "not_slip" }));
    const outcome = await checker.checkQr({
      qr,
      guildId: message.guild.id,
      channelId: message.channelId,
      userId: message.author.id,
      messageId: message.id
    });
    return reply(message, formatOutcome(outcome));
  }

  return async function handleMessage(message) {
    if (!message.guild || message.author?.bot) return false;
    if (!store.data.isEnabled("slip_check")) return false;
    if (!isSlipChannel(message.channel, store)) return false;
    const images = imageAttachments(message);
    if (!images.length) return false;

    if (!limiter(message.author.id)) {
      await reply(message, { content: "ส่งสลิปถี่เกินไป กรุณารอสักครู่แล้วแอดมินจะตรวจให้ครับ", admin: false }).catch(() => {});
      return true;
    }

    // Pictures in a channel are checked one after another, in the order they arrive.
    await enqueue(message.channelId, async () => {
      for (const attachment of images.slice(0, MAX_IMAGES_PER_MESSAGE)) {
        await processOne(message, attachment).catch((error) => console.error("Slip check failed:", error));
      }
      if (images.length > MAX_IMAGES_PER_MESSAGE) {
        await reply(message, { content: `ตรวจได้ครั้งละ ${MAX_IMAGES_PER_MESSAGE} รูป รูปที่เหลือรอแอดมินตรวจครับ`, admin: true }).catch(() => {});
      }
    });
    return true;
  };
}

module.exports = {
  baht,
  createRateLimiter,
  createSlipChecker,
  createSlipHandler,
  formatOutcome,
  isSlipChannel,
  qrHash,
  shopReceivers
};
