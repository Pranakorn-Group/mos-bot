const { ChannelType } = require("discord.js");
const { createTextCommand, readOption } = require("../../commands/helpers");
const { respondInteraction } = require("../../utils/respond");
const { adminRoles } = require("../tickets");

module.exports = createTextCommand({
  name: "ticket-setup",
  imageKey: "support-ticket-setup",
  description: "ตั้งหมวดห้อง ห้อง transcript และยศแอดมินของทิกเก็ต (แอดมิน)",
  permission: "admin",
  adminOnly: true,
  options: [
    { name: "category", description: "หมวดที่ใช้สร้างห้องทิกเก็ต", type: "channel" },
    { name: "log", description: "ห้องแอดมินสำหรับ transcript", type: "channel" },
    { name: "admin_role", description: "เพิ่มยศแอดมินที่เห็นและถูกเรียกในทิกเก็ต", type: "role" },
    { name: "clear_roles", description: "ล้างยศแอดมินที่ตั้งไว้ (กลับเป็นค่าเริ่มต้น)", type: "boolean" }
  ],
  async execute(context) {
    const data = context.store.data;
    const category = readOption(context, "category");
    const log = readOption(context, "log");
    const role = readOption(context, "admin_role");
    if (category) {
      const channel = context.interaction.options.getChannel("category");
      if (channel?.type !== ChannelType.GuildCategory) throw new Error("category ต้องเป็นหมวดหมู่ (Category)");
      data.setSetting("ticket_category", String(category));
    }
    if (log) data.setSetting("ticket_log_channel", String(log));
    if (readOption(context, "clear_roles")) data.setSetting("ticket_admin_roles", null);
    if (role) {
      const current = data.getJsonSetting("ticket_admin_roles", []);
      if (!current.includes(String(role))) current.push(String(role));
      data.setSetting("ticket_admin_roles", current);
    }
    const show = (id, prefix = "#") => (id ? `<${prefix}${id}>` : "-");
    await respondInteraction(
      context.interaction,
      [
        `หมวดห้องทิกเก็ต: ${show(data.getSetting("ticket_category"))}`,
        `ห้อง transcript: ${show(data.getSetting("ticket_log_channel"))}`,
        `ยศแอดมิน: ${adminRoles(context.store).map((id) => `<@&${id}>`).join(" ")}`,
        `ระบบทิกเก็ต: ${data.isEnabled("tickets") ? "เปิด" : "ปิด"}`
      ].join("\n"),
      true
    );
  }
});
