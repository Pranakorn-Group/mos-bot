const { createTextCommand, readOption } = require("../../commands/helpers");
const { respondInteraction } = require("../../utils/respond");
const { SETTING, panelPayload, unsafeReason } = require("../roles");

module.exports = createTextCommand({
  name: "role-panel",
  imageKey: "support-role-panel",
  description: "ตั้งยศสมาชิกและส่งปุ่ม รับยศสมาชิก ในห้องนี้ (แอดมิน)",
  permission: "admin",
  adminOnly: true,
  options: [
    { name: "role", description: "ยศสมาชิกที่จะให้ (ห้ามมีสิทธิ์แอดมิน)", type: "role" },
    { name: "post", description: "ส่งปุ่มในห้องนี้ (ค่าเริ่มต้น: ส่ง)", type: "boolean" }
  ],
  async execute(context) {
    const data = context.store.data;
    const guild = context.interaction.guild;
    const roleId = readOption(context, "role") || data.getSetting(SETTING);
    if (!roleId) throw new Error("เลือกยศด้วย role:");
    const role = await guild.roles.fetch(String(roleId)).catch(() => null);
    const unsafe = unsafeReason(role, guild.members.me);
    if (unsafe) throw new Error(`ใช้ยศนี้ไม่ได้: ${unsafe}`);
    data.setSetting(SETTING, role.id);
    if (readOption(context, "post") !== false) await context.interaction.channel.send(panelPayload());
    await respondInteraction(
      context.interaction,
      `ยศสมาชิก: <@&${role.id}> · ปุ่ม: ${data.isEnabled("roles") ? "เปิด" : "ปิด (เปิดด้วย /feature name:roles state:on)"}`,
      true
    );
  }
});
