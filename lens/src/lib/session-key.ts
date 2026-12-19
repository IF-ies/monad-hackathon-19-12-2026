"use client";
import { encodeAbiParameters, keccak256, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { ESCROW_ADDRESS, monadTestnet } from "./chain";

// A throwaway key that lives only in this browser and signs per-second receipts without wallet popups.
const KEY = (addr: string) => `lens.sk.${addr.toLowerCase()}`;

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
  return typeof window !== "undefined" && !!localStorage.getItem(KEY(addr));
}

function account(addr: string) {
  const pk = localStorage.getItem(KEY(addr)) as Hex | null;
  if (!pk) throw new Error("Session key not found in this browser");
  return privateKeyToAccount(pk);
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

// Latest receipt cache, so a refresh can still settle.
export const saveReceipt = (id: bigint, r: { seconds: number; sig: Hex }) => localStorage.setItem(`lens.rc.${ESCROW_ADDRESS}.${id}`, JSON.stringify(r));
export function loadReceipt(id: bigint): { seconds: number; sig: Hex } | null {
  const s = typeof window !== "undefined" ? localStorage.getItem(`lens.rc.${ESCROW_ADDRESS}.${id}`) : null;
  return s ? JSON.parse(s) : null;
}
