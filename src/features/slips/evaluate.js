// Decides what a provider answer means for the shop. Accept only when every rule passes;
// anything unclear goes to an admin. Never guesses.

const CODE_TEXT = {
  "200401": "บัญชีผู้รับไม่ใช่บัญชีของร้าน",
  "200403": "วันที่โอนไม่อยู่ในช่วงที่รับ",
  "200404": "ธนาคารยังไม่พบรายการนี้",
  "200500": "สลิปเสียหรือไม่ใช่สลิปจริง",
  "200501": "สลิปนี้เคยถูกตรวจที่อื่นมาแล้ว",
  "200502": "ธนาคารขัดข้องชั่วคราว",
  "400001": "อ่าน QR ในสลิปไม่ได้",
  "400003": "QR ไม่มีเลขอ้างอิงรายการ",
  PN_UNVERIFIED: "ระบบตรวจยังยืนยันสลิปนี้ไม่ได้",
  PN_TIMEOUT: "ระบบตรวจสลิปตอบช้าเกินไป",
  PN_UNREACHABLE: "ติดต่อระบบตรวจสลิปไม่ได้",
  PN_PROVIDER_UNAVAILABLE: "ระบบตรวจสลิปขัดข้องชั่วคราว",
  PN_NO_KEY: "ยังไม่ได้ตั้งค่าคีย์ระบบตรวจสลิป",
  PN_BAD_ANSWER: "ระบบตรวจสลิปตอบรูปแบบที่ไม่รู้จัก"
};

const CLOCK_SKEW_MS = 10 * 60_000;
const digits = (value) => String(value || "").replace(/\D/g, "");

/** Masked number like xxx-x-x5366-x: same length, at least 3 visible digits, all visible digits equal. */
function maskMatches(masked, full) {
  if (!masked || !full) return false;
  const m = String(masked).replace(/[^0-9xX*]/g, "");
  const f = digits(full);
  if (!f || m.length !== f.length) return false;
  let seen = 0;
  for (let i = 0; i < m.length; i += 1) {
    if (!/\d/.test(m[i])) continue;
    if (m[i] !== f[i]) return false;
    seen += 1;
  }
  return seen >= 3;
}

function visibleDigits(masked) {
  return (String(masked || "").match(/\d/g) || []).length;
}

/** "match" = to the shop, "wrong" = clearly someone else, "unknown" = cannot tell. */
function receiverStatus(receiver, receivers) {
  const fields = [receiver?.proxyAccount, receiver?.bankAccount].filter(Boolean);
  if (fields.some((masked) => receivers.some((r) => maskMatches(masked, r.accountNumber)))) return "match";
  if (fields.some((masked) => visibleDigits(masked) >= 3)) return "wrong";
  return "unknown";
}

/**
 * @returns {{kind:"OK", satang:number, transRef:string, at:Date, amount:"match"|"mismatch"|"none"}
 *   | {kind:"WRONG_RECEIVER"|"REJECT"|"REVIEW", reason:string}}
 */
function evaluateSlip(result, { receivers, notBefore, now, openAmountSatang = null }) {
  const { code, data } = result;
  if (code === "200500") return { kind: "REJECT", reason: CODE_TEXT[code] };
  if (code === "200401") return { kind: "WRONG_RECEIVER", reason: CODE_TEXT[code] };
  if (code !== "200200") return { kind: "REVIEW", reason: CODE_TEXT[code] || `ตรวจไม่สำเร็จ (${code})` };

  const transRef = data?.transRef?.trim();
  if (!transRef) return { kind: "REVIEW", reason: "สลิปไม่มีเลขอ้างอิง" };
  const satang = data.amountSatang;
  if (!Number.isInteger(satang) || satang <= 0) return { kind: "REVIEW", reason: "อ่านยอดเงินจากสลิปไม่ได้" };
  const at = data.dateTime ? new Date(data.dateTime) : null;
  if (!at || Number.isNaN(at.getTime())) return { kind: "REVIEW", reason: "อ่านเวลาโอนไม่ได้" };
  if (at.getTime() > now.getTime() + CLOCK_SKEW_MS) return { kind: "REVIEW", reason: "เวลาโอนอยู่ในอนาคต" };
  if (at.getTime() < notBefore.getTime()) return { kind: "REVIEW", reason: "เวลาโอนเก่ากว่าช่วงที่รับ" };

  const to = receiverStatus(data.receiver, receivers);
  if (to === "wrong") return { kind: "WRONG_RECEIVER", reason: CODE_TEXT["200401"] };
  if (to !== "match") return { kind: "REVIEW", reason: "ยืนยันบัญชีผู้รับจากสลิปไม่ได้" };

  const amount = openAmountSatang == null ? "none" : satang === openAmountSatang ? "match" : "mismatch";
  return { kind: "OK", satang, transRef, at, amount };
}

/** Receivers come from the `slip_receivers` setting, else from the PromptPay id. */
function promptPayReceiver(id) {
  const number = digits(id);
  const type = number.length === 13 ? "02003" : number.length === 10 ? "02001" : number.length === 15 ? "02004" : null;
  return type ? { accountType: type, accountNumber: number } : null;
}

module.exports = {
  CODE_TEXT,
  evaluateSlip,
  maskMatches,
  promptPayReceiver,
  receiverStatus
};
