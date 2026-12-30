// /feature: an admin turns one feature of this bot on or off. Stored in SQLite, all OFF at first.
const { createTextCommand, readOption } = require("../commands/helpers");
const { respondInteraction, respondPrefix } = require("../utils/respond");
const { FEATURES } = require("../storage/shop-data");

function createFeatureCommand(names) {
  return createTextCommand({
    name: "feature",
    imageKey: "feature",
    description: "เปิด/ปิดฟีเจอร์ของบอทนี้ (แอดมิน)",
    permission: "admin",
    adminOnly: true,
    options: [
      { name: "name", description: "ฟีเจอร์", choices: names.map((name) => ({ name, value: name })) },
      { name: "state", description: "on หรือ off", choices: [{ name: "on", value: "on" }, { name: "off", value: "off" }] }
    ],
    async execute(context) {
      const name = readOption(context, "name", 0);
      const state = readOption(context, "state", 1);
      const data = context.store.data;
      let text;
      if (name && state) {
        if (!names.includes(name)) throw new Error(`ไม่รู้จักฟีเจอร์ ${name}`);
        if (!["on", "off"].includes(state)) throw new Error("state ต้องเป็น on หรือ off");
        data.setEnabled(name, state === "on", context.user.id);
        text = `ตั้ง ${name} = ${state} แล้ว`;
      } else {
        text = names.map((n) => `${data.isEnabled(n) ? "🟢 on " : "⚪ off"}  ${n}  ${FEATURES[n]}`).join("\n");
      }
      if (context.type === "slash") await respondInteraction(context.interaction, text, true);
      else await respondPrefix(context.message, text);
    }
  });
}

module.exports = {
  createFeatureCommand
};
