const { createTextCommand, readOption } = require("../commands/helpers");
const { respondInteraction } = require("../utils/respond");
const { maskId, promptPayId } = require("../features/promptpay");
const { shopReceivers } = require("../features/slips/check");

// Settings for /pay, /qrpay and the slip check. Answers never show full account numbers.
module.exports = createTextCommand({
  name: "slip-setup",
  imageKey: "slip-setup",
  description: "ตั้งค่าบัญชีรับเงินและการตรวจสลิป (แอดมิน)",
  permission: "admin",
  adminOnly: true,
  options: [
    { name: "promptpay", description: "เลขพร้อมเพย์ของร้าน (ใช้กับ /pay /qrpay และตรวจสลิป)" },
    { name: "bank", description: "บัญชีธนาคารเพิ่ม รูปแบบ รหัสธนาคาร:เลขบัญชี เช่น 01004:1234567890" },
    { name: "admin_role", description: "ยศที่ถูกเรียกเมื่อสลิปต้องให้แอดมินดู", type: "role" },
    { name: "extra_category", description: "หมวดห้องเพิ่มที่ให้ตรวจสลิป (เช่นหมวดทิกเก็ตเดิม)", type: "channel" },
    { name: "clear_categories", description: "ล้างหมวดห้องเพิ่มทั้งหมด", type: "boolean" }
  ],
  async execute(context) {
    if (context.type !== "slash") throw new Error("ใช้เป็น slash command เท่านั้น");
    const data = context.store.data;
    const promptpay = readOption(context, "promptpay");
    const bank = readOption(context, "bank");
    const role = readOption(context, "admin_role");
    const category = readOption(context, "extra_category");

    if (promptpay) {
      const digits = String(promptpay).replace(/\D/g, "");
      if (![10, 13, 15].includes(digits.length)) throw new Error("เลขพร้อมเพย์ต้องมี 10, 13 หรือ 15 หลัก");
      data.setSetting("promptpay_id", digits);
    }
    if (bank) {
      const match = /^(\d{5}):(\d{6,20})$/.exec(String(bank).replace(/[\s-]/g, ""));
      if (!match) throw new Error("รูปแบบบัญชีธนาคารไม่ถูกต้อง");
      const list = shopReceivers(context.store).filter((r) => r.accountNumber !== match[2]);
      list.push({ accountType: match[1], accountNumber: match[2] });
      data.setSetting("slip_receivers", list);
    }
    if (role) data.setSetting("slip_admin_role", String(role));
    if (readOption(context, "clear_categories")) data.setSetting("slip_categories", []);
    if (category) {
      const list = data.getJsonSetting("slip_categories", []);
      if (!list.includes(String(category))) list.push(String(category));
      data.setSetting("slip_categories", list);
    }

    const receivers = shopReceivers(context.store).map((r) => `${r.accountType}:${maskId(r.accountNumber)}`).join(", ");
    const categories = data.getJsonSetting("slip_categories", []).map((id) => `<#${id}>`).join(", ") || "-";
    const keyReady = Boolean(context.config.slip.appKey());
    await respondInteraction(
      context.interaction,
      [
        `พร้อมเพย์ที่ใช้: ${maskId(promptPayId(context.store))}${data.getSetting("promptpay_id") ? "" : " (ค่าเดิมในโค้ด)"}`,
        `บัญชีที่รับสลิป: ${receivers || "-"}`,
        `ยศแอดมิน: <@&${data.getSetting("slip_admin_role", "870581056426901526")}>`,
        `หมวดห้องเพิ่ม: ${categories}`,
        `คีย์ตรวจสลิป: ${keyReady ? "พร้อม" : "ยังไม่มี"}`,
        `ตรวจสลิป: ${data.isEnabled("slip_check") ? "เปิด" : "ปิด"}`
      ].join("\n"),
      true
    );
  }
});
