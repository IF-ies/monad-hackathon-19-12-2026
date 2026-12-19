"use client";
import { encodeAbiParameters, isAddressEqual, keccak256, recoverMessageAddress, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { ESCROW_ADDRESS, monadTestnet } from "./chain";

// A throwaway key that lives only in this browser and signs per-second receipts without wallet popups.
// One fresh key per task (createSessionKey is called for every createTask), never sent anywhere: only its
// public address goes on-chain, and only signatures cross the WebRTC data channel.
const KEY = (addr: string) => `lens.sk.${addr.toLowerCase()}`;
const PK_RE = /^0x[0-9a-fA-F]{64}$/;
const SIG_RE = /^0x[0-9a-fA-F]{130}$/;
export const isSig = (s: unknown): s is Hex => typeof s === "string" && SIG_RE.test(s);

export function createSessionKey(): Address {
  const pk = generatePrivateKey();
  const acct = privateKeyToAccount(pk);
  localStorage.setItem(KEY(acct.address), pk);
  return acct.address;
}

export function storeSessionKey(pk: Hex) {
  const acct = privateKeyToAccount(pk);
  localStorage.setItem(KEY(acct.address), pk);
  return acct.address;
}

export function hasSessionKey(addr: string) {
  if (typeof window === "undefined") return false;
  const pk = localStorage.getItem(KEY(addr));
  return !!pk && PK_RE.test(pk);
}

function account(addr: string) {
  const pk = localStorage.getItem(KEY(addr));
  if (!pk || !PK_RE.test(pk)) throw new Error("Session key not found in this browser");
  const acct = privateKeyToAccount(pk as Hex);
  // The stored key must be the one registered on-chain for this task.
  if (!isAddressEqual(acct.address, addr as Address)) throw new Error("Session key mismatch");
  return acct;
}

export function receiptDigest(id: bigint, seconds: number): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "string" }, { type: "uint256" }, { type: "address" }, { type: "uint256" }, { type: "uint32" }],
      ["LENS_RECEIPT", BigInt(monadTestnet.id), ESCROW_ADDRESS, id, seconds]
    )
  );
}

export function startDigest(id: bigint): Hex {
  return keccak256(
    encodeAbiParameters([{ type: "string" }, { type: "uint256" }, { type: "address" }, { type: "uint256" }], ["LENS_START", BigInt(monadTestnet.id), ESCROW_ADDRESS, id])
  );
}

export const signDigest = (sessionKey: string, digest: Hex) => account(sessionKey).signMessage({ message: { raw: digest } });
export const signReceipt = (sessionKey: string, id: bigint, seconds: number) => account(sessionKey).signMessage({ message: { raw: receiptDigest(id, seconds) } });
export const signStart = (sessionKey: string, id: bigint) => account(sessionKey).signMessage({ message: { raw: startDigest(id) } });

/** True if `sig` is the task session key's receipt for exactly (id, seconds) — what settleSession will accept. */
export async function verifyReceipt(sessionKey: Address, id: bigint, seconds: number, sig: unknown): Promise<boolean> {
  if (!isSig(sig) || !Number.isInteger(seconds) || seconds <= 0 || seconds > 0xffffffff) return false;
  try {
    return isAddressEqual(await recoverMessageAddress({ message: { raw: receiptDigest(id, seconds) }, signature: sig }), sessionKey);
  } catch {
    return false;
  }
}
export async function verifyStart(sessionKey: Address, id: bigint, sig: unknown): Promise<boolean> {
  if (!isSig(sig)) return false;
  try {
    return isAddressEqual(await recoverMessageAddress({ message: { raw: startDigest(id) }, signature: sig }), sessionKey);
  } catch {
    return false;
  }
}

// ---- Peer authentication. PeerJS ids are predictable, so anyone can squat a task's peer id. Each side
// proves who it is with a key the chain knows: the requester with the task's session key, the provider
// with its wallet (once, binding a per-session ephemeral key that then answers challenges silently).
const ctx = (id: bigint) => `chain:${monadTestnet.id}\nescrow:${ESCROW_ADDRESS.toLowerCase()}\ntask:${id}`;
export const providerBindingMessage = (id: bigint, eph: Address) => `LENS provider session\n${ctx(id)}\nkey:${eph.toLowerCase()}`;
export const providerChallengeMessage = (id: bigint, nonce: string) => `LENS_PEER_PROVIDER\n${ctx(id)}\nnonce:${nonce}`;
export const requesterChallengeMessage = (id: bigint, nonce: string) => `LENS_PEER_REQUESTER\n${ctx(id)}\nnonce:${nonce}`;
export const signRequesterChallenge = (sessionKey: string, id: bigint, nonce: string) => account(sessionKey).signMessage({ message: requesterChallengeMessage(id, nonce) });
export const newNonce = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
export const isNonce = (n: unknown): n is string => typeof n === "string" && /^[0-9a-f]{32}$/.test(n);

/** Recovers the signer of a plain-text EIP-191 message and compares it with `expected`. */
export async function signedBy(message: string, sig: unknown, expected: Address): Promise<boolean> {
  if (!isSig(sig)) return false;
  try {
    return isAddressEqual(await recoverMessageAddress({ message, signature: sig }), expected);
  } catch {
    return false;
  }
}

// Latest receipt cache, so a refresh can still settle.
export const saveReceipt = (id: bigint, r: { seconds: number; sig: Hex }) => localStorage.setItem(`lens.rc.${ESCROW_ADDRESS}.${id}`, JSON.stringify(r));
export function loadReceipt(id: bigint): { seconds: number; sig: Hex } | null {
  if (typeof window === "undefined") return null;
  try {
    const r = JSON.parse(localStorage.getItem(`lens.rc.${ESCROW_ADDRESS}.${id}`) || "null") as { seconds?: unknown; sig?: unknown } | null;
    if (r && typeof r.seconds === "number" && Number.isInteger(r.seconds) && r.seconds > 0 && isSig(r.sig)) return { seconds: r.seconds, sig: r.sig };
  } catch {}
  return null;
}
