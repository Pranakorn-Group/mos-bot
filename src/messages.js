// Every text the two bots show to members, in one place. Wording is the owner's final copy.
//
// A line is a string or a list of parts. A part with a {blank} that has no value is left out,
// and a line with no parts left is left out, so an unfilled blank never reaches a customer.
// Blanks the owner fills later come from settings (`/support-setup`), for example the channel
// links {pay_channel} or the claim terms {claim_terms}.

const OWNER_BLANKS = {
  pay_channel: "ห้องวิธีชำระเงิน",
  status_channel: "ห้องสถานะร้าน",
  review_channel: "ห้องรีวิวลูกค้า",
  role_channel: "ห้องรับยศ",
  claim_terms: "เงื่อนไขการเคลม (ข้อความหรือลิงก์)",
  graphic_price: "ราคาและระยะเวลางานกราฟฟิก",
  web_packages: "ลิงก์แพ็กเกจหรือราคาเช่าเว็บ"
};
const CHANNEL_BLANKS = new Set(["pay_channel", "status_channel", "review_channel", "role_channel"]);

function fillPart(part, vars) {
  let missing = false;
  const text = part.replace(/\{(\w+)\}/g, (_, name) => {
    const value = vars[name];
    if (value == null || value === "") {
      missing = true;
      return "";
    }
    return String(value);
  });
  return missing ? null : text;
}

/** Joins the lines, leaving out every part whose blank has no value. */
function render(lines, vars = {}) {
  return lines
    .map((line) => (Array.isArray(line) ? line : [line]).map((part) => fillPart(part, vars)))
    .filter((parts) => parts[0] !== null && parts.some((part) => part))
    .map((parts) => parts.filter((part) => part !== null).join(""))
    .join("\n");
}

/** Owner blanks saved with /support-setup. Channel blanks become channel links. */
function ownerVars(store) {
  const vars = {};
  for (const name of Object.keys(OWNER_BLANKS)) {
    const value = store?.data?.getSetting(`msg:${name}`);
    if (value) vars[name] = CHANNEL_BLANKS.has(name) ? `<#${value}>` : value;
  }
  return vars;
}

