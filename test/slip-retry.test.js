const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PrefixStore } = require("../src/storage/prefix-store");
const {
  announceStuck,
  claimEffect,
  createSlipChecker,
  formatOutcome,
  handleRetryInteraction,
  qrHash
} = require("../src/features/slips/check");
const { readAnswer } = require("../src/features/slips/pranakorn");

// Made-up slips, ids and answers only. No network, no Discord.
const GUILD = "100000000000000001";
const CUSTOMER = "200000000000000001";
const ADMIN_ROLE = "870581056426901526";
const TICKET = "300000000000000001";
const fakeQr = (n) => `00460006000001010301402250FAKE${String(n).padStart(20, "0")}5102TH9104ABCD`;

function makeStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mos-bot-retry-"));
  const store = new PrefixStore(path.join(dir, "bot.sqlite"), ".");
  store.data.setSetting("promptpay_id", "0800000001");
  return store;
}

function clock(start = Date.now()) {
  let t = start;
  return { now: () => new Date(t), advance: (ms) => { t += ms; } };
}

const ok = (ref = "FAKEREF9001", at = new Date()) => ({
  code: "200200",
  data: { transRef: ref, dateTime: at.toISOString(), amountSatang: 50_000, receiver: { proxyAccount: "xxx-xxx-0001", bankAccount: null } }
});

/** Answers from a list, one per call; counts calls. */
function scripted(...answers) {
  const calls = [];
  const verify = async (qr) => {
    calls.push(qr);
    const next = answers[Math.min(calls.length - 1, answers.length - 1)];
    return typeof next === "function" ? next() : next;
  };
  return { verify, calls };
}

const slip = (qr) => ({ qr, guildId: GUILD, channelId: TICKET, userId: CUSTOMER, messageId: "m1" });
const total = (store) => store.data.totalFor(GUILD, CUSTOMER).totalSatang;

test("answers the provider never billed release the claim, so the same slip can be checked again", async () => {
  const unbilled = [
    "PN_NO_KEY",
    "PN_UNREACHABLE",
    "PN_PROVIDER_UNAVAILABLE",
    "PN_AUTH_INVALID_CREDENTIALS",
    "PN_AUTH_KEY_REVOKED",
    "PN_INSUFFICIENT_FUNDS",
    "PN_IP_NOT_ALLOWED",
    "PN_APP_DISABLED",
    "PN_VALIDATION_FAILED",
    "PN_INTERNAL",
    "HTTP429",
    "HTTP500",
    "400001"
  ];
  let n = 100;
  for (const code of unbilled) {
    const store = makeStore();
    n += 1;
    const { verify, calls } = scripted({ code, data: null }, ok(`FAKEREF${n}`));
    const checker = createSlipChecker({ store, verify });
    const first = await checker.checkQr(slip(fakeQr(n)));
    assert.equal(first.status, "RELEASED", code);
    const text = formatOutcome(first);
    assert.equal(text.admin, true, code);
    assert.ok(text.retryHash, `${code}: admin gets a retry button`);
    assert.doesNotMatch(text.content, /ใช้ไปแล้ว/, `${code}: never "already used"`);

    const second = await checker.checkQr(slip(fakeQr(n)));
    assert.equal(second.status, "OK", `${code}: the real slip passes afterwards`);
    assert.equal(calls.length, 2, code);
    assert.equal(total(store), 50_000, code);
  }
  assert.equal(claimEffect("200404"), "retry");
  assert.equal(claimEffect("200200"), "verdict");
});

test("HTTP 401, 402, 403 and 429 answers become unbilled codes", async () => {
  const res = (status, body) => ({ status, json: async () => body });
  for (const [status, body] of [
    [401, { code: "AUTH_INVALID_CREDENTIALS" }],
    [402, { code: "INSUFFICIENT_FUNDS" }],
    [403, { code: "IP_NOT_ALLOWED" }],
    [429, null],
    [500, { code: "INTERNAL" }]
  ]) {
    const { code } = await readAnswer(res(status, body));
    assert.equal(claimEffect(code), "release", `${status} -> ${code}`);
  }
});

