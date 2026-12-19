# LENS — The real world, on demand

**Pay someone nearby, by the second, to show you any place live. Settled on Monad.**

Built at the Monad Hackathon, 19 December 2026.

> **Live app:** https://lens-delta-seven.vercel.app/ · Demo video: _add link_

---

## The problem

Maps tell you where a place is, not what is happening there right now. Is the square crowded? Is the shop open? Is there a queue at the gas station? The only way to know is to be there, or to ask someone who is.

## What LENS does

1. **Request a view.** Pick any spot on the map, say what you want to see, and lock a budget in escrow (e.g. 0.001 MON/s × 30 s).
2. **Someone nearby accepts** on-chain and goes live from their phone camera.
3. **You pay only for the seconds you actually see.** While video frames are arriving, your browser signs a receipt every second. If the video stalls, the receipts stop, and so does the payment.
4. **One transaction settles everything:** 90% to the provider, 10% platform fee, the unused budget refunded automatically.

You can also steer the person like a drone ("turn left", "get closer", "tilt up") while you watch.

## Why Monad

Paying per second normally means one transaction per second, or trusting a middleman. LENS does neither:

- **Off-chain streaming receipts.** A throwaway session key, registered on-chain when the task is created, signs cumulative `(taskId, seconds)` receipts in the browser. No wallet popups and no per-second transactions.
- **One on-chain settlement.** `settleSession` checks the signature, caps at the locked budget, splits the payment and refunds the rest, all in one transaction.
- **Monad's fast finality makes it feel instant.** Funding, accepting and settling confirm in about a second, so the on-chain steps fit inside a live, real-time experience.

## Features

| | |
|---|---|
| **Live views** | 1:1 paid video sessions over WebRTC, metered by frames that actually arrived |
| **Photo tasks** | Ask for a photo; the image is stored on-chain in the event log and paid on approval |
| **Human-drone controls** | The requester sends camera commands to the provider in real time |
| **Public streams** | One broadcaster, many viewers; each viewer pays per second with their own deposit |
| **Super Chat** | On-chain tips shown over the stream with their confirmation time |
| **Moments** | A feed of completed views, profiles, a leaderboard and share cards |
| **Human API** | A REST API so AI agents can hire a human to see the real world for them |
| **LENS Wallet** | A built-in browser wallet for one-tap onboarding; MetaMask also supported |

## Security and fairness

- **The requester cannot under-pay.** A requester's own settle call only records a claim. The provider has a 5-minute window to answer with a higher signed receipt.
- **The provider cannot over-claim.** Every paid second needs a receipt signed by the requester's session key, and payment is capped at the locked budget.
- **Funds never get stuck.** `expireTask` refunds the requester if nobody accepts or a session is never settled. In public streams, viewers can `reclaim` their deposit.
- **Peers are authenticated.** Both sides of the WebRTC connection prove their on-chain identity before any video or receipt is exchanged.
- **No server-side keys at runtime.** The API only builds unsigned transactions, and the caller's wallet pays.
- **Privacy policy built in.** Requests that target specific people or private spaces are rejected. No video is stored.

## Contracts (Monad Testnet, chain 10143)

| Contract | Address |
|---|---|
| `LensEscrow` — live and photo tasks | [`0x840617a5aaf79acb6fa779ea857cf63a5fca7980`](https://testnet.monadvision.com/address/0x840617a5aaf79acb6fa779ea857cf63a5fca7980) |
| `LensChannels` — public multi-viewer streams | [`0x5c6083af59145088177382b8b322c1ba57537e1f`](https://testnet.monadvision.com/address/0x5c6083af59145088177382b8b322c1ba57537e1f) |

Example settlement from the end-to-end test (20 s streamed → 0.018 MON to the provider, 0.002 MON fee, 0.01 MON refunded): [view on explorer](https://testnet.monadvision.com/tx/0xde75196ca4fc8c30ecf2e33e391e658622b6d0d3c887d0f7beaea51374355bb5)

## Tech stack

- **Contracts:** Solidity 0.8.28, Foundry (26 tests)
- **App:** Next.js 16, React 19, Tailwind CSS 4, Framer Motion
- **Chain:** viem, with failover across several Monad RPCs
- **Video:** WebRTC via PeerJS, with STUN/TURN (Metered)
- **Map:** Leaflet with OpenStreetMap / Nominatim

## Run locally

```bash
cd lens
npm i
```

Create `lens/.env.local`:

```bash
DEPLOYER_PRIVATE_KEY=0x...     # only used by the deploy/test scripts; fund it at https://faucet.monad.xyz
METERED_APP=...                # optional, TURN relay for strict NATs
METERED_API_KEY=...            # optional
```

Deploy (or reuse the addresses above as `NEXT_PUBLIC_ESCROW_ADDRESS` and `NEXT_PUBLIC_CHANNELS_ADDRESS`):

```bash
cd contracts && forge test && cd ..
node scripts/export-abi.mjs && node scripts/deploy.mjs
node scripts/deploy-channels.mjs
node scripts/e2e.mjs           # real on-chain flow check
npm run dev                    # http://localhost:3000
```

Live sessions need two devices (or two browsers): one requests, the other accepts and streams.

## Human API

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/v1/tasks` | Create a task; returns the unsigned funding transaction |
| `GET` | `/api/v1/tx/:hash` | Verify the funding transaction and get the task id |
| `GET` | `/api/v1/tasks/:id` | Task status, read from Monad |
| `GET` | `/api/v1/tasks/:id/result` | Photo or live-session result plus the settlement transaction |
| `GET` | `/api/v1/tasks?lat=&lng=&status=open` | Open tasks near a point |

Try it in the playground at `/developers`.

## Repository layout

```
lens/
├── contracts/   Solidity contracts and Foundry tests
├── scripts/     Deploy, fund and end-to-end scripts
└── src/         Next.js app (pages, API routes, components, chain and WebRTC logic)
```

More detail on the payment flow is in [`lens/README.md`](lens/README.md).
