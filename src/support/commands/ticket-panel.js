const { MessageFlags } = require("discord.js");
const { createTextCommand, readOption } = require("../../commands/helpers");
const { respondInteraction } = require("../../utils/respond");
const { panelPayload, rulesPayload } = require("../tickets");

const BANNER_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const BANNER_MAX_BYTES = 10 * 1024 * 1024;

module.exports = createTextCommand({
  name: "ticket-panel",
  imageKey: "support-ticket-panel",
  description: "ส่งแบนเนอร์ (ถ้าแนบ) กฎสั้นๆ และปุ่มติดต่อแอดมินในห้องนี้ (แอดมิน)",
  permission: "admin",
  adminOnly: true,
  options: [
    { name: "banner", description: "รูปแบนเนอร์ที่จะโพสต์ไว้บนสุด (ไม่ใส่ก็ได้)", type: "attachment" },
    { name: "rules", description: "โพสต์กฎสั้นๆ ก่อนแผงปุ่ม (ค่าเริ่มต้น: โพสต์)", type: "boolean" }
  ],
  async execute(context) {
    if (!context.store.data.isEnabled("tickets")) throw new Error("เปิดระบบก่อนด้วย /feature name:tickets state:on");
    // Posting a banner can take longer than Discord's 3 seconds, so answer "thinking" first;
    // respondInteraction then fills in that reply.
    const interaction = context.interaction;
    if (context.type === "slash" && !interaction.deferred && !interaction.replied) {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    }
    const channel = interaction.channel;
    const banner = readOption(context, "banner");
    if (banner) {
      const type = String(banner.contentType || "").split(";")[0].toLowerCase();
      if (!BANNER_TYPES.has(type)) throw new Error("แบนเนอร์ต้องเป็นรูป PNG, JPEG, GIF หรือ WebP");
      if (banner.size > BANNER_MAX_BYTES) throw new Error("แบนเนอร์ใหญ่เกิน 10 MB");
      await channel.send({ files: [{ attachment: banner.url, name: banner.name || "banner.png" }] });
    }
    const rules = rulesPayload(context.store);
    if (readOption(context, "rules") !== false && rules) await channel.send(rules);
    await channel.send(panelPayload());
    await respondInteraction(context.interaction, "ส่งแผง ticket แล้ว", true);
  }
});
