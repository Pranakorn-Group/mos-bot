const { createTextCommand } = require("../../commands/helpers");
const { respondInteraction } = require("../../utils/respond");
const { panelPayload } = require("../tickets");

module.exports = createTextCommand({
  name: "ticket-panel",
  imageKey: "support-ticket-panel",
  description: "ส่งแผงเปิดทิกเก็ต 4 ปุ่มในห้องนี้ (แอดมิน)",
  permission: "admin",
  adminOnly: true,
  async execute(context) {
    if (!context.store.data.isEnabled("tickets")) throw new Error("เปิดระบบก่อนด้วย /feature name:tickets state:on");
    await context.interaction.channel.send(panelPayload());
    await respondInteraction(context.interaction, "ส่งแผงทิกเก็ตแล้ว", true);
  }
});
