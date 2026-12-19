// Deploys LensEscrow to Monad Testnet. Reads DEPLOYER_PRIVATE_KEY (and optional TREASURY_ADDRESS) from .env.local.
import fs from "node:fs";
import { fallback, createWalletClient, createPublicClient, http, defineChain } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()])
);
const pk = env.DEPLOYER_PRIVATE_KEY;
if (!pk) throw new Error("DEPLOYER_PRIVATE_KEY missing in .env.local");
const monad = defineChain({ id: 10143, name: "Monad Testnet", nativeCurrency: { name: "MON", symbol: "MON", decimals: 18 }, rpcUrls: { default: { http: ["https://testnet-rpc.monad.xyz"] } } });
const account = privateKeyToAccount(pk.startsWith("0x") ? pk : `0x${pk}`);
const { abi } = await import("./abi-runtime.mjs");
const { bytecode } = JSON.parse(fs.readFileSync("scripts/bytecode.json", "utf8"));
const wallet = createWalletClient({ account, chain: monad, transport: fallback(["https://rpc-testnet.monadinfra.com","https://testnet-rpc.monad.xyz","https://monad-testnet.drpc.org"].map((u) => http(u, { retryCount: 3 }))) });
const pub = createPublicClient({ chain: monad, transport: fallback(["https://rpc-testnet.monadinfra.com","https://testnet-rpc.monad.xyz","https://monad-testnet.drpc.org"].map((u) => http(u, { retryCount: 3 }))) });
console.log("Deployer:", account.address, "balance:", Number(await pub.getBalance({ address: account.address })) / 1e18, "MON");
const hash = await wallet.deployContract({ abi, bytecode, args: [env.TREASURY_ADDRESS || account.address] });
console.log("tx:", hash);
const rc = await pub.waitForTransactionReceipt({ hash });
console.log("LensEscrow deployed at:", rc.contractAddress, "block", rc.blockNumber);
let txt = fs.readFileSync(".env.local", "utf8");
txt = txt.match(/^NEXT_PUBLIC_ESCROW_ADDRESS=.*$/m) ? txt.replace(/^NEXT_PUBLIC_ESCROW_ADDRESS=.*$/m, `NEXT_PUBLIC_ESCROW_ADDRESS=${rc.contractAddress}`) : txt + `\nNEXT_PUBLIC_ESCROW_ADDRESS=${rc.contractAddress}\n`;
fs.writeFileSync(".env.local", txt);
console.log("Saved NEXT_PUBLIC_ESCROW_ADDRESS to .env.local");
