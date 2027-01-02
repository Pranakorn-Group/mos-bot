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

// Server custom emojis of P5 SHOP (the owner wants these, never default emojis).
// The bots are members of the server, so they may use them in messages and on buttons.
const EMOJI = {
  contact: "<:annouce:916912794748739624>",
  ask: "<:chatlinesendsent:916912999787266101>",
  shop: "<:market:874525494350086145>",
  claim: "<a:dangerinfo:855863517685350420>",
  web: "<:selunalogowhite:1516499961527668978>",
  graphic: "<:pencilpenwrite:916913703033647155>",
  close: "<:incorrectnonotnotcheck:916913350041026610>",
  take: "<:check:874524924604190770>",
  bell: "<a:abell:874524597955993620>",
  topup: "<a:moneycoins:912220569909489718>",
  link: "<a:arrow:881868436354002956>",
  reopen: "<:correctyescheck:916913044527935518>",
  remove: "<a:red_wrongnonotcheck:916148144088182866>",
  ok: "<a:checkmark:877039589104160838>",
  wait: "<a:wait:929921846512611368>",
  star: "<a:star:854292253933174794>",
  thanks: "<a:THANK:924941267731906570>",
  rule: "<:pin:874525329035776020>",
  price: "<:cashmoneycheck:916913842636865557>",
  note: "<:pencilpenwrite:916913703033647155>",
  warn: "<a:adangerr:855863492514676767>"
};

// Embed colour for every support-bot embed.
const COLOR = 0xef4444;

