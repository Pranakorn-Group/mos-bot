const { createTextCommand, readOption } = require("../../commands/helpers");
const { respondInteraction } = require("../../utils/respond");
const { levelInfo } = require("../levels");

module.exports = createTextCommand({
  name: "level",
  imageKey: "support-level",
  description: "ดูเลเวลของคุณหรือของสมาชิก",
  options: [{ name: "user", description: "สมาชิก (เว้นว่าง = ตัวเอง)", type: "user" }],
  async execute(context) {
    if (!context.store.data.isEnabled("levels")) throw new Error("ระบบเลเวลยังไม่เปิดใช้งานครับ");
    const userId = readOption(context, "user") || context.user.id;
    const row = context.store.data.getLevelRow(context.guildId, userId);
    const xp = row?.xp || 0;
    const info = levelInfo(xp);
    const rank = context.store.data.rankOf(context.guildId, xp);
    await respondInteraction(
      context.interaction,
      `<@${userId}>\nเลเวล **${info.level}** · อันดับ #${rank}\nXP ${info.xpInLevel}/${info.xpForNext} (รวม ${xp.toLocaleString("th-TH")})`,
      true
    );
  }
});
