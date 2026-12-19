// Sends test MON from the deployer wallet to LENS test wallets: node scripts/fund.mjs <address> <amount> [...]
import fs from "node:fs";
import { createPublicClient, createWalletClient, defineChain, fallback, http, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
const env = Object.fromEntries(fs.readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
const monad = defineChain({ id: 10143, name: "Monad Testnet", nativeCurrency: { name: "MON", symbol: "MON", decimals: 18 }, rpcUrls: { default: { http: ["https://testnet-rpc.monad.xyz"] } } });
const transport = fallback(["https://rpc-testnet.monadinfra.com", "https://testnet-rpc.monad.xyz", "https://monad-testnet.drpc.org"].map((u) => http(u, { retryCount: 3 })));
const pub = createPublicClient({ chain: monad, transport });
const w = createWalletClient({ account: privateKeyToAccount(env.DEPLOYER_PRIVATE_KEY), chain: monad, transport });
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i += 2) {
  const hash = await w.sendTransaction({ to: args[i], value: parseEther(args[i + 1]) });
  await pub.waitForTransactionReceipt({ hash });
  console.log(`sent ${args[i + 1]} MON -> ${args[i]}  ${hash}`);
}
