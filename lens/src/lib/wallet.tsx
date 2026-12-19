"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createWalletClient, custom, encodeFunctionData, numberToHex, toFunctionSelector, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { lensEscrowAbi } from "./abi";
import { ESCROW_ADDRESS, monadTestnet, publicClient } from "./chain";

type Mode = "injected" | "lens";
type Listener = (...a: unknown[]) => void;
type Eip1193 = {
  request: (a: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (e: string, f: Listener) => void;
  removeListener?: (e: string, f: Listener) => void;
};

interface WalletCtx {
  address?: Address;
  mode?: Mode;
  balance?: bigint;
  hasInjected: boolean;
  connecting: boolean;
  error?: string;
  connectInjected: () => Promise<void>;
  connectLens: () => void;
  disconnect: () => void;
  refreshBalance: () => void;
  /** Sends a contract write and waits for the receipt. Resolves only after status === success. Returns tx hash. */
  write: (functionName: string, args: readonly unknown[], value?: bigint) => Promise<Hex>;
  sendRaw: (tx: { to: Address; data: Hex; value: bigint }) => Promise<Hex>;
  /** EIP-191 personal_sign with the connected wallet (silent for LENS Wallet, popup for browser wallets). */
  signMessage: (message: string) => Promise<Hex>;
  /** Last transaction this wallet sent: measured broadcast→receipt time and the fee actually charged. */
  lastTx: LastTx | null;
}

let lastConfirm: { hash: Hex; ms: number } | null = null;
/** Broadcast→receipt time of the most recent tx sent from this page (read right after send resolves). */
export const confirmMs = (hash: Hex) => (lastConfirm?.hash === hash ? lastConfirm.ms : 0);

export type LastTx = { hash: Hex; ms: number; fee: bigint };

const BURNER = "lens.burner";
const PK_RE = /^0x[0-9a-fA-F]{64}$/;
const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
/** The LENS Wallet key, validated (localStorage is user-editable; a corrupt value must not crash the app). */
function readBurner(): Hex | null {
  if (typeof window === "undefined") return null;
  const pk = localStorage.getItem(BURNER);
  return pk && PK_RE.test(pk) ? (pk as Hex) : null;
}
function burnerAccount() {
  const pk = readBurner();
  if (!pk) throw new Error("LENS Wallet key not found in this browser. Reconnect the wallet.");
  return privateKeyToAccount(pk);
}
const firstAddress = (a: unknown): Address | undefined => {
  const v = Array.isArray(a) ? a[0] : undefined;
  return typeof v === "string" && ADDR_RE.test(v) ? (v as Address) : undefined;
};

const Ctx = createContext<WalletCtx | null>(null);
const eth = (): Eip1193 | undefined => (typeof window !== "undefined" ? (window as unknown as { ethereum?: Eip1193 }).ethereum : undefined);
const MONAD_HEX = numberToHex(monadTestnet.id);

async function ensureMonad(p: Eip1193) {
  const current = await p.request({ method: "eth_chainId" }).catch(() => null);
  if (typeof current === "string" && Number(current) === monadTestnet.id) return;
  try {
    await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: MONAD_HEX }] });
  } catch (e) {
    const code = (e as { code?: number; data?: { originalError?: { code?: number } } })?.code ?? (e as { data?: { originalError?: { code?: number } } })?.data?.originalError?.code;
    if (code === 4001) throw e; // user said no: do not open a second popup
    await p.request({
      method: "wallet_addEthereumChain",
      params: [{ chainId: MONAD_HEX, chainName: "Monad Testnet", nativeCurrency: monadTestnet.nativeCurrency, rpcUrls: ["https://testnet-rpc.monad.xyz"], blockExplorerUrls: ["https://testnet.monadvision.com"] }],
    });
  }
  // Never send on the wrong network: re-check what the wallet is actually on.
  const after = await p.request({ method: "eth_chainId" });
  if (typeof after !== "string" || Number(after) !== monadTestnet.id) throw new Error("Switch your wallet to Monad Testnet (chain 10143) to continue.");
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<Address>();
  const [mode, setMode] = useState<Mode>();
  const [balance, setBalance] = useState<bigint>();
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string>();
  const [hasInjected, setHasInjected] = useState(false);

  useEffect(() => {
    setHasInjected(!!eth());
    const saved = localStorage.getItem("lens.mode");
    if (saved === "lens") {
      const pk = readBurner();
      if (pk) {
        setAddress(privateKeyToAccount(pk).address);
        setMode("lens");
      }
    } else if (saved === "injected" && eth()) {
      eth()!
        .request({ method: "eth_accounts" })
        .then((a) => {
          const first = firstAddress(a);
          if (first) {
            setAddress(first);
            setMode("injected");
          }
        })
        .catch(() => {});
    }
  }, []);

  useEffect(() => {
    const p = eth();
    if (!p?.on) return;
    const onAccounts: Listener = (a) => {
      if (localStorage.getItem("lens.mode") !== "injected") return;
      const first = firstAddress(a);
      setAddress(first);
      if (!first) setMode(undefined);
    };
    p.on("accountsChanged", onAccounts);
    return () => p.removeListener?.("accountsChanged", onAccounts);
  }, []);

  const refreshBalance = useCallback(() => {
    if (address) publicClient.getBalance({ address }).then(setBalance).catch(() => {});
  }, [address]);

  useEffect(() => {
    refreshBalance();
    const t = setInterval(refreshBalance, 10000);
    return () => clearInterval(t);
  }, [refreshBalance]);

  const connectInjected = useCallback(async () => {
    const p = eth();
    if (!p) {
      setError("No browser wallet found. Use LENS Wallet or open in MetaMask.");
      return;
    }
    setConnecting(true);
    setError(undefined);
    try {
      const first = firstAddress(await p.request({ method: "eth_requestAccounts" }));
      if (!first) throw new Error("The wallet returned no account.");
      await ensureMonad(p);
      setAddress(first);
      setMode("injected");
      localStorage.setItem("lens.mode", "injected");
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setConnecting(false);
    }
  }, []);

  const connectLens = useCallback(() => {
    let pk = readBurner();
    if (!pk) {
      pk = generatePrivateKey();
      localStorage.setItem(BURNER, pk);
    }
    setAddress(privateKeyToAccount(pk).address);
    setMode("lens");
    setError(undefined);
    localStorage.setItem("lens.mode", "lens");
  }, []);

  const disconnect = useCallback(() => {
    setAddress(undefined);
    setMode(undefined);
    setBalance(undefined);
    localStorage.removeItem("lens.mode");
  }, []);

  // LENS Wallet sends are serialized and nonces tracked locally, so two quick txs (e.g. startSession then
  // settleSession) never reuse a nonce, even when the fallback transport reads and broadcasts via different RPCs.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const nextNonce = useRef<{ addr: Address; n: number } | null>(null);

  /**
   * Sends a tx and waits for it. LENS Wallet signs locally with nonce/gas/fees fetched through standard
   * RPC calls, so it never depends on eth_fillTransaction (unsupported or rate-limited on public Monad RPCs).
   */
  const [lastTx, setLastTx] = useState<LastTx | null>(null);
  const send = useCallback(
    async (tx: { to: Address; data: Hex; value?: bigint }) => {
      let hash: Hex;
      let t0 = 0;
      if (mode === "lens") {
        const broadcast = async (): Promise<Hex> => {
          const account = burnerAccount();
          // estimateGas simulates the call, so a revert surfaces here (with its custom error) before anything is signed.
          const [pendingNonce, gas, fees] = await Promise.all([
            publicClient.getTransactionCount({ address: account.address, blockTag: "pending" }),
            publicClient.estimateGas({ account: account.address, to: tx.to, data: tx.data, value: tx.value }),
            publicClient.estimateFeesPerGas(),
          ]);
          const local = nextNonce.current?.addr === account.address ? nextNonce.current.n : 0;
          const nonce = Math.max(pendingNonce, local);
          const signed = await account.signTransaction({
            chainId: monadTestnet.id,
            type: "eip1559",
            to: tx.to,
            data: tx.data,
            value: tx.value ?? 0n,
            nonce,
            gas: (gas * 12n) / 10n, // Monad bills the gas limit, so keep the buffer small
            maxFeePerGas: fees.maxFeePerGas,
            maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
          });
          try {
            const h = await publicClient.sendRawTransaction({ serializedTransaction: signed });
            nextNonce.current = { addr: account.address, n: nonce + 1 };
            return h;
          } catch (e) {
            nextNonce.current = null; // resync from the chain next time
            throw e;
          }
        };
        const run = queue.current.then(broadcast, broadcast);
        queue.current = run.catch(() => {});
        hash = await run;
        t0 = performance.now();
      } else {
        const p = eth();
        if (!p || !address) throw new Error("Wallet not connected");
        await ensureMonad(p);
        const c = createWalletClient({ account: address, chain: monadTestnet, transport: custom(p) });
        // viem re-checks eth_chainId against `chain` before sending (ChainMismatchError otherwise).
        hash = await c.sendTransaction({ ...tx, chain: monadTestnet, account: address });
        t0 = performance.now(); // after the wallet popup, so user think-time is not counted
      }
      const rc = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
      if (rc.status !== "success") throw new Error(`Transaction reverted on-chain (${hash.slice(0, 10)}…)`);
      const ms = Math.round(performance.now() - t0);
      lastConfirm = { hash, ms };
      // Monad charges the gas limit, so the real fee is limit × effective price.
      publicClient.getTransaction({ hash }).then((t) => setLastTx({ hash, ms, fee: t.gas * rc.effectiveGasPrice })).catch(() => setLastTx({ hash, ms, fee: rc.gasUsed * rc.effectiveGasPrice }));
      refreshBalance();
      return hash;
    },
    [mode, address, refreshBalance]
  );

  const write = useCallback(
    (functionName: string, args: readonly unknown[], value?: bigint) =>
      send({ to: ESCROW_ADDRESS, data: encodeFunctionData({ abi: lensEscrowAbi, functionName: functionName as never, args: args as never }), value }),
    [send]
  );

  const sendRaw = useCallback((tx: { to: Address; data: Hex; value: bigint }) => send(tx), [send]);

  const signMessage = useCallback(
    async (message: string): Promise<Hex> => {
      if (mode === "lens") return burnerAccount().signMessage({ message });
      const p = eth();
      if (!p || !address) throw new Error("Wallet not connected");
      const c = createWalletClient({ account: address, chain: monadTestnet, transport: custom(p) });
      return c.signMessage({ account: address, message });
    },
    [mode, address]
  );

  const value = useMemo(
    () => ({ address, mode, balance, hasInjected, connecting, error, connectInjected, connectLens, disconnect, refreshBalance, write, sendRaw, signMessage, lastTx }),
    [address, mode, balance, hasInjected, connecting, error, connectInjected, connectLens, disconnect, refreshBalance, write, sendRaw, signMessage, lastTx]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWallet() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useWallet outside WalletProvider");
  return c;
}

