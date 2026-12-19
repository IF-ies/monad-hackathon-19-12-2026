"use client";
import { ESCROW_ADDRESS, monadTestnet } from "./chain";

// NOTE: these ids are predictable by design (both sides must find each other without a server). Anyone can
// squat one, so peers authenticate over the data channel before any video or receipt flows (see session-key.ts).
const base = (id: bigint) => `lens-${monadTestnet.id}-${ESCROW_ADDRESS.slice(2, 10).toLowerCase()}-${id}`;
export const providerPeerId = (id: bigint) => `${base(id)}-p`;
export const requesterPeerId = (id: bigint) => `${base(id)}-r`;

const STUN: RTCIceServer[] = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }];
let cached: { at: number; servers: RTCIceServer[] } | null = null;
const TTL_MS = 5 * 60_000; // TURN credentials are short-lived: refetch now and then
export async function iceServers(): Promise<RTCIceServer[]> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.servers;
  try {
    const r = await fetch("/api/ice", { cache: "no-store" });
    const list: unknown = r.ok ? (await r.json())?.iceServers : null;
    if (!Array.isArray(list) || list.length === 0) throw new Error("bad ice response");
    cached = { at: Date.now(), servers: list as RTCIceServer[] };
    return cached.servers;
  } catch {
    return cached?.servers ?? STUN; // don't cache the fallback: TURN may be reachable on the next call
  }
}

export async function createPeer(id: string) {
  const { default: Peer } = await import("peerjs");
  const ice = await iceServers();
  const peer = new Peer(id, { config: { iceServers: ice }, debug: 1 });
  const log = (...a: unknown[]) => console.info("[lens-rtc]", id.slice(-6), ...a);
  peer.on("open", (pid) => log("open", pid));
  peer.on("error", (e) => log("error", e.type, e.message));
  peer.on("disconnected", () => log("disconnected"));
  peer.on("connection", (c) => log("data from", c.peer));
  peer.on("call", (c) => log("call from", c.peer));
  return peer;
}

export type Msg =
  | { type: "receipt"; seconds: number; sig: `0x${string}` }
  | { type: "start"; sig: `0x${string}` }
  | { type: "end"; by: "requester" | "provider"; seconds?: number; sig?: `0x${string}` }
  | { type: "settled"; hash: `0x${string}` }
  // Handshake. provider → hello(eph key + wallet binding + nonce); requester → auth(session-key sig over the
  // provider nonce + its own nonce); provider → proof(eph-key sig over the requester nonce).
  | { type: "hello"; role: "requester" | "provider"; eph?: `0x${string}`; binding?: `0x${string}`; nonce?: string }
  | { type: "auth"; sig: `0x${string}`; nonce: string }
  | { type: "proof"; sig: `0x${string}` }
  | { type: "cmd"; cmd: Cmd };

export type Cmd = "left" | "right" | "closer" | "back" | "up" | "down" | "hold" | "pan";
export const CMD_LABEL: Record<Cmd, string> = {
  left: "Turn left", right: "Turn right", closer: "Get closer", back: "Step back",
  up: "Tilt up", down: "Tilt down", hold: "Hold steady", pan: "Pan around slowly",
};
export const isCmd = (c: unknown): c is Cmd => typeof c === "string" && Object.prototype.hasOwnProperty.call(CMD_LABEL, c);

/** Data-channel payloads come from an untrusted peer: accept only plain objects with a string `type`. */
export function asMsg(raw: unknown): Msg | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const t = (raw as { type?: unknown }).type;
  return typeof t === "string" ? (raw as Msg) : null;
}
