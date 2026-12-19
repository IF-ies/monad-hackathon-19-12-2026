"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { decodeEventLog, encodeAbiParameters, keccak256, recoverMessageAddress, type Address, type Hex } from "viem";
import { lensChannelsAbi } from "./channels-abi";
import { monadTestnet, publicClient } from "./chain";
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
export const verifyView = async (sessionKey: string, ticketId: bigint, seconds: number, sig: Hex) =>
  (await recoverMessageAddress({ message: { raw: viewDigest(ticketId, seconds) }, signature: sig })).toLowerCase() === sessionKey.toLowerCase();

// Peer ids: the broadcaster is one fixed id per stream; each viewer is keyed by ticket.
const base = `lens-ch-${monadTestnet.id}-${CHANNELS_ADDRESS.slice(2, 10).toLowerCase()}`;
export const channelPeerId = (streamId: bigint) => `${base}-${streamId}`;
export const viewerPeerId = (ticketId: bigint) => `${base}-t${ticketId}`;

// Local persistence (survives refresh): viewer's ticket per stream, broadcaster's latest receipt per ticket.
const tkKey = (streamId: bigint) => `lens.ch.ticket.${CHANNELS_ADDRESS}.${streamId}`;
export const saveMyTicket = (streamId: bigint, ticketId: bigint) => localStorage.setItem(tkKey(streamId), ticketId.toString());
export const loadMyTicket = (streamId: bigint) => { const v = typeof window !== "undefined" ? localStorage.getItem(tkKey(streamId)) : null; return v ? BigInt(v) : null; };
const rcKey = (ticketId: bigint) => `lens.ch.rc.${CHANNELS_ADDRESS}.${ticketId}`;
export const saveViewReceipt = (ticketId: bigint, r: { seconds: number; sig: Hex }) => localStorage.setItem(rcKey(ticketId), JSON.stringify(r));
export const loadViewReceipt = (ticketId: bigint): { seconds: number; sig: Hex } | null => { const v = localStorage.getItem(rcKey(ticketId)); return v ? JSON.parse(v) : null; };

/** Ephemeral live chat: relayed by the broadcaster over the existing data channels, never stored. */
export type Tip = { wei: string; hash: Hex; ms: number };
export type ChatLine = { id: string; from: string; host?: boolean; system?: boolean; text: string; tip?: Tip };
export const cleanChat = (t: unknown) => String(t ?? "").replace(/\s+/g, " ").trim().slice(0, 200);

export type ChMsg =
  | { type: "receipt"; seconds: number; sig: Hex }
  | { type: "cmd"; cmd: import("./rtc").Cmd }
  | { type: "leave"; seconds: number }
  | { type: "end" }
  | { type: "settled"; hash: Hex }
  | { type: "audience"; n: number }
  | { type: "chat"; text: string }
  | { type: "tip"; hash: Hex; text: string; ms: number }
  | { type: "chatmsg"; line: ChatLine }
  | { type: "chathistory"; lines: ChatLine[] };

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

/** A tip is a plain MON transfer viewer → broadcaster. Returns the value if the tx really is that, else null. */
export async function verifyTip(from: string, to: string, hash: Hex): Promise<bigint | null> {
  for (let i = 0; i < 5; i++) {
    try {
      const [tx, rc] = await Promise.all([publicClient.getTransaction({ hash }), publicClient.getTransactionReceipt({ hash })]);
      if (rc.status !== "success" || tx.from.toLowerCase() !== from.toLowerCase() || tx.to?.toLowerCase() !== to.toLowerCase() || tx.value === 0n) return null;
      return tx.value;
    } catch {
      await new Promise((r) => setTimeout(r, 800)); // RPC may lag a block behind the sender's node
    }
  }
  return null;
}
