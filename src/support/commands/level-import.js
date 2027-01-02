const { MessageFlags } = require("discord.js");
const { createTextCommand, readOption } = require("../../commands/helpers");
const { respondInteraction } = require("../../utils/respond");
const { xpForLevel } = require("../levels");

/** CSV lines: discord_id,level[,xp_inside_level]. Keeps the higher XP, so a rerun is harmless. */
function parseLevels(text) {
  const rows = [];
  const errors = [];
  String(text).split(/\r?\n/).forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed || /^discord/i.test(trimmed) || trimmed.startsWith("#")) return;
    const [id, level, extra] = trimmed.split(",").map((part) => part.trim());
    const lv = Number(level);
    const inside = Number(extra || 0);
    if (!/^\d{15,25}$/.test(id || "") || !Number.isInteger(lv) || lv < 0 || lv > 500 || !Number.isFinite(inside) || inside < 0) {
      errors.push(index + 1);
      return;
    }
    rows.push({ userId: id, xp: xpForLevel(lv) + Math.floor(inside) });
  });
  return { rows, errors };
}

module.exports = createTextCommand({
  name: "level-import",
  imageKey: "support-level-import",
  description: "นำเข้าเลเวลเดิมจากไฟล์ CSV (แอดมิน)",
  permission: "admin",
  adminOnly: true,
  options: [{ name: "file", description: "CSV: discord_id,level,xp_ในเลเวล", type: "attachment", required: true }],
  async execute(context) {
    // A big CSV takes longer than Discord's 3 seconds, so answer "thinking" first;
    // respondInteraction then fills in that reply.
    if (context.type === "slash" && !context.interaction.deferred && !context.interaction.replied) {
      await context.interaction.deferReply({ flags: MessageFlags.Ephemeral });
    }
    const file = readOption(context, "file");
    if (!file?.url || file.size > 512 * 1024) throw new Error("แนบไฟล์ CSV ขนาดไม่เกิน 512 KB");
    const res = await fetch(file.url, { signal: AbortSignal.timeout(15_000) });
    const { rows, errors } = parseLevels(await res.text());
    for (const row of rows) context.store.data.importXp(context.guildId, row.userId, row.xp);
    await respondInteraction(
      context.interaction,
      `นำเข้าเลเวล ${rows.length} คน${errors.length ? `\nบรรทัดที่อ่านไม่ได้: ${errors.slice(0, 20).join(", ")}` : ""}`,
      true
    );
  }
});

module.exports.parseLevels = parseLevels;
