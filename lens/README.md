# LENS — The Real World, On Demand

Pay someone nearby, **by the second**, to show you any place live. Escrow and settlement on **Monad Testnet** (test MON).

## How payment works
1. Requester locks `rate × maxDuration` in `LensEscrow` (`createTask`) and registers a throwaway **session key** held in their browser.
2. Provider accepts on-chain (`acceptTask`) and streams the phone camera over WebRTC (PeerJS signaling, STUN/TURN).
3. While video frames actually arrive, the requester's browser signs a cumulative receipt `(taskId, seconds)` every second and sends it over the data channel. No popups, no per-second transactions. If the video stalls, receipts stop.
4. One `settleSession(id, seconds, sig)` pays the provider 90%, the platform 10%, and refunds the unused budget. The contract checks the session-key signature and caps at the max budget, and a task can only be settled once.
5. Timeouts: `expireTask` refunds the requester if nobody accepts or a session is never settled.

## Public streams (many viewers)
`LensChannels` lets a broadcaster open a public stream at their GPS position. Each viewer `join`s with their own deposit and session key and signs per-second receipts (`LENS_VIEW`). When a viewer leaves, the broadcaster `settle`s that ticket; `endStream` + `settleMany` closes everyone in one transaction. If the broadcaster never settles, the viewer can `reclaim` the full deposit after the timeout.

## Contracts (Monad Testnet, chain 10143)
- LensEscrow: `0x4c090a2623cc551a74dcf4742a62de18142d4ad0`
- LensChannels: `0x315d7e7bbe0d24b326c65c805391fc917cfa3694`

The live counters on screen are estimates. The Payment Completed screen shows only values read back from the contract, with the real tx hash.

## Run
```bash
npm i
# .env.local: DEPLOYER_PRIVATE_KEY (funded at faucet.monad.xyz), optional METERED_APP / METERED_API_KEY for TURN
cd contracts && forge test && cd ..
node scripts/export-abi.mjs && node scripts/deploy.mjs   # writes NEXT_PUBLIC_ESCROW_ADDRESS
node scripts/deploy-channels.mjs                          # writes NEXT_PUBLIC_CHANNELS_ADDRESS
node scripts/e2e.mjs                                      # real on-chain flow check
npm run dev
```

## Human API
`POST /api/v1/tasks` → returns the funding tx · `GET /api/v1/tx/:hash` → task id · `GET /api/v1/tasks/:id` · `GET /api/v1/tasks/:id/result`. Playground at `/developers`.
