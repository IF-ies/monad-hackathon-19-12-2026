"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { decodeEventLog, encodeAbiParameters, keccak256, recoverMessageAddress, type Address, type Hex } from "viem";
import { lensChannelsAbi } from "./channels-abi";
import { monadTestnet, publicClient } from "./chain";
import { isCmd, type Cmd } from "./rtc";
import { signDigest } from "./session-key";

export const CHANNELS_ADDRESS = (process.env.NEXT_PUBLIC_CHANNELS_ADDRESS || "") as Address;
export const channelsConfigured = /^0x[0-9a-fA-F]{40}$/.test(CHANNELS_ADDRESS);
export const CH_SETTLE_WINDOW = 30 * 60;

export interface Stream {
  id: bigint;
  broadcaster: Address;
  live: boolean;
  lat: number;
  lng: number;
  ratePerSecond: bigint;
  startedAt: number;
  endedAt: number;
  startedBlock: bigint;
  viewers: number;
  activeViewers: number;
  totalSeconds: number;
  totalEarned: bigint;
  description: string;
}

export interface Ticket {
  id: bigint;
  streamId: bigint;
  viewer: Address;
  sessionKey: Address;
  deposit: bigint;
  maxSeconds: number;
  seconds: number;
  closed: boolean;
  joinedAt: number;
  closedBlock: bigint;
  paid: bigint;
  fee: bigint;
  refunded: bigint;
}

type RawStream = { broadcaster: Address; status: number; lat: number; lng: number; ratePerSecond: bigint; startedAt: bigint; endedAt: bigint; startedBlock: bigint; viewers: number; activeViewers: number; totalSeconds: bigint; totalEarned: bigint; description: string };
type RawTicket = { streamId: bigint; viewer: Address; sessionKey: Address; deposit: bigint; maxSeconds: number; seconds_: number; closed: boolean; joinedAt: bigint; closedBlock: bigint; paid: bigint; fee: bigint; refunded: bigint };

const parseStream = (id: bigint, s: RawStream): Stream => ({
  id, broadcaster: s.broadcaster, live: Number(s.status) === 0, lat: Number(s.lat) / 1e6, lng: Number(s.lng) / 1e6,
  ratePerSecond: s.ratePerSecond, startedAt: Number(s.startedAt), endedAt: Number(s.endedAt), startedBlock: s.startedBlock,
  viewers: Number(s.viewers), activeViewers: Number(s.activeViewers), totalSeconds: Number(s.totalSeconds), totalEarned: s.totalEarned, description: s.description,
});
const parseTicket = (id: bigint, t: RawTicket): Ticket => ({
  id, streamId: t.streamId, viewer: t.viewer, sessionKey: t.sessionKey, deposit: t.deposit, maxSeconds: Number(t.maxSeconds), seconds: Number(t.seconds_),
  closed: t.closed, joinedAt: Number(t.joinedAt), closedBlock: t.closedBlock, paid: t.paid, fee: t.fee, refunded: t.refunded,
});

const c = { address: CHANNELS_ADDRESS, abi: lensChannelsAbi } as const;

export async function fetchStreams(limit = 40): Promise<Stream[]> {
  const [ids, list] = (await publicClient.readContract({ ...c, functionName: "getStreams", args: [0n, BigInt(limit)] })) as unknown as [bigint[], RawStream[]];
  return ids.map((id, i) => parseStream(id, list[i]));
}
export async function fetchStream(id: bigint) {
  return parseStream(id, (await publicClient.readContract({ ...c, functionName: "getStream", args: [id] })) as unknown as RawStream);
}
export async function fetchTicket(id: bigint) {
  return parseTicket(id, (await publicClient.readContract({ ...c, functionName: "getTicket", args: [id] })) as unknown as RawTicket);
}
export async function fetchStreamTickets(streamId: bigint): Promise<Ticket[]> {
  const [ids, list] = (await publicClient.readContract({ ...c, functionName: "getStreamTickets", args: [streamId] })) as unknown as [bigint[], RawTicket[]];
  return ids.map((id, i) => parseTicket(id, list[i]));
}

/** Ticket id from a join() transaction receipt. */
export async function ticketFromTx(hash: Hex): Promise<bigint> {
  const rc = await publicClient.getTransactionReceipt({ hash });
  for (const log of rc.logs) {
    if (log.address.toLowerCase() !== CHANNELS_ADDRESS.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: lensChannelsAbi, data: log.data, topics: log.topics });
      if (ev.eventName === "ViewerJoined") return (ev.args as { ticketId: bigint }).ticketId;
      if (ev.eventName === "StreamOpened") return (ev.args as { id: bigint }).id;
    } catch {}
  }
  throw new Error("Event not found in transaction");
}

