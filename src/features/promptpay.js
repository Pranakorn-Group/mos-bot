const { P5_DEFAULTS } = require("../config");

// The receiver is a setting in SQLite; the old built-in value is only the fallback.
function promptPayId(store) {
  return store?.data?.getSetting("promptpay_id") || P5_DEFAULTS.promptpayId;
}

function promptPayQrUrl(store, amount) {
  return `https://promptpay.io/${promptPayId(store)}/${amount}`;
}

/** Shows only the last 4 digits, e.g. xxxxxxxxx1234. */
function maskId(value) {
  const digits = String(value || "").replace(/\D/g, "");
  return digits.length > 4 ? `${"x".repeat(digits.length - 4)}${digits.slice(-4)}` : "xxxx";
}

module.exports = {
  maskId,
  promptPayId,
  promptPayQrUrl
};