test("billed answers without a verdict wait for an admin and are never re-sent by themselves", async () => {
  let n = 200;
  for (const code of ["PN_TIMEOUT", "PN_BAD_ANSWER", "PN_UNVERIFIED", "200404", "200502"]) {
    const store = makeStore();
    n += 1;
    const { verify, calls } = scripted({ code, data: null }, ok(`FAKEREF${n}`));
    const checker = createSlipChecker({ store, verify });

    const first = await checker.checkQr(slip(fakeQr(n)));
    assert.equal(first.status, "RETRY", code);

    // The customer posts it again: no second paid call, and still no "already used".
    const again = await checker.checkQr(slip(fakeQr(n)));
    assert.equal(again.status, "seen", code);
    assert.equal(calls.length, 1, `${code}: not re-sent automatically`);
    const text = formatOutcome(again);
    assert.doesNotMatch(text.content, /ใช้ไปแล้ว/, code);
    assert.equal(text.retryHash, qrHash(fakeQr(n)), `${code}: retry button again`);

    // The admin presses retry once: checked and counted once. A second press does nothing.
    const retried = await checker.retry(qrHash(fakeQr(n)));
    assert.equal(retried.status, "OK", code);
    assert.equal(checker.retry(qrHash(fakeQr(n))), null, `${code}: nothing left to retry`);
    assert.equal(calls.length, 2, code);
    assert.equal(total(store), 50_000, code);
    assert.equal(store.data.getSlip(qrHash(fakeQr(n))).qr_text, null, "a finished slip forgets the QR text");
  }
});

test("a pending row older than 2 minutes is stuck: one notice, one admin retry, counted once", async () => {
  const store = makeStore();
  const time = clock();
  const { verify, calls } = scripted(ok("FAKEREF3001"));
  const checker = createSlipChecker({ store, verify, now: time.now });
  const hash = qrHash(fakeQr(301));

  // A crash right after the claim: the row stays 'pending'.
  assert.equal(store.data.claimSlip({ qrHash: hash, qrText: fakeQr(301), guildId: GUILD, channelId: TICKET, userId: CUSTOMER, messageId: "m1", now: time.now() }), true);
  time.advance(60_000);
  assert.deepEqual(checker.takeStuck(), [], "not stuck after 1 minute");
  assert.equal(checker.retry(hash), null, "no retry while it may still be running");

  time.advance(90_000);
  const stuck = checker.takeStuck();
  assert.equal(stuck.length, 1);
  assert.deepEqual(checker.takeStuck(), [], "each stuck row is announced once");

  const result = await checker.retry(hash);
  assert.equal(result.status, "OK");
  assert.equal(checker.retry(hash), null);
  const resend = await checker.checkQr(slip(fakeQr(301)));
  assert.equal(resend.status, "seen");
  assert.match(formatOutcome(resend).content, /ใช้ไปแล้ว/);
  assert.equal(calls.length, 1);
  assert.equal(total(store), 50_000);
});

test("a customer re-sending a stuck slip gets the admin retry, not a new paid call", async () => {
  const store = makeStore();
  const time = clock();
  const { verify, calls } = scripted(ok("FAKEREF3101"));
  const checker = createSlipChecker({ store, verify, now: time.now });
  store.data.claimSlip({ qrHash: qrHash(fakeQr(311)), qrText: fakeQr(311), guildId: GUILD, channelId: TICKET, userId: CUSTOMER, messageId: "m1", now: time.now() });
  time.advance(3 * 60_000);
  const result = await checker.checkQr(slip(fakeQr(311)));
  assert.equal(result.status, "RETRY");
  assert.equal(calls.length, 0);
  assert.ok(formatOutcome(result).retryHash);
});