export async function settledTx(t: Ticket): Promise<Hex | null> {
  if (!t.closedBlock) return null;
  const logs = await publicClient.getContractEvents({ ...c, eventName: "TicketSettled", args: { ticketId: t.id }, fromBlock: t.closedBlock, toBlock: t.closedBlock });
  const logs2 = logs.length ? logs : await publicClient.getContractEvents({ ...c, eventName: "TicketReclaimed", args: { ticketId: t.id }, fromBlock: t.closedBlock, toBlock: t.closedBlock });
  return logs2[0]?.transactionHash ?? null;
}

export function viewDigest(ticketId: bigint, seconds: number): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "string" }, { type: "uint256" }, { type: "address" }, { type: "uint256" }, { type: "uint32" }],
      ["LENS_VIEW", BigInt(monadTestnet.id), CHANNELS_ADDRESS, ticketId, seconds]
    )
  );
}
export const signView = (sessionKey: string, ticketId: bigint, seconds: number) => signDigest(sessionKey, viewDigest(ticketId, seconds));
/** True only for a well-formed signature by `sessionKey` over (ticketId, seconds). Never throws. */
export async function verifyView(sessionKey: string, ticketId: bigint, seconds: number, sig: Hex): Promise<boolean> {
  if (!isSig(sig) || !Number.isInteger(seconds) || seconds < 1 || seconds > 0xffffffff) return false;
  try {
    return (await recoverMessageAddress({ message: { raw: viewDigest(ticketId, seconds) }, signature: sig })).toLowerCase() === sessionKey.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Proof that a data connection really belongs to a ticket's holder: the broadcaster sends a random
 * nonce, the viewer signs it with the ticket's session key. Different tag than LENS_VIEW, so it can
 * never be replayed as a payable receipt.
 */
export function authDigest(ticketId: bigint, nonce: Hex): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "string" }, { type: "uint256" }, { type: "address" }, { type: "uint256" }, { type: "bytes32" }],
      ["LENS_VIEW_AUTH", BigInt(monadTestnet.id), CHANNELS_ADDRESS, ticketId, nonce]
    )
  );
}
export const signAuth = (sessionKey: string, ticketId: bigint, nonce: Hex) => signDigest(sessionKey, authDigest(ticketId, nonce));
export async function verifyAuth(sessionKey: string, ticketId: bigint, nonce: Hex, sig: unknown): Promise<boolean> {
  if (!isSig(sig) || !isHash(nonce)) return false;
  try {
    return (await recoverMessageAddress({ message: { raw: authDigest(ticketId, nonce) }, signature: sig })).toLowerCase() === sessionKey.toLowerCase();
  } catch {
    return false;
  }
}
/**
 * The broadcaster's peer id is public, so anyone could hold it while the real broadcaster is away.
 * At go-live the broadcaster's wallet signs a binding to a throwaway key; it then answers each
 * viewer's nonce with that key. Viewers accept video/chat only after both check out.
 */
export const hostBindingMessage = (streamId: bigint, eph: string) =>
  `LENS stream host\nchain: ${monadTestnet.id}\ncontract: ${CHANNELS_ADDRESS.toLowerCase()}\nstream: ${streamId}\nkey: ${eph.toLowerCase()}`;
export function hostProofDigest(streamId: bigint, nonce: Hex): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "string" }, { type: "uint256" }, { type: "address" }, { type: "uint256" }, { type: "bytes32" }],
      ["LENS_HOST_PROOF", BigInt(monadTestnet.id), CHANNELS_ADDRESS, streamId, nonce]
    )
  );
}
export async function verifyHostBinding(broadcaster: string, streamId: bigint, eph: unknown, binding: unknown): Promise<boolean> {
  if (!isAddr(eph) || !isSig(binding)) return false;
  try {
    return (await recoverMessageAddress({ message: hostBindingMessage(streamId, eph), signature: binding })).toLowerCase() === broadcaster.toLowerCase();
  } catch {
    return false;
  }
}
export async function verifyHostProof(eph: string, streamId: bigint, nonce: Hex, sig: unknown): Promise<boolean> {
  if (!isSig(sig)) return false;
  try {
    return (await recoverMessageAddress({ message: { raw: hostProofDigest(streamId, nonce) }, signature: sig })).toLowerCase() === eph.toLowerCase();
  } catch {
    return false;
  }
}

export function randomNonce(): Hex {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return `0x${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}` as Hex;
}

// Peer ids: the broadcaster is one fixed id per stream; each viewer is keyed by ticket.
const base = `lens-ch-${monadTestnet.id}-${CHANNELS_ADDRESS.slice(2, 10).toLowerCase()}`;
export const channelPeerId = (streamId: bigint) => `${base}-${streamId}`;
export const viewerPeerId = (ticketId: bigint) => `${base}-t${ticketId}`;

