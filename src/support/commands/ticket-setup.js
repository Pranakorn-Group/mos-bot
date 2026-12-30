const { ChannelType } = require("discord.js");
const { createTextCommand, readOption } = require("../../commands/helpers");
const { respondInteraction } = require("../../utils/respond");
const { TYPES, adminRoles } = require("../tickets");

module.exports = createTextCommand({
  name: "ticket-setup",
  imageKey: "support-ticket-setup",
  description: "ตั้งหมวดห้อง ห้อง transcript และยศแอดมินของ ticket (แอดมิน)",
  permission: "admin",
  adminOnly: true,
  options: [
    { name: "category", description: "หมวดที่ใช้สร้างห้อง ticket (ทุกเรื่อง)", type: "channel" },
    { name: "log", description: "ห้องแอดมินสำหรับ transcript", type: "channel" },
    { name: "admin_role", description: "เพิ่มยศแอดมินที่เห็นและถูกเรียกใน ticket", type: "role" },
    { name: "clear_roles", description: "ล้างยศแอดมินที่ตั้งไว้ (กลับเป็นค่าเริ่มต้น)", type: "boolean" },
    {
      name: "type",
      description: "ใช้กับ type_category: เรื่องที่จะแยกหมวด",
      choices: Object.entries(TYPES).map(([value, t]) => ({ name: t.label, value }))
    },
    { name: "type_category", description: "หมวดแยกของเรื่องที่เลือก (ไม่ตั้ง = ใช้หมวดรวม)", type: "channel" },
    { name: "clear_type_category", description: "ล้างหมวดแยกของเรื่องที่เลือก", type: "boolean" }
  ],
  async execute(context) {
    const data = context.store.data;
    const options = context.interaction.options;
    const isCategory = (name) => {
      const channel = options.getChannel(name);
      if (channel?.type !== ChannelType.GuildCategory) throw new Error(`${name} ต้องเป็นหมวดหมู่ (Category)`);
      return String(channel.id);
    };
    if (readOption(context, "category")) data.setSetting("ticket_category", isCategory("category"));
    const log = readOption(context, "log");
    if (log) data.setSetting("ticket_log_channel", String(log));
    if (readOption(context, "clear_roles")) data.setSetting("ticket_admin_roles", null);
    const role = readOption(context, "admin_role");
    if (role) {
      const current = data.getJsonSetting("ticket_admin_roles", []);
      if (!current.includes(String(role))) current.push(String(role));
      data.setSetting("ticket_admin_roles", current);
    }
    const type = readOption(context, "type");
    const wantsType = readOption(context, "type_category") || readOption(context, "clear_type_category");
    if (wantsType && !TYPES[type]) throw new Error("เลือก type ด้วยว่าจะแยกหมวดให้เรื่องไหน");
    if (readOption(context, "type_category")) data.setSetting(`ticket_category:${type}`, isCategory("type_category"));
    if (readOption(context, "clear_type_category")) data.setSetting(`ticket_category:${type}`, null);

    const show = (id) => (id ? `<#${id}>` : "-");
    await respondInteraction(
      context.interaction,
      [
        `หมวดรวม: ${show(data.getSetting("ticket_category"))}`,
        ...Object.entries(TYPES).map(([key, t]) => {
          const own = data.getSetting(`ticket_category:${key}`);
          return `- ${t.label}: ${own ? show(own) : "ใช้หมวดรวม"}`;
        }),
        `ห้อง transcript: ${show(data.getSetting("ticket_log_channel"))}`,
        `ยศแอดมิน: ${adminRoles(context.store).map((id) => `<@&${id}>`).join(" ")}`,
        `ระบบ ticket: ${data.isEnabled("tickets") ? "เปิด" : "ปิด"}`
      ].join("\n"),
      true
    );
  }
});