const TEXT = {
  // 1) ticket panel: one "ติดต่อแอดมิน" button, then a topic select (ephemeral)
  panelTitle: "P5 SHOP | ติดต่อแอดมิน",
  panelBody: [
    "สั่งซื้อสินค้า เคลมสินค้า สอบถาม หรือเช่าเว็บ",
    `กดปุ่ม **ติดต่อแอดมิน** ด้านล่าง แล้วเลือกเรื่องที่ต้องการได้เลยครับ`
  ],
  topicTitle: "ติดต่อแอดมินเรื่องอะไรครับ",
  topicBody: ["เลือกเรื่องจากเมนูด้านล่างได้เลย"],
  topicPlaceholder: "เลือกเรื่องที่ต้องการติดต่อ",
  topic: {
    ask: { label: "สอบถาม", description: "ถามเรื่องสินค้า ราคา หรือเรื่องอื่นๆ" },
    order: { label: "ซื้อของ", description: "เลือกสินค้าจากร้านแล้วเปิดห้องสั่งซื้อ" },
    issue: { label: "เคลมของ", description: "สินค้ามีปัญหา แจ้งเคลม" },
    web: { label: "เช่าเว็บ", description: "เช่าเว็บร้านค้ากับ Seluna" }
  },
  webTitle: "เช่าเว็บกับ Seluna",
  webBody: ["ดูแพ็กเกจและเริ่มเช่าเว็บได้ที่ {web_url}"],
  // 2) short rules, posted as an embed under the banner before the panel
  rulesTitle: "ข้อควรทราบก่อนเปิด ticket",
  rules: [
    "เปิดแล้วรอแอดมินตอบ อย่ากดปิด ticket ก่อนได้คำตอบ",
    "ticket เก่ายังไม่ปิด อย่าเปิดใหม่ และอย่ากดเปิดเล่น",
    "ไม่ต้องแท็กแอดมินซ้ำ บอทแท็กให้แล้ว สแปมอาจโดน Mute",
    "ได้ของแล้ว save ข้อมูลสินค้า (เช่น id netflix) ไว้ก่อนปิด ticket ปิดแล้วตามคืนยาก",
    "เวลาทำการดูที่ {status_channel}"
  ],
  // 3) greetings, one per ticket type
  greeting: {
    ask: [
      "สวัสดีครับคุณ {user} ร้าน P5 SHOP ยินดีให้บริการครับ",
      "พิมพ์คำถามไว้ได้เลย แอดมินจะรีบตอบครับ"
    ],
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
  opened: ["เปิด ticket แล้วที่ {channel}"],
  openFailed: "เปิด ticket ไม่สำเร็จ แจ้งแอดมินได้เลยครับ",
  staffNotice: ["ticket ใหม่: {type} จาก {user} · {staff_role}"],
  // 4) closing
  beforeClose: [
    `ขอบคุณที่ใช้บริการ P5 SHOP ครับ ${EMOJI.thanks}`,
    ["อย่าลืม save ข้อมูลสินค้าไว้ก่อนปิด ticket", " ถ้าถูกใจฝากเครดิตที่ {review_channel} ด้วยครับ"],
    "ไม่มีอะไรแล้วกดปุ่ม \"ปิด ticket\" ได้เลย"
  ],
  closeConfirm: ["ปิด ticket นี้เลยไหมครับ ปิดแล้วเปิดกลับไม่ได้"],
  // 5) call admin button in an open ticket (pings the admin roles only)
  callAdmin: [`${EMOJI.bell} คุณ {user} เรียกแอดมินครับ`],
  callAdminSent: "เรียกแอดมินให้แล้วครับ รอสักครู่นะครับ",
  callAdminWait: ["เพิ่งเรียกแอดมินไปครับ รออีก {minutes} นาทีค่อยกดใหม่ได้"],
  // 5b) product menu: shop products step by step (category, product, package), all embeds
  pickCategory: "เลือกหมวดสินค้า",
  pickCategoryBody: ["สินค้าทั้งหมดจากร้าน P5 SHOP เลือกหมวดจากเมนูด้านล่างได้เลยครับ"],
  pickProductBody: ["เลือกสินค้าจากเมนูด้านล่างได้เลยครับ"],
  pickPackageBody: ["เลือกแพ็กเกจจากเมนูด้านล่างได้เลยครับ"],
  pickCategoryPlaceholder: "เลือกหมวดสินค้า",
  pickProductPlaceholder: "เลือกสินค้า",
  pickPackagePlaceholder: "เลือกแพ็กเกจ",
  pickStep: ["ขั้นที่ {step}/3 · P5 SHOP"],
  pickOptionPrice: ["{price} บาท"],
  pickOptionFrom: ["เริ่ม {price} บาท"],
  pickOptionCount: ["{count} รายการ"],
  pickOptionSoldOut: "หมด",
  pickPageNext: ["หน้าถัดไป ({page}/{pages})"],
  pickPagePrev: ["หน้าก่อน ({page}/{pages})"],
  pickBack: "ย้อนกลับ",
  pickOpenRoom: "เปิดห้องสั่งซื้อเลย",
  pickOnWeb: "ดูบนเว็บ",
  pickUnavailable: [["ตอนนี้ดึงรายการสินค้าไม่ได้ครับ", " ดูสินค้าได้ที่ {shop_url}", " แล้วพิมพ์บอกแอดมินในห้องได้เลย"]],
  pickStale: "รายการสินค้าเปลี่ยนไปแล้ว เริ่มเลือกใหม่อีกครั้งครับ",
  pickSent: "ส่งสินค้าที่เลือกให้แอดมินในห้องแล้วครับ",
  pickSentRoom: ["ส่งสินค้าที่เลือกให้แอดมินแล้วที่ {channel}"],
  // posted in the ticket for the admin; mentions nobody
  productChosenTitle: "ลูกค้าเลือกสินค้า",
  productChosenWait: "รอแอดมินแจ้งราคา",
  productField: "สินค้า",
  packageField: "แพ็กเกจ",
  priceField: "ราคา",
  // 6) level-up
  levelUp: [`คุณ {user} พิมพ์จนอัพไปถึงเลเวล {level} แล้ว ${EMOJI.star}`],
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
  slipPass: [`${EMOJI.ok} ตรวจสอบสำเร็จ ยอดเงิน {amount} บาท รอแอดมินส่งของสักครู่ครับ`, "เวลาโอน: {time} · เลขอ้างอิง: {ref}"],
  slipMismatch: ["สลิปถูกต้อง แต่ยอด {amount} บาท ไม่ตรงกับที่ต้องชำระ ({expected} บาท) รอแอดมินเช็กให้ครับ"],
  slipUsed: ["สลิปนี้ใช้ไปแล้วครับ ถ้าคิดว่าผิดพลาดรอแอดมินเช็กให้"],
  slipWrongReceiver: [["บัญชีผู้รับในสลิปไม่ใช่บัญชีร้านครับ", " ดูช่องทางที่ถูกต้องที่ {pay_channel}"]],
  slipUnreadable: ["อ่านสลิปไม่ได้ครับ ส่งใหม่เป็นภาพเต็มที่เห็น QR ชัดๆ ไม่ครอป"],
  slipWait: ["ได้รับสลิปแล้วครับ รอแอดมินตรวจสักครู่"],
  slipTooFast: ["ส่งสลิปถี่เกินไปครับ รอแอดมินตรวจให้สักครู่"]
};

const BUTTON = {
  contact: { label: "ติดต่อแอดมิน", emoji: EMOJI.contact, primary: true },
  ask: { label: "สอบถาม", emoji: EMOJI.ask },
  order: { label: "ซื้อของ", emoji: EMOJI.shop, primary: true },
  issue: { label: "เคลมของ", emoji: EMOJI.claim },
  graphic: { label: "กราฟฟิก", emoji: EMOJI.graphic },
  web: { label: "เช่าเว็บ", emoji: EMOJI.web },
  close: { label: "ปิด ticket", emoji: EMOJI.close },
  claim: { label: "รับเรื่อง", emoji: EMOJI.take },
  callAdmin: { label: "เรียกแอดมิน", emoji: EMOJI.bell },
  topup: { label: "เติมเงิน", emoji: EMOJI.topup },
  shopWeb: { label: "ดูสินค้าบนเว็บ", emoji: EMOJI.link },
  pickProduct: { label: "เลือกสินค้า", emoji: EMOJI.shop },
  closeAdmin: { label: "ปิดห้อง (แอดมิน)", emoji: EMOJI.close },
  reopen: { label: "เปิดอีกครั้ง", emoji: EMOJI.reopen },
  remove: { label: "ลบห้อง", emoji: EMOJI.remove },
  member: { label: "รับยศสมาชิก", emoji: EMOJI.ok },
  slipRetry: { label: "ตรวจสลิปนี้อีกครั้ง (แอดมิน)", emoji: EMOJI.wait }
};

module.exports = {
  BUTTON,
  COLOR,
  EMOJI,
  OWNER_BLANKS,
  TEXT,
  ownerVars,
  render
};