// Local persistence (survives refresh): viewer's ticket per stream, broadcaster's latest receipt per ticket.
// Everything read back is validated: localStorage is user-editable and may be stale or corrupted.
const tkKey = (streamId: bigint) => `lens.ch.ticket.${CHANNELS_ADDRESS}.${streamId}`;
export const saveMyTicket = (streamId: bigint, ticketId: bigint) => localStorage.setItem(tkKey(streamId), ticketId.toString());
export const loadMyTicket = (streamId: bigint) => {
  const v = typeof window !== "undefined" ? localStorage.getItem(tkKey(streamId)) : null;
  return v && /^[1-9]\d{0,30}$/.test(v) ? BigInt(v) : null;
};
const rcKey = (ticketId: bigint) => `lens.ch.rc.${CHANNELS_ADDRESS}.${ticketId}`;
export const saveViewReceipt = (ticketId: bigint, r: { seconds: number; sig: Hex }) => { try { localStorage.setItem(rcKey(ticketId), JSON.stringify(r)); } catch {} };
export function loadViewReceipt(ticketId: bigint): { seconds: number; sig: Hex } | null {
  if (typeof window === "undefined") return null;
  try {
    const r = JSON.parse(localStorage.getItem(rcKey(ticketId)) ?? "null") as { seconds?: unknown; sig?: unknown } | null;
    return r && isSeconds(r.seconds) && isSig(r.sig) ? { seconds: r.seconds, sig: r.sig } : null;
  } catch {
    return null;
  }
}
// Tip hashes already shown on this stream (survives a broadcaster refresh, so old tips can't be replayed).
const tipKey = (streamId: bigint) => `lens.ch.tips.${CHANNELS_ADDRESS}.${streamId}`;
export function loadSeenTips(streamId: bigint): Set<string> {
  try {
    const a = JSON.parse(localStorage.getItem(tipKey(streamId)) ?? "[]");
    return new Set(Array.isArray(a) ? a.filter(isHash).map((h: string) => h.toLowerCase()) : []);
  } catch {
    return new Set();
  }
}
export const saveSeenTips = (streamId: bigint, s: Set<string>) => { try { localStorage.setItem(tipKey(streamId), JSON.stringify([...s].slice(-500))); } catch {} };

/** Ephemeral live chat: relayed by the broadcaster over the existing data channels, never stored. */
export type Tip = { wei: string; hash: Hex; ms: number };
export type ChatLine = { id: string; from: string; host?: boolean; system?: boolean; text: string; tip?: Tip };
export const CHAT_MAX = 200;
export const cleanChat = (t: unknown) =>
  (typeof t === "string" ? t : "")
    .slice(0, 1000)
    .replace(/\s+/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, "") // control, zero-width, bidi overrides
    .trim()
    .slice(0, CHAT_MAX);

export type ChMsg =
  // viewer → broadcaster
  | { type: "auth"; sig: Hex; nonce: Hex }
  | { type: "receipt"; seconds: number; sig: Hex }
  | { type: "cmd"; cmd: Cmd }
  | { type: "leave"; seconds: number }
  | { type: "chat"; text: string }
  | { type: "tip"; hash: Hex; text: string; ms: number }
  // broadcaster → viewer
  | { type: "challenge"; nonce: Hex; eph: Hex; binding: Hex }
  | { type: "hostproof"; sig: Hex }
  | { type: "full" }
  | { type: "end" }
  | { type: "settled"; hash: Hex }
  | { type: "audience"; n: number }
  | { type: "chatmsg"; line: ChatLine }
  | { type: "chathistory"; lines: ChatLine[] };
export type ViewerMsg = Extract<ChMsg, { type: "auth" | "receipt" | "cmd" | "leave" | "chat" | "tip" }>;
export type HostMsg = Exclude<ChMsg, ViewerMsg>;

const isHex = (v: unknown, len: number): v is Hex => typeof v === "string" && v.length === len && /^0x[0-9a-fA-F]+$/.test(v);
export const isHash = (v: unknown): v is Hex => isHex(v, 66);
export const isSig = (v: unknown): v is Hex => isHex(v, 132);
const isAddr = (v: unknown): v is string => isHex(v, 42);
const isSeconds = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
const obj = (raw: unknown): Record<string, unknown> | null => (raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null);
const clampMs = (v: unknown) => Math.max(0, Math.min(60000, Math.round(Number(v) || 0)));

