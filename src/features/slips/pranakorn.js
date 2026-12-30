// Pranakorn Slip QR check. Docs: https://slip.pranakorn.co.th/docs
// Every 200xxx answer is billed, including fake and not-found slips, so callers claim the QR first.

const PATH = "/api/v1/verify/qr-code";
// The docs ask for at least 60 s on the primary host. The whole check stays under 100 s, which
// is below the 2 min after which check.js treats a pending row as stuck.
const PRIMARY_MS = 60_000;
const BUDGET_MS = 100_000;
const MIN_BACKUP_MS = 8_000;
const PASS = new Set(["200000", "200001", "200200"]);

const str = (value) => (typeof value === "string" ? value : null);

function toParty(party) {
  if (!party || typeof party !== "object") return null;
  return {
    proxyAccount: str(party.proxy?.value),
    bankAccount: str(party.account?.value),
    bankId: str(party.bank?.id)
  };
}

function toSlipData(data) {
  if (!data || typeof data !== "object") return null;
  const satang = Number.isInteger(data.amountSatang) && data.amountSatang > 0 ? data.amountSatang : null;
  return {
    transRef: str(data.transRef),
    dateTime: str(data.dateTime),
    amountSatang: satang,
    receiver: toParty(data.receiver)
  };
}

/** Normalises the answer: fully passed = 200200, seen before anywhere = 200501. */
async function readAnswer(res) {
  const body = await res.json().catch(() => null);
  if (res.status === 200) {
    if (!body || typeof body !== "object" || typeof body.verified !== "boolean" || body.code == null) {
      return { code: "PN_BAD_ANSWER", data: null };
    }
    const code = String(body.code);
    const data = toSlipData(body.data);
    if (body.duplicate) return { code: "200501", data };
    if (body.verified) return { code: "200200", data };
    return { code: PASS.has(code) ? "PN_UNVERIFIED" : code, data };
  }
  if (!body || typeof body.code !== "string") return { code: `HTTP${res.status}`, data: null };
  if (body.code === "SLIP_QR_INVALID") return { code: String(body.providerCode ?? "400001"), data: null };
  return { code: `PN_${body.code}`, data: null };
}

function requestBody(qrCode, { receivers, notBefore }) {
  return {
    qrCode,
    checkCondition: {
      checkReceiver: receivers.map((r) => ({ accountType: r.accountType, accountNumber: r.accountNumber })),
      checkDate: { type: "gte", date: notBefore.toISOString().replace(/\.\d{3}Z$/, "Z") }
    }
  };
}

const isTimeout = (error) => error?.name === "TimeoutError" || error?.name === "AbortError";
const retryElsewhere = (status) => status === 502 || status === 503 || status === 504;

function createVerifier({ apiUrl, backupUrl, appKey, fetchImpl = fetch }) {
  const post = (base, key, body, ms) =>
    fetchImpl(`${base}${PATH}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body,
      signal: AbortSignal.timeout(ms),
      redirect: "error"
    });

  return async function verifyQr(qrCode, request) {
    const key = typeof appKey === "function" ? appKey() : appKey;
    if (!key) return { code: "PN_NO_KEY", data: null };
    const body = JSON.stringify(requestBody(qrCode, request));
    const started = Date.now();

    const backup = async () => {
      const left = BUDGET_MS - (Date.now() - started);
      if (!backupUrl || left < MIN_BACKUP_MS) return { code: "PN_UNREACHABLE", data: null };
      try {
        const res = await post(backupUrl, key, body, left);
        return retryElsewhere(res.status) ? { code: "PN_PROVIDER_UNAVAILABLE", data: null } : readAnswer(res);
      } catch (error) {
        return { code: isTimeout(error) ? "PN_TIMEOUT" : "PN_UNREACHABLE", data: null };
      }
    };

    let res;
    try {
      res = await post(apiUrl, key, body, PRIMARY_MS);
    } catch (error) {
      // A timeout may still be billed on the primary host: never resend it to the backup.
      if (isTimeout(error)) return { code: "PN_TIMEOUT", data: null };
      return backup();
    }
    return retryElsewhere(res.status) ? backup() : readAnswer(res);
  };
}

module.exports = {
  createVerifier,
  readAnswer,
  requestBody
};