test("a late answer from the first check and an admin retry never count the same reference twice", async () => {
  const store = makeStore();
  const time = clock();
  let releaseFirst;
  const firstAnswer = new Promise((resolve) => { releaseFirst = resolve; });
  const { verify, calls } = scripted(() => firstAnswer, ok("FAKEREF4001"));
  const checker = createSlipChecker({ store, verify, now: time.now });
  const hash = qrHash(fakeQr(401));

  const first = checker.checkQr(slip(fakeQr(401)));
  await new Promise((resolve) => setImmediate(resolve));
  time.advance(3 * 60_000);
  assert.equal(checker.takeStuck().length, 1);
  const retried = await checker.retry(hash);
  releaseFirst(ok("FAKEREF4001"));
  const late = await first;

  assert.deepEqual([retried.status, late.status].sort(), ["OK", "duplicate_ref"]);
  assert.equal(calls.length, 2);
  assert.equal(total(store), 50_000, "one reference, one count");
});

function fakeButton({ customId, admin, channel }) {
  const replies = [];
  const updates = [];
  return {
    replies,
    updates,
    interaction: {
      isButton: () => true,
      customId,
      guild: { id: GUILD },
      member: {
        permissions: { has: () => false },
        roles: { cache: new Map(admin ? [[ADMIN_ROLE, {}]] : []) }
      },
      user: { id: admin ? "400000000000000001" : CUSTOMER },
      channel,
      reply: async (payload) => replies.push(payload),
      update: async (payload) => updates.push(payload)
    }
  };
}

test("only an admin can press the retry button, and it runs once", async () => {
  const store = makeStore();
  store.data.setEnabled("slip_check", true);
  const { verify, calls } = scripted({ code: "200404", data: null }, ok("FAKEREF5001"));
  const checker = createSlipChecker({ store, verify });
  await checker.checkQr(slip(fakeQr(501)));
  const customId = `p5s:retry:${qrHash(fakeQr(501))}`;
  const sent = [];
  const channel = { send: async (payload) => sent.push(payload) };

  const customer = fakeButton({ customId, admin: false, channel });
  assert.equal(await handleRetryInteraction(customer.interaction, { store, checker }), true);
  assert.match(customer.replies[0].content, /แอดมิน/);
  assert.equal(calls.length, 1, "a customer press never calls the API");

  const admin = fakeButton({ customId, admin: true, channel });
  await handleRetryInteraction(admin.interaction, { store, checker });
  assert.deepEqual(admin.updates[0].components, [], "the old button is removed");
  assert.equal(sent.length, 1);
  assert.match(sent[0].content, /ตรวจสอบสำเร็จ/);
  assert.equal(calls.length, 2);

  const again = fakeButton({ customId, admin: true, channel });
  await handleRetryInteraction(again.interaction, { store, checker });
  assert.equal(calls.length, 2, "a second press does nothing");
  assert.equal(total(store), 50_000);
});

test("stuck rows are announced to the ticket with the admin ping and a retry button", async () => {
  const store = makeStore();
  store.data.setEnabled("slip_check", true);
  const time = clock();
  const checker = createSlipChecker({ store, verify: scripted(ok()).verify, now: time.now });
  store.data.claimSlip({ qrHash: qrHash(fakeQr(601)), qrText: fakeQr(601), guildId: GUILD, channelId: TICKET, userId: CUSTOMER, messageId: "m1", now: time.now() });
  time.advance(3 * 60_000);
  const sent = [];
  const client = { channels: { fetch: async () => ({ isTextBased: () => true, send: async (p) => sent.push(p) }) } };
  assert.equal(await announceStuck({ client, store, checker }), 1);
  assert.equal(await announceStuck({ client, store, checker }), 0);
  assert.match(sent[0].content, new RegExp(`<@&${ADMIN_ROLE}>`));
  assert.deepEqual(sent[0].allowedMentions.roles, [ADMIN_ROLE]);
  assert.equal(sent[0].components.length, 1);
});
