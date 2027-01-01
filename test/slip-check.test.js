const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PrefixStore } = require("../src/storage/prefix-store");
const { FEATURES } = require("../src/storage/shop-data");
const { createSlipChecker, createSlipHandler, formatOutcome } = require("../src/features/slips/check");
const { requestBody, readAnswer } = require("../src/features/slips/pranakorn");
const { isSlipQr } = require("../src/features/slips/qr");

// Everything here is made up: no real slip, account, person or API.
const GUILD = "100000000000000001";
const CUSTOMER = "200000000000000001";
const OTHER = "200000000000000002";
const TICKET = "300000000000000001";
const SHOP_PHONE = "0800000001";
const fakeQr = (n) => `00460006000001010301402250FAKE${String(n).padStart(20, "0")}5102TH9104ABCD`;

function makeStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mos-bot-slip-"));
  const store = new PrefixStore(path.join(dir, "bot.sqlite"), ".");
  store.data.setSetting("promptpay_id", SHOP_PHONE);
  return store;
}

function answer({ ref = "FAKEREF0001", satang = 50_000, to = "xxx-xxx-0001", at = new Date(), code = "200200" } = {}) {
  return { code, data: { transRef: ref, dateTime: at.toISOString(), amountSatang: satang, receiver: { proxyAccount: to, bankAccount: null } } };
}

function fakeVerify(result, delayMs = 0) {
  const calls = [];
  const verify = async (qr, request) => {
    calls.push({ qr, request });
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    return typeof result === "function" ? result(qr, calls.length) : result;
  };
  return { verify, calls };
}

const slip = (qr, userId = CUSTOMER) => ({ qr, guildId: GUILD, channelId: TICKET, userId, messageId: "m1" });

test("every new feature switch is OFF on first start", () => {
  const store = makeStore();
  for (const name of Object.keys(FEATURES)) assert.equal(store.data.isEnabled(name), false, name);
});

test("the same slip posted twice in parallel is checked and counted once", async () => {
  const store = makeStore();
  const { verify, calls } = fakeVerify(answer(), 25);
  const checker = createSlipChecker({ store, verify });

  const results = await Promise.all([checker.checkQr(slip(fakeQr(1))), checker.checkQr(slip(fakeQr(1), OTHER))]);

  assert.equal(calls.length, 1, "only one paid API call");
  assert.deepEqual(results.map((r) => r.status).sort(), ["OK", "seen"]);
  assert.equal(store.data.totalFor(GUILD, CUSTOMER).totalSatang + store.data.totalFor(GUILD, OTHER).totalSatang, 50_000);
});

test("a reference already in the ledger never counts again, even from a different QR text", async () => {
  const store = makeStore();
  const { verify } = fakeVerify(answer({ ref: "FAKEREF0002" }));
  const checker = createSlipChecker({ store, verify });

  assert.equal((await checker.checkQr(slip(fakeQr(2)))).status, "OK");
  const second = await checker.checkQr(slip(fakeQr(3)));
  assert.equal(second.status, "duplicate_ref");
  assert.equal(store.data.totalFor(GUILD, CUSTOMER).totalSatang, 50_000);
  assert.equal(formatOutcome(second).admin, true);
});

test("a slip to someone else's account is refused and not recorded", async () => {
  const store = makeStore();
  const checker = createSlipChecker({ store, verify: fakeVerify(answer({ to: "xxx-xxx-9999" })).verify });
  const result = await checker.checkQr(slip(fakeQr(4)));
  assert.equal(result.status, "WRONG_RECEIVER");
  assert.equal(store.data.totalFor(GUILD, CUSTOMER).totalSatang, 0);
  assert.equal(formatOutcome(result).admin, true);

  const byProvider = createSlipChecker({ store, verify: fakeVerify({ code: "200401", data: null }).verify });
  assert.equal((await byProvider.checkQr(slip(fakeQr(5)))).status, "WRONG_RECEIVER");
});

