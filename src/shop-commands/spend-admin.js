const { createTextCommand, readOption } = require("../commands/helpers");
const { respondInteraction, respondPrefix } = require("../utils/respond");
const { baht } = require("../features/slips/check");
const { toSatang } = require("../features/slips/open-amount");

const MAX_IMPORT_BYTES = 512 * 1024;

/** CSV lines: discord_id,amount_baht[,note]. Header and blank lines are skipped. */
function parseImport(text) {
  const rows = [];
  const errors = [];
  String(text).split(/\r?\n/).forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed || /^discord/i.test(trimmed) || trimmed.startsWith("#")) return;
    const [id, amount, ...note] = trimmed.split(",").map((part) => part.trim());
    const satang = toSatang(amount);
    if (!/^\d{15,25}$/.test(id || "") || !satang) {
      errors.push(index + 1);
      return;
    }
    rows.push({ userId: id, amountSatang: satang, note: note.join(",") || null });
  });
  return { rows, errors };
}

async function answer(context, text) {
  if (context.type === "slash") await respondInteraction(context.interaction, text, true);
  else await respondPrefix(context.message, text);
}

module.exports = createTextCommand({
  name: "spend-admin",
  imageKey: "spend-admin",
  description: "ดู/ปรับ/นำเข้ายอดสะสมของลูกค้า (แอดมิน)",
  permission: "admin",
  adminOnly: true,
  options: [
    {
      name: "action",
      description: "view, adjust หรือ import",
      required: true,
      choices: [
        { name: "view", value: "view" },
        { name: "adjust", value: "adjust" },
        { name: "import", value: "import" }
      ]
    },
    { name: "user", description: "ลูกค้า (view/adjust)", type: "user" },
    { name: "amount", description: "ยอดปรับเป็นบาท ติดลบได้ (adjust)", type: "number" },
    { name: "reason", description: "เหตุผล (adjust ต้องใส่)" },
    { name: "file", description: "CSV: discord_id,amount_baht,note (import)", type: "attachment" }
  ],
  async execute(context) {
    if (context.type !== "slash") throw new Error("ใช้เป็น slash command เท่านั้น");
    if (!context.guildId) throw new Error("ใช้ในเซิร์ฟเวอร์เท่านั้น");
    const data = context.store.data;
    const action = readOption(context, "action");
    const userId = readOption(context, "user");

    if (action === "view") {
      if (!userId) throw new Error("เลือก user ด้วย");
      const { totalSatang, entries } = data.totalFor(context.guildId, userId);
      const last = data.ledgerFor(context.guildId, userId, 8)
        .map((row) => `• ${row.created_at.slice(0, 10)} ${row.kind} ${baht(row.amount_satang)}${row.reason ? ` (${row.reason})` : ""}`)
        .join("\n");
      await answer(context, `ยอดสะสม <@${userId}>: **${baht(totalSatang)} บาท** (${entries} รายการ)\n${last}`);
      return;
    }

    if (action === "adjust") {
      if (!userId) throw new Error("เลือก user ด้วย");
      const amount = Number(readOption(context, "amount"));
      const satang = Math.round(amount * 100);
      const reason = readOption(context, "reason");
      data.addAdjustment({ guildId: context.guildId, userId, amountSatang: satang, reason, createdBy: context.user.id });
      const { totalSatang } = data.totalFor(context.guildId, userId);
      await answer(context, `ปรับยอด <@${userId}> ${baht(satang)} บาท แล้ว ยอดใหม่ ${baht(totalSatang)} บาท`);
      return;
    }

    if (action === "import") {
      const file = readOption(context, "file");
      if (!file?.url) throw new Error("แนบไฟล์ CSV ด้วย");
      if (file.size > MAX_IMPORT_BYTES) throw new Error("ไฟล์ใหญ่เกินไป");
      const res = await fetch(file.url, { signal: AbortSignal.timeout(15_000) });
      const { rows, errors } = parseImport(await res.text());
      let added = 0;
      for (const row of rows) {
        if (data.importTotal({ guildId: context.guildId, ...row, reason: row.note, createdBy: context.user.id })) added += 1;
      }
      await answer(
        context,
        `นำเข้าแล้ว ${added} คน, ข้าม ${rows.length - added} คน (เคยนำเข้าแล้ว)` +
          (errors.length ? `\nบรรทัดที่อ่านไม่ได้: ${errors.slice(0, 20).join(", ")}` : "")
      );
      return;
    }

    throw new Error("action ไม่ถูกต้อง");
  }
});

module.exports.parseImport = parseImport;
