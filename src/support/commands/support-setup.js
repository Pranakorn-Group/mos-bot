const { createTextCommand, readOption } = require("../../commands/helpers");
const { respondInteraction } = require("../../utils/respond");
const { OWNER_BLANKS } = require("../../messages");

const CHANNEL_BLANKS = ["pay_channel", "status_channel", "review_channel", "role_channel"];
const TEXT_BLANKS = ["claim_terms", "graphic_price", "web_packages"];

module.exports = createTextCommand({
  name: "support-setup",
  imageKey: "support-setup",
  description: "ตั้งห้องต้อนรับ ห้องเลเวล ห้องที่ไม่ให้ XP และช่องว่างในข้อความ (แอดมิน)",
  permission: "admin",
  adminOnly: true,
  options: [
    { name: "welcome_channel", description: "ห้องข้อความต้อนรับ/ลาก่อน", type: "channel" },
    { name: "level_channel", description: "ห้องประกาศเลเวลอัป", type: "channel" },
    { name: "no_xp_channel", description: "เพิ่มห้องที่ไม่ให้ XP", type: "channel" },
    ...CHANNEL_BLANKS.map((name) => ({ name, description: `ลิงก์${OWNER_BLANKS[name]}ในข้อความ`, type: "channel" })),
    ...TEXT_BLANKS.map((name) => ({ name, description: `${OWNER_BLANKS[name]} (ไม่ตั้ง = ไม่แสดงบรรทัดนั้น)` })),
    {
      name: "clear",
      description: "ล้างช่องว่างที่ตั้งไว้ (บรรทัดนั้นจะไม่แสดง)",
      choices: [...CHANNEL_BLANKS, ...TEXT_BLANKS].map((name) => ({ name, value: name }))
    }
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
    for (const name of [...CHANNEL_BLANKS, ...TEXT_BLANKS]) {
      const value = readOption(context, name);
      if (value) data.setSetting(`msg:${name}`, String(value).trim().slice(0, 300));
    }
    const clear = readOption(context, "clear");
    if (clear && OWNER_BLANKS[clear]) data.setSetting(`msg:${clear}`, null);

    const ignored = data.getJsonSetting("level_ignore_channels", []).map((id) => `<#${id}>`).join(" ") || "-";
    const blank = (name) => {
      const value = data.getSetting(`msg:${name}`);
      if (!value) return `${name}: - (ไม่แสดง)`;
      return `${name}: ${CHANNEL_BLANKS.includes(name) ? `<#${value}>` : value}`;
    };
    await respondInteraction(
      context.interaction,
      [
        `ห้องต้อนรับ: <#${data.getSetting("welcome_channel", "997090739488051200")}> (${data.isEnabled("welcome") ? "เปิด" : "ปิด"})`,
        `ห้องเลเวล: <#${data.getSetting("level_channel", "997090748145090622")}> (${data.isEnabled("levels") ? "เปิด" : "ปิด"})`,
        `ห้องไม่ให้ XP: ${ignored} (ticket ไม่ได้ XP อยู่แล้ว)`,
        "ช่องว่างในข้อความ:",
        ...[...CHANNEL_BLANKS, ...TEXT_BLANKS].map(blank)
      ].join("\n"),
      true
    );
  }
});
