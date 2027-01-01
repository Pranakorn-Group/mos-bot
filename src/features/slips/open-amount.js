// /pay, /spay and /qrpay remember the amount they asked for in that channel, so a slip
// posted there can be compared with it. Never throws: the payment message must still go out.
function toSatang(amount) {
  const satang = Math.round(Number(amount) * 100);
  return Number.isSafeInteger(satang) && satang > 0 ? satang : null;
}

function rememberOpenAmount(context, amount) {
  try {
    const channelId = context.interaction?.channelId ?? context.message?.channelId ?? null;
    const satang = toSatang(amount);
    if (!channelId || !context.guildId || !satang || !context.store?.data) return;
    context.store.data.openPayment(channelId, {
      guildId: context.guildId,
      amountSatang: satang,
      createdBy: context.user?.id ?? null
    });
  } catch (error) {
    console.error("Could not remember the open amount:", error.message);
  }
}

module.exports = {
  rememberOpenAmount,
  toSatang
};