/** Strict shape check of anything a viewer sends; unknown or malformed messages become null. */
export function parseViewerMsg(raw: unknown): ViewerMsg | null {
  const m = obj(raw);
  if (!m) return null;
  switch (m.type) {
    case "auth": return isSig(m.sig) && isHash(m.nonce) ? { type: "auth", sig: m.sig, nonce: m.nonce } : null;
    case "receipt": return isSeconds(m.seconds) && m.seconds > 0 && isSig(m.sig) ? { type: "receipt", seconds: m.seconds, sig: m.sig } : null;
    case "cmd": return isCmd(m.cmd) ? { type: "cmd", cmd: m.cmd } : null;
    case "leave": return { type: "leave", seconds: isSeconds(m.seconds) ? m.seconds : 0 };
    case "chat": { const text = cleanChat(m.text); return text ? { type: "chat", text } : null; }
    case "tip": return isHash(m.hash) ? { type: "tip", hash: m.hash, text: cleanChat(m.text), ms: clampMs(m.ms) } : null;
    default: return null;
  }
}

function parseLine(raw: unknown): ChatLine | null {
  const l = obj(raw);
  if (!l || typeof l.id !== "string" || l.id.length > 64 || !isAddr(l.from)) return null;
  const text = cleanChat(l.text);
  const t = obj(l.tip);
  const tip = t && typeof t.wei === "string" && /^[1-9]\d{0,40}$/.test(t.wei) && isHash(t.hash) ? { wei: t.wei, hash: t.hash, ms: clampMs(t.ms) } : undefined;
  if (!text && !tip) return null;
  return { id: l.id, from: l.from, host: l.host === true || undefined, system: l.system === true || undefined, text, tip };
}

/** Strict shape check of anything the broadcaster's peer id sends (it could be a squatter). */
export function parseHostMsg(raw: unknown): HostMsg | null {
  const m = obj(raw);
  if (!m) return null;
  switch (m.type) {
    case "challenge": return isHash(m.nonce) && isAddr(m.eph) && isSig(m.binding) ? { type: "challenge", nonce: m.nonce, eph: m.eph as Hex, binding: m.binding } : null;
    case "hostproof": return isSig(m.sig) ? { type: "hostproof", sig: m.sig } : null;
    case "full": return { type: "full" };
    case "end": return { type: "end" };
    case "settled": return isHash(m.hash) ? { type: "settled", hash: m.hash } : null;
    case "audience": return typeof m.n === "number" && Number.isInteger(m.n) && m.n >= 0 && m.n < 1e6 ? { type: "audience", n: m.n } : null;
    case "chatmsg": { const line = parseLine(m.line); return line ? { type: "chatmsg", line } : null; }
    case "chathistory": {
      if (!Array.isArray(m.lines)) return null;
      return { type: "chathistory", lines: m.lines.slice(-50).map(parseLine).filter((l): l is ChatLine => !!l) };
    }
    default: return null;
  }
}

export function useStreams(intervalMs = 5000) {
  const [streams, setStreams] = useState<Stream[]>([]);
  const load = useCallback(async () => { if (channelsConfigured) setStreams(await fetchStreams(40).catch(() => [])); }, []);
  useEffect(() => { load(); const t = setInterval(load, intervalMs); return () => clearInterval(t); }, [load, intervalMs]);
  return streams;
}

export function useStream(id: bigint | null, intervalMs = 3000) {
  const [stream, setStream] = useState<Stream | null>(null);
  const [error, setError] = useState<string>();
  const alive = useRef(true);
  const load = useCallback(async () => {
    if (id === null) return;
    try { const s = await fetchStream(id); if (alive.current) { setStream(s); setError(undefined); } } catch (e) { if (alive.current) setError((e as Error).message.slice(0, 100)); }
  }, [id]);
  useEffect(() => { alive.current = true; load(); const t = setInterval(load, intervalMs); return () => { alive.current = false; clearInterval(t); }; }, [load, intervalMs]);
  return { stream, error, reload: load };
}

/**
 * A tip is a plain MON transfer viewer → broadcaster, mined successfully at or after `minBlock`
 * (the stream's start, so transfers from before the stream can't be replayed as tips).
 * Returns the on-chain value if the tx really is that, else null. Never trusts client-sent amounts.
 */
export async function verifyTip(from: string, to: string, hash: Hex, minBlock = 0n): Promise<bigint | null> {
  if (!isHash(hash)) return null;
  for (let i = 0; i < 5; i++) {
    try {
      const [tx, rc] = await Promise.all([publicClient.getTransaction({ hash }), publicClient.getTransactionReceipt({ hash })]);
      if (rc.status !== "success" || tx.from.toLowerCase() !== from.toLowerCase() || tx.to?.toLowerCase() !== to.toLowerCase()) return null;
      if (tx.value === 0n || (tx.input && tx.input !== "0x") || rc.blockNumber < minBlock) return null;
      return tx.value;
    } catch {
      await new Promise((r) => setTimeout(r, 800)); // pending, or RPC a block behind the sender's node
    }
  }
  return null;
}
