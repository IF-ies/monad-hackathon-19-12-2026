import { createPublicClient, defineChain, fallback, formatEther, http, type Address } from "viem";

// Several public RPCs with automatic failover: the official one gets rate-limited under hackathon load.
export const RPC_URLS = [
  ...(process.env.NEXT_PUBLIC_RPC_URL ? [process.env.NEXT_PUBLIC_RPC_URL] : []),
  "https://monad-testnet.drpc.org",
  "https://rpc-testnet.monadinfra.com",
  "https://testnet-rpc.monad.xyz",
];
export const RPC_URL = RPC_URLS[0];
export const rpcTransport = () =>
  fallback(RPC_URLS.map((u) => http(u, { retryCount: 1, retryDelay: 300 })), {
    rank: false,
    retryCount: 2,
    // Rate-limited public RPCs sometimes answer with JSON-RPC errors instead of HTTP 429: fail over on those too.
    shouldThrow: (err: Error) => /reverted|insufficient funds|nonce too low|already known|user rejected/i.test(err.message),
  });
export const EXPLORER = "https://testnet.monadvision.com";

export const monadTestnet = defineChain({
  id: 10143,
  name: "Monad Testnet",
  nativeCurrency: { name: "Testnet MON", symbol: "MON", decimals: 18 },
  rpcUrls: { default: { http: RPC_URLS } },
  blockExplorers: { default: { name: "MonadVision", url: EXPLORER } },
  testnet: true,
});

export const ESCROW_ADDRESS = (process.env.NEXT_PUBLIC_ESCROW_ADDRESS || "") as Address;
export const escrowConfigured = /^0x[0-9a-fA-F]{40}$/.test(ESCROW_ADDRESS);

export const publicClient = createPublicClient({ chain: monadTestnet, transport: rpcTransport(), pollingInterval: 1000 });

export const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const addressUrl = (a: string) => `${EXPLORER}/address/${a}`;

export function fmtMON(wei: bigint | undefined, digits = 4): string {
  if (wei === undefined) return "—";
  const n = Number(formatEther(wei));
  return n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export const short = (a?: string, n = 4) => (a ? `${a.slice(0, 2 + n)}…${a.slice(-n)}` : "");
