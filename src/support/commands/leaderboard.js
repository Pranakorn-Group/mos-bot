const { createTextCommand } = require("../../commands/helpers");
const { respondInteraction } = require("../../utils/respond");
const { levelInfo } = require("../levels");

module.exports = createTextCommand({
  name: "leaderboard",
  imageKey: "support-leaderboard",
  description: "อันดับเลเวล 10 อันดับแรก",
  async execute(context) {
    if (!context.store.data.isEnabled("levels")) throw new Error("ระบบเลเวลยังไม่เปิดใช้งานครับ");
    const rows = context.store.data.leaderboard(context.guildId, 10);
    const lines = rows.map((row, i) => `${i + 1}. <@${row.user_id}> · เลเวล ${levelInfo(row.xp).level} (${row.xp.toLocaleString("th-TH")} XP)`);
    await respondInteraction(context.interaction, `## อันดับเลเวล P5 SHOP\n${lines.join("\n") || "ยังไม่มีข้อมูล"}`, false);
  }
});
