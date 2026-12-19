import { encodeFunctionData, parseEther, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { lensEscrowAbi } from "./abi";
import { ESCROW_ADDRESS, escrowConfigured, monadTestnet, txUrl } from "./chain";
import { policyViolation } from "./policy";
import { fetchPhoto, findTxHash, type Task } from "./tasks";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "content-type" };
export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2), { status, headers: { "content-type": "application/json", ...CORS } });
export const err = (message: string, status = 400) => json({ error: message }, status);
export const options = () => new Response(null, { status: 204, headers: CORS });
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
  type?: string;
  latitude?: number;
  longitude?: number;
  description?: string;
  duration?: number;
  budget?: string;
  currency?: string;
  accept_window_s?: number;
}

/** Validates a Human API request and builds the funding transaction. The task only exists once that tx is paid. */
export function buildCreate(b: CreateBody) {
  const type = b.type === "photo" ? "photo" : b.type === "live" ? "live" : null;
  if (!type) throw new Error("type must be 'live' or 'photo'");
  if (typeof b.latitude !== "number" || typeof b.longitude !== "number" || Math.abs(b.latitude) > 90 || Math.abs(b.longitude) > 180) throw new Error("latitude/longitude required");
  const description = (b.description || "").trim();
  if (!description || description.length > 280) throw new Error("description required (max 280 chars)");
  const v = policyViolation(description);
  if (v) throw new Error(v);
  if (b.currency && b.currency !== "TEST_MON" && b.currency !== "MON") throw new Error("currency must be TEST_MON");
  let budget: bigint;
  try { budget = parseEther(String(b.budget ?? "")); } catch { throw new Error("budget must be a decimal MON amount, e.g. \"0.03\""); }
  if (budget <= 0n) throw new Error("budget must be > 0");
  const acceptWindow = Math.min(Math.max(Number(b.accept_window_s) || 900, 60), 86400);

  let rate = 0n;
  let duration = 0;
  let session: { address: string; private_key: Hex } | null = null;
  let sessionKey: Hex = "0x0000000000000000000000000000000000000000";
  if (type === "live") {
    duration = Math.round(Number(b.duration));
    if (!(duration >= 5 && duration <= 3600)) throw new Error("duration must be 5–3600 seconds");
    rate = budget / BigInt(duration);
    if (rate === 0n) throw new Error("budget too small for duration");
    budget = rate * BigInt(duration);
    const pk = generatePrivateKey();
    sessionKey = privateKeyToAccount(pk).address;
    session = { address: sessionKey, private_key: pk };
  }
  const data = encodeFunctionData({
    abi: lensEscrowAbi,
    functionName: "createTask",
    args: [type === "live" ? 0 : 1, Math.round(b.latitude * 1e6), Math.round(b.longitude * 1e6), rate, duration, acceptWindow, sessionKey, description],
  });
  return {
    status: "awaiting_payment",
    type,
    description,
    latitude: b.latitude,
    longitude: b.longitude,
    duration_s: type === "live" ? duration : null,
    rate_per_second_wei: rate.toString(),
    budget_wei: budget.toString(),
    currency: "TEST_MON",
    payment: { chain_id: monadTestnet.id, to: ESCROW_ADDRESS, value: budget.toString(), data },
    session,
    note: "Send the payment transaction from your wallet. The task becomes active only after it is confirmed on Monad. Then call GET /api/v1/tx/{hash} to get the task id.",
  };
}
