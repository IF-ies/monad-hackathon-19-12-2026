// End-to-end check against the deployed contract on Monad Testnet:
// create (escrow) -> accept -> startSession (session-key sig) -> requester claims 0s -> provider settles 20s receipt -> verify split + refund.
import fs from "node:fs";
import { fallback, createPublicClient, createWalletClient, defineChain, encodeAbiParameters, formatEther, http, keccak256, parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { abi } from "./abi-runtime.mjs";

const env = Object.fromEntries(fs.readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
const monad = defineChain({ id: 10143, name: "Monad Testnet", nativeCurrency: { name: "MON", symbol: "MON", decimals: 18 }, rpcUrls: { default: { http: ["https://testnet-rpc.monad.xyz"] } } });
const address = env.NEXT_PUBLIC_ESCROW_ADDRESS;
const pub = createPublicClient({ chain: monad, transport: fallback(["https://rpc-testnet.monadinfra.com","https://testnet-rpc.monad.xyz","https://monad-testnet.drpc.org"].map((u) => http(u, { retryCount: 3 }))) });
const requester = privateKeyToAccount(env.DEPLOYER_PRIVATE_KEY);
const provider = privateKeyToAccount(generatePrivateKey());
const sk = privateKeyToAccount(generatePrivateKey());
const rw = createWalletClient({ account: requester, chain: monad, transport: fallback(["https://rpc-testnet.monadinfra.com","https://testnet-rpc.monad.xyz","https://monad-testnet.drpc.org"].map((u) => http(u, { retryCount: 3 }))) });
const pw = createWalletClient({ account: provider, chain: monad, transport: fallback(["https://rpc-testnet.monadinfra.com","https://testnet-rpc.monad.xyz","https://monad-testnet.drpc.org"].map((u) => http(u, { retryCount: 3 }))) });
const wait = async (hash, label) => { const rc = await pub.waitForTransactionReceipt({ hash }); if (rc.status !== "success") throw new Error(label + " reverted"); console.log(`✓ ${label.padEnd(16)} ${hash}`); return rc; };
const digest = (tag, id, secs) => keccak256(secs === undefined
  ? encodeAbiParameters([{ type: "string" }, { type: "uint256" }, { type: "address" }, { type: "uint256" }], [tag, 10143n, address, id])
  : encodeAbiParameters([{ type: "string" }, { type: "uint256" }, { type: "address" }, { type: "uint256" }, { type: "uint32" }], [tag, 10143n, address, id, secs]));

await wait(await rw.sendTransaction({ to: provider.address, value: parseEther("0.3") }), "fund provider gas");
const rate = parseEther("0.001");
const rc = await wait(await rw.writeContract({ address, abi, functionName: "createTask", args: [0, 38720000, 35480000, rate, 30, 900, sk.address, "E2E: show the crowd level"], value: rate * 30n }), "createTask");
const id = BigInt(rc.logs.find((l) => l.address.toLowerCase() === address.toLowerCase()).topics[1]);
console.log("  task id", id);
await wait(await pw.writeContract({ address, abi, functionName: "acceptTask", args: [id] }), "acceptTask");
await wait(await pw.writeContract({ address, abi, functionName: "startSession", args: [id, await sk.signMessage({ message: { raw: digest("LENS_START", id) } })] }), "startSession");
// Requester tries to under-report (0 s): this only records a claim, it cannot settle over the provider.
await wait(await rw.writeContract({ address, abi, functionName: "settleSession", args: [id, 0, "0x"] }), "requester claim 0s");
const before = await pub.getBalance({ address: provider.address });
const sig = await sk.signMessage({ message: { raw: digest("LENS_RECEIPT", id, 20) } });
const src = await wait(await pw.writeContract({ address, abi, functionName: "settleSession", args: [id, 20, sig] }), "settleSession");
const t = await pub.readContract({ address, abi, functionName: "getTask", args: [id] });
const gas = src.gasUsed * src.effectiveGasPrice;
const after = await pub.getBalance({ address: provider.address });
console.log(`  used ${t.usedSeconds}s · provider ${formatEther(t.providerPaid)} · fee ${formatEther(t.feePaid)} · refund ${formatEther(t.refunded)} MON`);
if (t.providerPaid !== parseEther("0.018") || t.feePaid !== parseEther("0.002") || t.refunded !== parseEther("0.01")) throw new Error("split mismatch");
if (after + gas - before !== parseEther("0.018")) console.log("  (provider balance delta incl. gas:", formatEther(after + gas - before), ")");
console.log("E2E OK — explorer: https://testnet.monadvision.com/tx/" + src.transactionHash);
