import { encodeFunctionData, parseEther, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { lensEscrowAbi } from "./abi";
import { ESCROW_ADDRESS, escrowConfigured, monadTestnet, txUrl } from "./chain";
import { policyViolation } from "./policy";
import { fetchPhoto, findTxHash, type Task } from "./tasks";

// Public, credential-less API: wildcard CORS is intended (no cookies or auth are ever read).
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "content-type", "Access-Control-Max-Age": "86400" };
export const json = (data: unknown, status = 200, cache = "no-store") =>
  new Response(JSON.stringify(data, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "Cache-Control": cache, ...CORS },
  });
export const err = (message: string, status = 400) => json({ error: message }, status);
export const options = () => new Response(null, { status: 204, headers: CORS });

/** Thrown for caller mistakes; its message is safe to return. Anything else is reported generically. */
export class ApiError extends Error {}
const bad = (m: string) => new ApiError(m);
const MAX_BUDGET = (1n << 128n) - 1n; // contract: msg.value <= type(uint128).max
const MAX_BODY_BYTES = 8 * 1024;

/** Reads a small JSON object body; returns null if too big or not a JSON object. */
export async function readJsonBody(req: Request): Promise<Record<string, unknown> | null> {
  const len = Number(req.headers.get("content-length") || 0);
  if (len > MAX_BODY_BYTES) return null;
  try {
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return null;
    const v: unknown = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Strict decimal task id (uint256 on-chain; we cap the length so BigInt parsing stays trivial). */
export const parseId = (id: string) => (/^\d{1,20}$/.test(id) ? BigInt(id) : null);
export const notReady = () => (escrowConfigured ? null : err("Escrow contract not configured on this deployment", 503));

const STATUS_MAP: Record<string, string> = { Open: "awaiting_provider", Accepted: "accepted", Live: "live", Submitted: "awaiting_review", Completed: "completed", Cancelled: "cancelled", Expired: "expired" };

export function serializeTask(t: Task, origin: string) {
  return {
    id: t.id.toString(),
    type: t.kind,
    status: STATUS_MAP[t.status],
    chain_status: t.status,
    latitude: t.lat,
    longitude: t.lng,
    description: t.description,
    max_duration_s: t.kind === "live" ? t.maxDuration : null,
    used_seconds: t.kind === "live" ? t.usedSeconds : null,
    rate_per_second_wei: t.ratePerSecond.toString(),
    budget_wei: t.budget.toString(),
    provider_paid_wei: t.providerPaid.toString(),
    platform_fee_wei: t.feePaid.toString(),
    refunded_wei: t.refunded.toString(),
    currency: "TEST_MON",
    requester: t.requester,
    provider: /^0x0+$/.test(t.provider) ? null : t.provider,
    created_at: new Date(t.createdAt * 1000).toISOString(),
    accept_deadline: new Date(t.acceptDeadline * 1000).toISOString(),
    app_url: `${origin}/task/${t.id}`,
  };
}

export async function taskResult(t: Task) {
  const base = { id: t.id.toString(), type: t.kind, status: STATUS_MAP[t.status] };
  if (t.status !== "Completed" && t.status !== "Submitted") return { ...base, ready: false };
  const settledTx = t.status === "Completed" ? await findTxHash("TaskSettled", t.id, t.closedBlock) : null;
  const settlement = settledTx
    ? { tx_hash: settledTx, explorer_url: txUrl(settledTx), provider_paid_wei: t.providerPaid.toString(), platform_fee_wei: t.feePaid.toString(), refunded_wei: t.refunded.toString() }
    : null;
  if (t.kind === "photo") {
    const p = await fetchPhoto(t);
    return { ...base, ready: !!p, photo: p ? { data_url: p.dataUrl, note: p.note, tx_hash: p.tx, explorer_url: txUrl(p.tx) } : null, settlement };
  }
  return { ...base, ready: true, live: { seconds_streamed: t.usedSeconds, max_duration_s: t.maxDuration }, settlement };
}

export interface CreateBody {
  type?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  description?: unknown;
  duration?: unknown;
  budget?: unknown;
  currency?: unknown;
  accept_window_s?: unknown;
}

/** Validates a Human API request and builds the funding transaction. The task only exists once that tx is paid. */
export function buildCreate(b: CreateBody) {
  const type = b.type === "photo" ? "photo" : b.type === "live" ? "live" : null;
  if (!type) throw bad("type must be 'live' or 'photo'");
  const lat = b.latitude, lng = b.longitude;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)
    throw bad("latitude/longitude required");
  const description = typeof b.description === "string" ? b.description.trim() : "";
  // The contract limits the description to 280 *bytes* (UTF-8), so check bytes, not characters.
  if (!description || new TextEncoder().encode(description).length > 280) throw bad("description required (max 280 bytes UTF-8)");
  const v = policyViolation(description);
  if (v) throw bad(v);
  if (b.currency !== undefined && b.currency !== "TEST_MON" && b.currency !== "MON") throw bad("currency must be TEST_MON");
  const budgetStr = typeof b.budget === "string" || typeof b.budget === "number" ? String(b.budget) : "";
  if (!/^\d{1,30}(\.\d{1,18})?$/.test(budgetStr)) throw bad("budget must be a decimal MON amount, e.g. \"0.03\"");
  let budget = parseEther(budgetStr);
  if (budget <= 0n) throw bad("budget must be > 0");
  if (budget > MAX_BUDGET) throw bad("budget too large");
  const acceptWindow = Math.min(Math.max(Math.round(Number(b.accept_window_s)) || 900, 60), 86400);

  let rate = 0n;
  let duration = 0;
  let session: { address: string; private_key: Hex } | null = null;
  let sessionKey: Hex = "0x0000000000000000000000000000000000000000";
  if (type === "live") {
    duration = typeof b.duration === "number" || typeof b.duration === "string" ? Math.round(Number(b.duration)) : NaN;
    if (!(duration >= 5 && duration <= 3600)) throw bad("duration must be 5–3600 seconds");
    rate = budget / BigInt(duration);
    if (rate === 0n) throw bad("budget too small for duration");
    budget = rate * BigInt(duration);
    const pk = generatePrivateKey();
    sessionKey = privateKeyToAccount(pk).address;
    session = { address: sessionKey, private_key: pk };
  }
  const data = encodeFunctionData({
    abi: lensEscrowAbi,
    functionName: "createTask",
    args: [type === "live" ? 0 : 1, Math.round(lat * 1e6), Math.round(lng * 1e6), rate, duration, acceptWindow, sessionKey, description],
  });
  return {
    status: "awaiting_payment",
    type,
    description,
    latitude: lat,
    longitude: lng,
    duration_s: type === "live" ? duration : null,
    rate_per_second_wei: rate.toString(),
    budget_wei: budget.toString(),
    currency: "TEST_MON",
    payment: { chain_id: monadTestnet.id, to: ESCROW_ADDRESS, value: budget.toString(), data },
    session,
    note: "Send the payment transaction from your wallet. The task becomes active only after it is confirmed on Monad. Then call GET /api/v1/tx/{hash} to get the task id.",
  };
}
