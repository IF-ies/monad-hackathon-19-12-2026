"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createWalletClient, custom, encodeFunctionData, numberToHex, toFunctionSelector, type Address, type Hex, type WalletClient } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { lensEscrowAbi } from "./abi";
import { ESCROW_ADDRESS, monadTestnet, publicClient } from "./chain";

type Mode = "injected" | "lens";
type Eip1193 = { request: (a: { method: string; params?: unknown[] }) => Promise<unknown>; on?: (e: string, f: (...a: unknown[]) => void) => void };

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
  /** Sends a contract write and waits for the receipt. Returns tx hash. */
  write: (functionName: string, args: readonly unknown[], value?: bigint) => Promise<Hex>;
  sendRaw: (tx: { to: Address; data: Hex; value: bigint }) => Promise<Hex>;
  /** Last transaction this wallet sent: measured broadcast→receipt time and the fee actually charged. */
  lastTx: LastTx | null;
}

let lastConfirm: { hash: Hex; ms: number } | null = null;
/** Broadcast→receipt time of the most recent tx sent from this page (read right after send resolves). */
export const confirmMs = (hash: Hex) => (lastConfirm?.hash === hash ? lastConfirm.ms : 0);

export type LastTx = { hash: Hex; ms: number; fee: bigint };

const Ctx = createContext<WalletCtx | null>(null);
const eth = (): Eip1193 | undefined => (typeof window !== "undefined" ? (window as unknown as { ethereum?: Eip1193 }).ethereum : undefined);

async function ensureMonad(p: Eip1193) {
  const hex = numberToHex(monadTestnet.id);
  try {
    await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
  } catch {
    await p.request({
      method: "wallet_addEthereumChain",
      params: [{ chainId: hex, chainName: "Monad Testnet", nativeCurrency: monadTestnet.nativeCurrency, rpcUrls: ["https://testnet-rpc.monad.xyz"], blockExplorerUrls: ["https://testnet.monadvision.com"] }],
    });
  }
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
    const saved = localStorage.getItem("lens.mode") as Mode | null;
    if (saved === "lens") {
      const pk = localStorage.getItem("lens.burner") as Hex | null;
      if (pk) {
        setAddress(privateKeyToAccount(pk).address);
        setMode("lens");
      }
    } else if (saved === "injected" && eth()) {
      eth()!.request({ method: "eth_accounts" }).then((a) => {
        const list = a as Address[];
        if (list[0]) {
          setAddress(list[0]);
          setMode("injected");
        }
      });
    }
  }, []);

  useEffect(() => {
    const p = eth();
    if (!p?.on) return;
    p.on("accountsChanged", (a) => {
      const list = a as Address[];
      if (localStorage.getItem("lens.mode") === "injected") setAddress(list[0]);
    });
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
      const a = (await p.request({ method: "eth_requestAccounts" })) as Address[];
      await ensureMonad(p);
      setAddress(a[0]);
      setMode("injected");
      localStorage.setItem("lens.mode", "injected");
    } catch (e) {
      setError((e as Error).message?.slice(0, 120));
    } finally {
      setConnecting(false);
    }
  }, []);

  const connectLens = useCallback(() => {
    let pk = localStorage.getItem("lens.burner") as Hex | null;
    if (!pk) {
      pk = generatePrivateKey();
      localStorage.setItem("lens.burner", pk);
    }
    setAddress(privateKeyToAccount(pk).address);
    setMode("lens");
    localStorage.setItem("lens.mode", "lens");
  }, []);

  const disconnect = useCallback(() => {
    setAddress(undefined);
    setMode(undefined);
    setBalance(undefined);
    localStorage.removeItem("lens.mode");
  }, []);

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
        const account = privateKeyToAccount(localStorage.getItem("lens.burner") as Hex);
        const [nonce, gas, fees] = await Promise.all([
          publicClient.getTransactionCount({ address: account.address, blockTag: "pending" }),
          publicClient.estimateGas({ account: account.address, to: tx.to, data: tx.data, value: tx.value }),
          publicClient.estimateFeesPerGas(),
        ]);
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
        t0 = performance.now();
        hash = await publicClient.sendRawTransaction({ serializedTransaction: signed });
      } else {
        const p = eth();
        if (!p || !address) throw new Error("Wallet not connected");
        await ensureMonad(p);
        const c: WalletClient = createWalletClient({ account: address, chain: monadTestnet, transport: custom(p) });
        hash = await c.sendTransaction({ ...tx, chain: monadTestnet, account: address });
        t0 = performance.now(); // after the wallet popup, so user think-time is not counted
      }
      const rc = await publicClient.waitForTransactionReceipt({ hash });
      if (rc.status !== "success") throw new Error("Transaction reverted");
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

  const value = useMemo(
    () => ({ address, mode, balance, hasInjected, connecting, error, connectInjected, connectLens, disconnect, refreshBalance, write, sendRaw, lastTx }),
    [address, mode, balance, hasInjected, connecting, error, connectInjected, connectLens, disconnect, refreshBalance, write, sendRaw, lastTx]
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
  ["BadStatus", "NotAllowed", "TooLate", "TooEarly", "BadSignature", "BadInput"].map((n) => [toFunctionSelector(`${n}()`), n])
);

export function errMsg(e: unknown): string {
  const err = e as { shortMessage?: string; message?: string; cause?: { reason?: string; data?: { errorName?: string } } };
  const raw = JSON.stringify(e, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) + String(err?.message ?? "");
  const bySelector = Object.keys(ERR_SELECTORS).find((sel) => raw.includes(sel));
  const name = err?.cause?.data?.errorName || (bySelector ? ERR_SELECTORS[bySelector] : undefined);
  const map: Record<string, string> = {
    BadStatus: "This task is no longer in the right state.",
    NotAllowed: "Your wallet is not allowed to do this.",
    TooLate: "This task has expired.",
    TooEarly: "Too early — the timeout has not passed yet.",
    BadSignature: "The receipt signature is invalid.",
    BadInput: "Invalid input.",
  };
  if (name && map[name]) return map[name];
  const m = err?.shortMessage || err?.message || String(e);
  if (/insufficient funds/i.test(m)) return "Not enough testnet MON for this transaction (+ gas).";
  if (/rejected|denied/i.test(m)) return "Transaction rejected in wallet.";
  return m.split("\n")[0].slice(0, 160);
}