const TEXT = {
  // 1) ticket panel
  panelTitle: "P5 SHOP | บริการ",
  panelBody: [
    "สั่งซื้อสินค้า สั่งทำกราฟฟิก ติดต่อเช่าเว็บ แจ้งปัญหา หรือสอบถาม",
    "เลือกเรื่องแล้วกดปุ่มด้านล่างได้เลยครับ 👇"
  ],
  // 2) short rules, posted under the banner before the panel
  rules: [
    "เปิดแล้วรอแอดมินตอบ อย่ากดปิด ticket ก่อนได้คำตอบ",
    "ticket เก่ายังไม่ปิด อย่าเปิดใหม่ และอย่ากดเปิดเล่น",
    "ไม่ต้องแท็กแอดมินซ้ำ บอทแท็กให้แล้ว สแปมอาจโดน Mute",
    "ได้ของแล้ว save ข้อมูลสินค้า (เช่น id netflix) ไว้ก่อนปิด ticket ปิดแล้วตามคืนยาก",
    "เวลาทำการดูที่ {status_channel}"
  ],
  // 3) greetings, one per ticket type
  greeting: {
    order: [
      "สวัสดีครับคุณ {user} ร้าน P5 SHOP ยินดีให้บริการครับ",
      "บอกสินค้ากับแพ็กเกจที่ต้องการได้เลย ถ้าเป็นแบบต่อเมลส่งอีเมลมาด้วย ถ้าเป็นตัวแทนแจ้งว่าราคาตัวแทน",
      ["ราคาดูที่ https://p5shop.in.th รอแอดมินแจ้งยอดก่อนแล้วค่อยโอน", " วิธีจ่ายอยู่ที่ {pay_channel}"]
    ],
    issue: [
      "สวัสดีครับคุณ {user} ส่งรายละเอียดมาก่อนได้เลยครับ",
      "สินค้าที่มีปัญหา วันที่ซื้อ เลขออเดอร์หรือสลิป ไอดีหรืออีเมลของสินค้า และอาการที่เจอ (มีภาพหน้าจอยิ่งดี)",
      "เงื่อนไขการเคลม: {claim_terms}"
    ],
    graphic: [
      "สวัสดีครับคุณ {user} เล่างานมาคร่าวๆ ได้เลยครับ",
      "งานอะไร ใช้ที่ไหน ขนาด ข้อความที่ต้องใส่ สไตล์ที่ชอบ (มีรูปตัวอย่างแนบมาได้) และต้องการวันไหน",
      "ราคาและระยะเวลา: {graphic_price}"
    ],
    web: [
      "สวัสดีครับคุณ {user} ร้าน P5 SHOP ยินดีให้บริการครับ",
      "เช่าใหม่: บอกว่าอยากได้เว็บไว้ทำอะไร มีโดเมนหรือยัง สนใจแพ็กเกจไหน {web_packages}",
      "ลูกค้าเดิม: บอกชื่อเว็บหรือโดเมนแล้วเล่าเรื่องได้เลย",
      "ห้องนี้จะอยู่กับเว็บของคุณไปตลอด ไม่ต้องกดปิด ticket ครับ"
    ]
  },
  alreadyOpen: ["คุณมี ticket เรื่องนี้เปิดอยู่แล้วที่ {channel} คุยต่อในนั้นได้เลยครับ"],
  staffNotice: ["ticket ใหม่: {type} จาก {user} · {staff_role}"],
  // 4) closing
  beforeClose: [
    "ขอบคุณที่ใช้บริการ P5 SHOP ครับ 🙏",
    ["อย่าลืม save ข้อมูลสินค้าไว้ก่อนปิด ticket", " ถ้าถูกใจฝากเครดิตที่ {review_channel} ด้วยครับ"],
    "ไม่มีอะไรแล้วกดปุ่ม \"ปิด ticket\" ได้เลย"
  ],
  closeConfirm: ["ปิด ticket นี้เลยไหมครับ ปิดแล้วเปิดกลับไม่ได้"],
  // 5) call admin button in an open ticket (pings the admin roles only)
  callAdmin: ["📣 คุณ {user} เรียกแอดมินครับ {staff_role}"],
  callAdminSent: "เรียกแอดมินให้แล้วครับ รอสักครู่นะครับ",
  callAdminWait: ["เพิ่งเรียกแอดมินไปครับ รออีก {minutes} นาทีค่อยกดใหม่ได้"],
  // 5b) "เลือกสินค้า" picker in order tickets (ephemeral, only the presser sees it)
  pickCategory: "เลือกหมวดสินค้าก่อนครับ",
  pickProduct: "เลือกสินค้าที่ต้องการครับ",
  pickPackage: ["เลือกแพ็กเกจของ {name} ครับ"],
  pickCategoryPlaceholder: "เลือกหมวดสินค้า",
  pickProductPlaceholder: "เลือกสินค้า",
  pickPackagePlaceholder: "เลือกแพ็กเกจ",
  pickOptionPrice: ["{price} บาท"],
  pickOptionCount: ["{count} รายการ"],
  pickOptionSoldOut: "หมด",
  pickMore: [["แสดงได้ไม่เกิน 25 รายการ", " ดูทั้งหมดได้ที่ {shop_url}"]],
  pickUnavailable: [["ตอนนี้ดึงรายการสินค้าไม่ได้ครับ", " ดูสินค้าได้ที่ {shop_url}", " แล้วพิมพ์บอกแอดมินในห้องนี้ได้เลย"]],
  pickStale: "รายการสินค้าเปลี่ยนไปแล้ว กดปุ่ม \"เลือกสินค้า\" ใหม่อีกครั้งครับ",
  pickSent: "ส่งสินค้าที่เลือกให้แอดมินในห้องแล้วครับ",
  // posted in the ticket for the admin; mentions nobody
  productChosen: ["🛒 ลูกค้าเลือก: {name} ราคา {price} บาท"],
  productChosenNoPrice: ["🛒 ลูกค้าเลือก: {name} (รอแอดมินแจ้งราคา)"],
  // 6) level-up
  levelUp: ["คุณ {user} พิมพ์จนอัพไปถึงเลเวล {level} แล้ว 🎉"],
  // 7) join and leave (leave uses the username: a member who left cannot be mentioned)
  join: [
    "ยินดีต้อนรับคุณ {user} เข้าสู่ P5 SHOP | ร้านขายของ",
    ["คุณเป็นสมาชิกคนที่ {count}", " กดรับยศได้ที่ {role_channel}"]
  ],
  leave: ["ลาก่อนคุณ {username} ไว้แวะมาใหม่นะครับ"],
  // 8) member role button
  rolePanel: ["กดปุ่มด้านล่างเพื่อรับยศสมาชิก แล้วจะเห็นห้องอื่นๆ ของร้าน"],
  roleGiven: "รับยศแล้วครับ",
  roleAlready: "คุณมียศนี้อยู่แล้วครับ",
  // 11) slip answers (never a full name or an account number)
  slipPass: ["✅ ตรวจสอบสำเร็จ ยอดเงิน {amount} บาท รอแอดมินส่งของสักครู่ครับ", "เวลาโอน: {time} · เลขอ้างอิง: {ref}"],
  slipMismatch: ["สลิปถูกต้อง แต่ยอด {amount} บาท ไม่ตรงกับที่ต้องชำระ ({expected} บาท) รอแอดมินเช็กให้ครับ"],
  slipUsed: ["สลิปนี้ใช้ไปแล้วครับ ถ้าคิดว่าผิดพลาดรอแอดมินเช็กให้"],
  slipWrongReceiver: [["บัญชีผู้รับในสลิปไม่ใช่บัญชีร้านครับ", " ดูช่องทางที่ถูกต้องที่ {pay_channel}"]],
  slipUnreadable: ["อ่านสลิปไม่ได้ครับ ส่งใหม่เป็นภาพเต็มที่เห็น QR ชัดๆ ไม่ครอป"],
  slipWait: ["ได้รับสลิปแล้วครับ รอแอดมินตรวจสักครู่"],
  slipTooFast: ["ส่งสลิปถี่เกินไปครับ รอแอดมินตรวจให้สักครู่"]
};

const BUTTON = {
  order: { label: "สั่งซื้อ", emoji: "🛒", primary: true },
  issue: { label: "แจ้งปัญหา/เคลม", emoji: "🔧" },
  graphic: { label: "กราฟฟิก", emoji: "🎨" },
  web: { label: "เช่าเว็บ", emoji: "🌐" },
  close: { label: "ปิด ticket", emoji: "🔒" },
  claim: { label: "รับเรื่อง", emoji: "🙋" },
  callAdmin: { label: "เรียกแอดมิน", emoji: "📣" },
  topup: { label: "เติมเงิน", emoji: "💰" },
  shopWeb: { label: "ดูสินค้าบนเว็บ", emoji: "🔗" },
  pickProduct: { label: "เลือกสินค้า", emoji: "🛍️" },
  closeAdmin: { label: "ปิดห้อง (แอดมิน)", emoji: "🔒" },
  member: { label: "รับยศสมาชิก", emoji: "✅" },
  slipRetry: { label: "ตรวจสลิปนี้อีกครั้ง (แอดมิน)", emoji: "🔁" }
};

module.exports = {
  BUTTON,
  OWNER_BLANKS,
  TEXT,
  ownerVars,
  render
};