test("the shop account is sent to the provider as the receiver condition", async () => {
  const store = makeStore();
  const { verify, calls } = fakeVerify(answer());
  await createSlipChecker({ store, verify }).checkQr(slip(fakeQr(6)));
  assert.deepEqual(calls[0].request.receivers, [{ accountType: "02001", accountNumber: SHOP_PHONE }]);
  const body = requestBody(fakeQr(6), calls[0].request);
  assert.match(body.checkCondition.checkDate.date, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
});

test("a wrong amount against the open /pay amount calls an admin and leaves it unpaid", async () => {
  const store = makeStore();
  store.data.openPayment(TICKET, { guildId: GUILD, amountSatang: 50_000, createdBy: "admin" });
  const checker = createSlipChecker({ store, verify: fakeVerify(answer({ satang: 45_000, ref: "FAKEREF0007" })).verify });

  const result = await checker.checkQr(slip(fakeQr(7)));
  assert.equal(result.status, "OK");
  assert.equal(result.amount, "mismatch");
  assert.ok(store.data.getOpenPayment(TICKET), "still open");
  const text = formatOutcome(result);
  assert.equal(text.admin, true);
  assert.match(text.content, /ไม่ตรง/);
  // The slip is real and to the shop, so it still counts in the accumulated total.
  assert.equal(store.data.totalFor(GUILD, CUSTOMER).totalSatang, 45_000);
});

test("the right amount closes the open amount once; a second slip cannot pay it again", async () => {
  const store = makeStore();
  store.data.openPayment(TICKET, { guildId: GUILD, amountSatang: 50_000, createdBy: "admin" });
  const { verify } = fakeVerify((qr, n) => answer({ ref: `FAKEREF10${n}` }));
  const checker = createSlipChecker({ store, verify });

  const first = await checker.checkQr(slip(fakeQr(8)));
  assert.equal(first.amount, "match");
  assert.equal(store.data.getOpenPayment(TICKET), null);
  assert.equal(formatOutcome(first).admin, false);

  const second = await checker.checkQr(slip(fakeQr(9)));
  assert.equal(second.amount, "none");
  assert.doesNotMatch(formatOutcome(second).content, /ตรงกับยอดที่ต้องชำระ/);
});

test("without an open amount the reply shows the amount but never says the order is paid", async () => {
  const store = makeStore();
  const result = await createSlipChecker({ store, verify: fakeVerify(answer({ satang: 123_450 })).verify }).checkQr(slip(fakeQr(10)));
  const { content, admin } = formatOutcome(result);
  assert.match(content, /ตรวจสอบสำเร็จ ยอดเงิน 1,234\.50 บาท/);
  assert.match(content, /เลขอ้างอิง: …EF0001/);
  assert.doesNotMatch(content, /FAKEREF0001/, "only a short reference");
  assert.doesNotMatch(content, /ชำระครบ|ตรงกับยอด/);
  assert.ok(!content.includes(SHOP_PHONE) && !content.includes("xxx-xxx"), "no account numbers");
  assert.equal(admin, true);
});

test("fake, future-dated, too old and unclear slips are never accepted", async () => {
  const store = makeStore();
  const fake = createSlipChecker({ store, verify: fakeVerify({ code: "200500", data: null }).verify });
  assert.equal((await fake.checkQr(slip(fakeQr(11)))).status, "REJECT");

  const future = createSlipChecker({ store, verify: fakeVerify(answer({ at: new Date(Date.now() + 3_600_000), ref: "F1" })).verify });
  assert.equal((await future.checkQr(slip(fakeQr(12)))).status, "REVIEW");

  const old = createSlipChecker({ store, verify: fakeVerify(answer({ at: new Date(Date.now() - 10 * 86_400_000), ref: "F2" })).verify });
  assert.equal((await old.checkQr(slip(fakeQr(13)))).status, "REVIEW");

  const dup = createSlipChecker({ store, verify: fakeVerify({ ...answer({ ref: "F3" }), code: "200501" }).verify });
  assert.equal((await dup.checkQr(slip(fakeQr(14)))).status, "REVIEW");

  const masked = createSlipChecker({ store, verify: fakeVerify(answer({ to: "xxx-xxx-xxxx", ref: "F4" })).verify });
  assert.equal((await masked.checkQr(slip(fakeQr(15)))).status, "REVIEW");

  assert.equal(store.data.totalFor(GUILD, CUSTOMER).totalSatang, 0);
});

test("a checked slip is never sent to the paid API again; an unreachable API can be retried", async () => {
  const store = makeStore();
  const fake = fakeVerify({ code: "200500", data: null });
  const checker = createSlipChecker({ store, verify: fake.verify });
  await checker.checkQr(slip(fakeQr(16)));
  assert.equal((await checker.checkQr(slip(fakeQr(16)))).status, "seen");
  assert.equal(fake.calls.length, 1);

  const down = fakeVerify({ code: "PN_UNREACHABLE", data: null });
  const retry = createSlipChecker({ store, verify: down.verify });
  await retry.checkQr(slip(fakeQr(17)));
  await retry.checkQr(slip(fakeQr(17)));
  assert.equal(down.calls.length, 2);
});

test("a QR that is not a bank slip is never sent to the API", async () => {
  const store = makeStore();
  const { verify, calls } = fakeVerify(answer());
  const result = await createSlipChecker({ store, verify }).checkQr(slip("https://example.com/pay"));
  assert.equal(result.status, "not_slip");
  assert.equal(calls.length, 0);
  assert.equal(isSlipQr(fakeQr(1)), true);
});

test("provider answers are normalised, duplicates are never a pass", async () => {
  const res = (status, body) => ({ status, json: async () => body });
  assert.equal((await readAnswer(res(200, { code: "200200", verified: true, duplicate: true }))).code, "200501");
  assert.equal((await readAnswer(res(200, { code: "200200", verified: false }))).code, "PN_UNVERIFIED");
  assert.equal((await readAnswer(res(200, { nonsense: 1 }))).code, "PN_BAD_ANSWER");
  assert.equal((await readAnswer(res(402, { code: "INSUFFICIENT_FUNDS" }))).code, "PN_INSUFFICIENT_FUNDS");
});

test("accumulated total is the sum of the ledger; import counts once; adjust needs a reason", () => {
  const store = makeStore();
  const data = store.data;
  assert.equal(data.importTotal({ guildId: GUILD, userId: CUSTOMER, amountSatang: 1_000_000, createdBy: "admin" }), true);
  assert.equal(data.importTotal({ guildId: GUILD, userId: CUSTOMER, amountSatang: 1_000_000, createdBy: "admin" }), false);
  data.addAdjustment({ guildId: GUILD, userId: CUSTOMER, amountSatang: -20_000, reason: "แก้ยอดผิด", createdBy: "admin" });
  assert.throws(() => data.addAdjustment({ guildId: GUILD, userId: CUSTOMER, amountSatang: 100, reason: " ", createdBy: "admin" }));
  assert.equal(data.totalFor(GUILD, CUSTOMER).totalSatang, 980_000);
});

test("the slip handler stays silent while slip_check is off, and outside ticket channels", async () => {
  const store = makeStore();
  const { verify, calls } = fakeVerify(answer());
  const handler = createSlipHandler({ store, checker: createSlipChecker({ store, verify }), fetchImpl: async () => { throw new Error("no network in tests"); } });
  const replies = [];
  const message = {
    guild: { id: GUILD },
    author: { id: CUSTOMER, bot: false },
    channel: { id: TICKET, parentId: null },
    channelId: TICKET,
    attachments: new Map([["a", { url: "https://cdn.discordapp.com/x.png", contentType: "image/png", size: 1000 }]]),
    reply: async (payload) => replies.push(payload)
  };
  assert.equal(await handler(message), false);
  store.data.setEnabled("slip_check", true);
  assert.equal(await handler(message), false, "not a ticket channel");
  assert.equal(replies.length, 0);
  assert.equal(calls.length, 0);
});
