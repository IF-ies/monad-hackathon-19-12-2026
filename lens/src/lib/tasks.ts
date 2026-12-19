import type { Address, Hex } from "viem";
import { lensEscrowAbi } from "./abi";
import { ESCROW_ADDRESS, publicClient } from "./chain";

export const STATUS = ["Open", "Accepted", "Live", "Submitted", "Completed", "Cancelled", "Expired"] as const;
export type Status = (typeof STATUS)[number];
export type Kind = "live" | "photo";

export interface Task {
  id: bigint;
  requester: Address;
  provider: Address;
  sessionKey: Address;
  kind: Kind;
  status: Status;
  lat: number;
  lng: number;
  maxDuration: number;
  usedSeconds: number;
  ratePerSecond: bigint;
  budget: bigint;
  providerPaid: bigint;
  feePaid: bigint;
  refunded: bigint;
  createdAt: number;
  acceptDeadline: number;
  acceptedAt: number;
  startedAt: number;
  endedAt: number;
  photoBlock: bigint;
  createdBlock: bigint;
  acceptedBlock: bigint;
  closedBlock: bigint;
  description: string;
}

export const ZERO = "0x0000000000000000000000000000000000000000";
export const FEE_BPS = 1000n;
export const providerShare = (wei: bigint) => wei - (wei * FEE_BPS) / 10000n;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function parseTask(id: bigint, r: any): Task {
  return {
    id,
    requester: r.requester,
    provider: r.provider,
    sessionKey: r.sessionKey,
    kind: Number(r.kind) === 0 ? "live" : "photo",
    status: STATUS[Number(r.status)],
    lat: Number(r.lat) / 1e6,
    lng: Number(r.lng) / 1e6,
    maxDuration: Number(r.maxDuration),
    usedSeconds: Number(r.usedSeconds),
    ratePerSecond: BigInt(r.ratePerSecond),
    budget: BigInt(r.budget),
    providerPaid: BigInt(r.providerPaid),
    feePaid: BigInt(r.feePaid),
    refunded: BigInt(r.refunded),
    createdAt: Number(r.createdAt),
    acceptDeadline: Number(r.acceptDeadline),
    acceptedAt: Number(r.acceptedAt),
    startedAt: Number(r.startedAt),
    endedAt: Number(r.endedAt),
    photoBlock: BigInt(r.photoBlock),
    createdBlock: BigInt(r.createdBlock),
    acceptedBlock: BigInt(r.acceptedBlock),
    closedBlock: BigInt(r.closedBlock),
    description: r.description,
  };
}

export async function fetchTask(id: bigint): Promise<Task> {
  const r = await publicClient.readContract({ address: ESCROW_ADDRESS, abi: lensEscrowAbi, functionName: "getTask", args: [id] });
  return parseTask(id, r);
}

export async function fetchTasks(limit = 100): Promise<Task[]> {
  const [ids, list] = await publicClient.readContract({ address: ESCROW_ADDRESS, abi: lensEscrowAbi, functionName: "getTasks", args: [0n, BigInt(limit)] });
  return ids.map((id, i) => parseTask(id, list[i]));
}

/** Finds the tx hash of an event for a task, using the block number stored on-chain. */
export async function findTxHash(
  eventName: "TaskCreated" | "TaskAccepted" | "TaskSettled" | "TaskCancelled" | "TaskExpired" | "PhotoSubmitted" | "SessionStarted",
  id: bigint,
  block: bigint
): Promise<Hex | null> {
  if (!block) return null;
  const logs = await publicClient.getContractEvents({ address: ESCROW_ADDRESS, abi: lensEscrowAbi, eventName, args: { id } as never, fromBlock: block, toBlock: block });
  return logs[0]?.transactionHash ?? null;
}

export async function fetchPhoto(t: Task): Promise<{ dataUrl: string; note: string; tx: Hex } | null> {
  if (!t.photoBlock) return null;
  const logs = await publicClient.getContractEvents({ address: ESCROW_ADDRESS, abi: lensEscrowAbi, eventName: "PhotoSubmitted", args: { id: t.id }, fromBlock: t.photoBlock, toBlock: t.photoBlock });
  const l = logs[0];
  if (!l) return null;
  const hex = (l.args.photo as Hex).slice(2);
  let bin = "";
  for (let i = 0; i < hex.length; i += 2) bin += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
  const b64 = typeof btoa === "function" ? btoa(bin) : Buffer.from(hex, "hex").toString("base64");
  return { dataUrl: `data:image/jpeg;base64,${b64}`, note: l.args.note as string, tx: l.transactionHash };
}

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export const fmtDistance = (km: number) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(km < 10 ? 1 : 0)} km`);

export const isActive = (t: Task) => t.status === "Open" || t.status === "Accepted" || t.status === "Live" || t.status === "Submitted";
