// Pings admins under the Seluna backend's Discord webhook alerts.
// The backend only posts an embed (no @mention), so the bot adds the ping
// that the old "HMPR Alert" message used to have.

const ORDER_TITLE_PATTERN = /คำสั่งซื้อใหม่|ชำระเงิน|เติมเงิน|ยกเลิก/;

function shouldPing(message, alertConfig) {
  if (!alertConfig?.channelId || !alertConfig.mention) return false;
  if (message.channelId !== alertConfig.channelId || !message.webhookId) return false;

  const titles = (message.embeds || []).map((embed) => embed.title || "");
  // Without the Message Content intent embeds arrive empty; ping anyway in that case.
  return titles.length === 0 || titles.some((title) => ORDER_TITLE_PATTERN.test(title));
}

async function handleMessage(message, { config }) {
  const alert = config.orderAlert;
  if (!shouldPing(message, alert)) return false;

  const ordersUrl = config.seluna?.shopUrl ? `${config.seluna.shopUrl}/backend/orders` : null;
  const content = `${alert.mention} มีรายการใหม่เข้ามา ✔${ordersUrl ? ` จัดการได้ที่ ${ordersUrl}` : ""}`;

  await message
    .reply({ content, allowedMentions: { parse: ["users", "roles"], repliedUser: false } })
    .catch((error) => console.error("Failed to ping order alert:", error.message));
  return true;
}

module.exports = {
  handleMessage,
  shouldPing
};
