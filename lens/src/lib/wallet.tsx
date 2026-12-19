"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createWalletClient, custom, numberToHex, type Address, type Hex, type WalletClient } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { lensEscrowAbi } from "./abi";
import { ESCROW_ADDRESS, monadTestnet, publicClient, rpcTransport } from "./chain";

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
}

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

  const client = useCallback(async (): Promise<WalletClient> => {
    if (mode === "lens") {
      const pk = localStorage.getItem("lens.burner") as Hex;
      return createWalletClient({ account: privateKeyToAccount(pk), chain: monadTestnet, transport: rpcTransport() });
    }
    const p = eth();
    if (!p || !address) throw new Error("Wallet not connected");
    await ensureMonad(p);
    return createWalletClient({ account: address, chain: monadTestnet, transport: custom(p) });
  }, [mode, address]);

  const write = useCallback(
    async (functionName: string, args: readonly unknown[], value?: bigint) => {
      const c = await client();
      const hash = await c.writeContract({
        address: ESCROW_ADDRESS,
        abi: lensEscrowAbi,
        functionName: functionName as never,
        args: args as never,
        value,
        chain: monadTestnet,
        account: c.account!,
      } as never);
      const rc = await publicClient.waitForTransactionReceipt({ hash });
      if (rc.status !== "success") throw new Error("Transaction reverted");
      refreshBalance();
      return hash;
    },
    [client, refreshBalance]
  );

  const sendRaw = useCallback(
    async (tx: { to: Address; data: Hex; value: bigint }) => {
      const c = await client();
      const hash = await c.sendTransaction({ ...tx, chain: monadTestnet, account: c.account! });
      const rc = await publicClient.waitForTransactionReceipt({ hash });
      if (rc.status !== "success") throw new Error("Transaction reverted");
      refreshBalance();
      return hash;
    },
    [client, refreshBalance]
  );

  const value = useMemo(
    () => ({ address, mode, balance, hasInjected, connecting, error, connectInjected, connectLens, disconnect, refreshBalance, write, sendRaw }),
    [address, mode, balance, hasInjected, connecting, error, connectInjected, connectLens, disconnect, refreshBalance, write, sendRaw]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWallet() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useWallet outside WalletProvider");
  return c;
}

/** Human-readable error from a viem / wallet error. */
export function errMsg(e: unknown): string {
  const err = e as { shortMessage?: string; message?: string; cause?: { reason?: string; data?: { errorName?: string } } };
  const name = err?.cause?.data?.errorName;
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
