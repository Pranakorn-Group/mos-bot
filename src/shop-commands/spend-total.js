const { createTextCommand } = require("../commands/helpers");
const { respondInteraction, respondPrefix } = require("../utils/respond");
const { baht } = require("../features/slips/check");

// Accumulated total per Discord id. A statistic only: it can never be spent.
module.exports = createTextCommand({
  name: "ยอดสะสม",
  imageKey: "spend-total",
  description: "ดูยอดซื้อสะสมของคุณ (เห็นคนเดียว)",
  async execute(context) {
    if (context.type !== "slash") {
      await respondPrefix(context.message, "ใช้คำสั่ง /ยอดสะสม เพื่อดูยอดแบบเห็นคนเดียวครับ");
      return;
    }
    if (!context.guildId) throw new Error("ใช้คำสั่งนี้ในเซิร์ฟเวอร์เท่านั้น");
    if (!context.store.data.isEnabled("spend_total")) {
      await respondInteraction(context.interaction, "ระบบยอดสะสมยังไม่เปิดใช้งานครับ", true);
      return;
    }
    const { totalSatang } = context.store.data.totalFor(context.guildId, context.user.id);
    await respondInteraction(
      context.interaction,
      `ยอดซื้อสะสมของคุณ: **${baht(totalSatang)} บาท**\n(เป็นสถิติการซื้อ ไม่ใช่ยอดเงินที่ใช้จ่ายได้)`,
      true
    );
  }
});