/** Human-readable error from a viem / wallet error. */
const ERR_SELECTORS: Record<string, string> = Object.fromEntries(
  ["BadStatus", "NotAllowed", "TooLate", "TooEarly", "BadSignature", "BadInput", "TransferFailed"].map((n) => [toFunctionSelector(`${n}()`), n])
);

function safeStringify(e: unknown): string {
  try {
    return JSON.stringify(e, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) ?? "";
  } catch {
    return ""; // circular wallet errors must not make the error handler itself throw
  }
}

export function errMsg(e: unknown): string {
  const err = e as { shortMessage?: string; message?: string; code?: number; cause?: { reason?: string; data?: { errorName?: string } } } | null;
  const raw = safeStringify(e) + String(err?.message ?? "");
  const bySelector = Object.keys(ERR_SELECTORS).find((sel) => raw.includes(sel));
  const name = err?.cause?.data?.errorName || (bySelector ? ERR_SELECTORS[bySelector] : undefined);
  const map: Record<string, string> = {
    BadStatus: "This task is no longer in the right state.",
    NotAllowed: "Your wallet is not allowed to do this.",
    TooLate: "This task has expired.",
    TooEarly: "Too early — the timeout has not passed yet.",
    BadSignature: "The receipt signature is invalid.",
    BadInput: "Invalid input.",
    TransferFailed: "The transfer failed.",
  };
  if (name && map[name]) return map[name];
  const m = err?.shortMessage || err?.message || String(e);
  if (/insufficient funds/i.test(m)) return "Not enough testnet MON for this transaction (+ gas).";
  if (err?.code === 4001 || /user rejected|user denied|rejected the request/i.test(m)) return "Transaction rejected in wallet.";
  return m.split("\n")[0].slice(0, 160);
}
