"use client";
import { ESCROW_ADDRESS, monadTestnet } from "./chain";

const base = (id: bigint) => `lens-${monadTestnet.id}-${ESCROW_ADDRESS.slice(2, 10).toLowerCase()}-${id}`;
export const providerPeerId = (id: bigint) => `${base(id)}-p`;
export const requesterPeerId = (id: bigint) => `${base(id)}-r`;

let cached: RTCIceServer[] | null = null;
export async function iceServers(): Promise<RTCIceServer[]> {
  if (cached) return cached;
  try {
    const r = await fetch("/api/ice", { cache: "no-store" });
    cached = (await r.json()).iceServers;
  } catch {
    cached = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }];
  }
  return cached!;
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
  | { type: "end"; by: "requester" | "provider"; seconds?: number }
  | { type: "settled"; hash: `0x${string}` }
  | { type: "hello"; role: "requester" | "provider" }
  | { type: "cmd"; cmd: Cmd };

export type Cmd = "left" | "right" | "closer" | "back" | "up" | "down" | "hold" | "pan";
export const CMD_LABEL: Record<Cmd, string> = {
  left: "Turn left", right: "Turn right", closer: "Get closer", back: "Step back",
  up: "Tilt up", down: "Tilt down", hold: "Hold steady", pan: "Pan around slowly",
};
