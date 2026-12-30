const { createTextCommand, readOption } = require("../../commands/helpers");
const { respondInteraction } = require("../../utils/respond");

module.exports = createTextCommand({
  name: "support-setup",
  imageKey: "support-setup",
  description: "ตั้งห้องต้อนรับ ห้องเลเวล และห้องที่ไม่ให้ XP (แอดมิน)",
  permission: "admin",
  adminOnly: true,
  options: [
    { name: "welcome_channel", description: "ห้องข้อความต้อนรับ/ลาก่อน", type: "channel" },
    { name: "level_channel", description: "ห้องประกาศเลเวลอัป", type: "channel" },
    { name: "no_xp_channel", description: "เพิ่มห้องที่ไม่ให้ XP", type: "channel" }
  ],
  async execute(context) {
    const data = context.store.data;
    const welcome = readOption(context, "welcome_channel");
    const level = readOption(context, "level_channel");
    const noXp = readOption(context, "no_xp_channel");
    if (welcome) data.setSetting("welcome_channel", String(welcome));
    if (level) data.setSetting("level_channel", String(level));
    if (noXp) {
      const list = data.getJsonSetting("level_ignore_channels", []);
      if (!list.includes(String(noXp))) list.push(String(noXp));
      data.setSetting("level_ignore_channels", list);
    }
    const ignored = data.getJsonSetting("level_ignore_channels", []).map((id) => `<#${id}>`).join(" ") || "-";
    await respondInteraction(
      context.interaction,
      [
        `ห้องต้อนรับ: <#${data.getSetting("welcome_channel", "997090739488051200")}> (${data.isEnabled("welcome") ? "เปิด" : "ปิด"})`,
        `ห้องเลเวล: <#${data.getSetting("level_channel", "997090748145090622")}> (${data.isEnabled("levels") ? "เปิด" : "ปิด"})`,
        `ห้องไม่ให้ XP: ${ignored} (ทิกเก็ตไม่ได้ XP อยู่แล้ว)`
      ].join("\n"),
      true
    );
  }
});
