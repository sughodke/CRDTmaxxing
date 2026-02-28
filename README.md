# Multiplayer Kanban over Verified CRDTs

A real-time multiplayer Kanban board where all state logic runs through formally verified CRDT operations. 6 Low\* modules verified by F\*, compiled to JavaScript via karamel-js, rendered by React, synced over Bun WebSockets, persisted to SQLite.

Each browser tab is a real CRDT replica. No conflict resolution needed — convergence is guaranteed by construction.

```
Browser Tab (Replica)              Bun Server
┌──────────────────────┐      ┌─────────────────────────┐
│ React (rendering)    │      │ Bun.serve()              │
│   ↕                  │ ws   │   WebSocket pub/sub      │
│ Verified CRDT state  │◄────►│   SQLite (bun:sqlite)    │
│ (typed arrays)       │      │   serves static files    │
└──────────────────────┘      └─────────────────────────┘
```

## Quick Start

```bash
cd e2e
bun install
bun dev
# Open 2 browser tabs to http://localhost:3000
```

## Verification Pipeline

The Kanban state logic is written in Low\* (a subset of F\*), formally verified, then compiled to JavaScript through the following pipeline:

```
Kanban.fst  ──►  fstar.exe ──►  out.krml  ──►  Karamel.exe ──►  Kanban.js
 (Low*)        (verify +        (KaRaMeL      (-backend js)     (ES module,
                extract)          IR)                             zero deps)
```

### 1. Verify and extract to KaRaMeL IR

```bash
nix-shell ../shell.nix --run "
  cd ../lowstar && fstar.exe --codegen krml --odir out \
    Kanban.fst GCounter.fst GrowSet.fst LWWRegister.fst PNCounter.fst TwoPSet.fst
"
```

Output:
```
Verified module: GCounter
Verified module: Kanban
Verified module: GrowSet
Verified module: LWWRegister
Verified module: PNCounter
Verified module: TwoPSet
All verification conditions discharged successfully
```

### 2. Extract KaRaMeL IR to JavaScript

```bash
../karamel/_build/default/src/Karamel.exe \
  -backend js \
  -tmpdir ../lowstar/out/js \
  -skip-compilation -skip-linking \
  -bundle 'FStar.*' -bundle 'LowStar.*' -bundle 'C.*' -bundle 'Prims' \
  ../lowstar/out/out.krml
```

Output:
```
KaRaMeL: wrote out .js files for GCounter, Kanban, LWWRegister, PNCounter, GrowSet, TwoPSet
```

### 3. Copy extracted JS to the app

```bash
cp ../lowstar/out/js/Kanban.js verified/out/js/
```

## Verified Modules

| Module | F\* Source | JS Output | Purpose |
|--------|-----------|-----------|---------|
| `Kanban` | `verified/Kanban.fst` | `verified/out/js/Kanban.js` | Card-to-column map via array of LWW registers + GCounter |
| `GCounter` | `verified/GCounter.fst` | `verified/out/js/GCounter.js` | Grow-only counter (card ID allocation) |
| `GrowSet` | `verified/GrowSet.fst` | `verified/out/js/GrowSet.js` | Grow-only set (used by TwoPSet) |
| `LWWRegister` | `verified/LWWRegister.fst` | `verified/out/js/LWWRegister.js` | Last-writer-wins register |
| `TwoPSet` | `verified/TwoPSet.fst` | `verified/out/js/TwoPSet.js` | Two-phase set |
| `PNCounter` | `verified/PNCounter.fst` | `verified/out/js/PNCounter.js` | Positive-negative counter |

Total verified JS output: ~3.3 KB, zero runtime dependencies.

## How Kanban.fst Works

Each card is assigned to a column via an LWW register (3 × uint32: `[column, timestamp, replica_id]`). 256 card slots are packed into a flat `Uint32Array(768)`. A `GCounter(16)` tracks card ID allocation across up to 16 replicas.

```fstar
noeq type kanban = {
  columns: B.lbuffer U32.t 768;   (* 256 cards × 3 fields *)
  counter: GCounter.gcounter;      (* 16 nodes *)
}
```

Column encoding: `0 = unassigned, 1 = todo, 2 = doing, 3 = done`.

Merge uses per-slot LWW semantics — higher timestamp wins, higher replica_id breaks ties. F\* verifies:
- All buffer accesses are in-bounds (`card_id < 256 ⇒ card_id × 3 + 2 < 768`)
- Merge postcondition specifies exactly which values are written in each branch
- Memory safety (modifies only dst, src untouched, both remain live)

The extracted `Kanban.js` (70 lines) runs identically on both client and server.

## Wire Protocol

State is serialized as a flat binary buffer over WebSocket:

```
[columns: Uint32Array(768)]  [counter: Uint32Array(16)]
 ├─ 3072 bytes ─────────┤    ├─ 64 bytes ────────────┤
```

Total: 3136 bytes per sync message. Sent as binary `ArrayBuffer`.

## Architecture

### Application Layer (TypeScript)

| File | Purpose |
|------|---------|
| `src/crdt/kanban.ts` | Typed wrapper over verified JS — `addCard`, `moveCard`, `getCards`, `mergeStates` |
| `src/crdt/sync.ts` | Binary serialize/deserialize (3136 bytes) |
| `src/hooks/useKanban.ts` | React hook: local CRDT state + WebSocket sync |
| `src/components/*.tsx` | React rendering: App, Board, Column, Card |
| `server.ts` | Bun WebSocket server + SQLite persistence |

### Timestamp Strategy

The application layer uses a monotonic clock for LWW timestamps:

```typescript
let lastTs = 0;
function now(): number {
  const t = (Date.now() / 1000) >>> 0;  // seconds since epoch, fits uint32
  lastTs = t > lastTs ? t : lastTs + 1;  // monotonic within replica
  return lastTs;
}
```

On merge, the local clock is advanced past any remote timestamp:

```typescript
for (let i = 1; i < MAX_CARDS; i++) {
  const remoteTs = src.columns[i * 3 + 1];
  if (remoteTs > lastTs) lastTs = remoteTs;
}
```

This ensures subsequent local operations always produce a strictly higher timestamp than anything previously seen, so they always win the LWW comparison. This is an application concern — the verified F\* code is correct for any valid timestamps; the clock strategy determines UX semantics (whose write "wins"), not correctness.

## Design Decisions

**Why LWW registers instead of TwoPSets for columns?** The initial implementation used a TwoPSet per column. Moving a card forward (remove from source, add to destination) worked, but moving backward failed silently — TwoPSets permanently reject re-adding removed elements. LWW registers freely overwrite column assignments with newer timestamps.

**Why is the clock in TypeScript, not F\*?** The Low\* code verifies merge semantics — given timestamps, it picks the right winner. Timestamp generation is environment-dependent (`Date.now()` doesn't exist in Low\*'s memory model) and policy-dependent (different apps might use Lamport clocks, HLCs, or server-assigned timestamps). The verified layer guarantees convergence for any timestamps; the app layer provides the clock.

**Why does the server also run verified merge?** The same `Kanban.js` runs on both client and server. The server merges incoming state before broadcasting, so new clients get a single merged state on connect rather than replaying history.

## Tests

16 Playwright tests covering single-page operations, multi-tab sync, and convergence:

```bash
bun run test        # headless
bun run test:ui     # interactive UI
```

Tests auto-start the server via Playwright's `webServer` config.

| Category | Tests |
|----------|-------|
| Page load, connection, add card | 3 |
| Single-page moves (forward + backward) | 3 |
| Two-page sync (add + move) | 2 |
| Two-page moves (round-trip, parallel, rapid, counts) | 6 |
| Multiple cards, persistence | 2 |

## Project Structure

```
e2e/
├── verified/                    # Verified core
│   ├── *.fst                    # 6 Low* source files
│   └── out/js/                  # karamel-js output (ES modules)
├── src/
│   ├── crdt/
│   │   ├── kanban.ts            # Typed wrapper over verified JS
│   │   └── sync.ts              # Binary serialize/deserialize
│   ├── components/
│   │   ├── App.tsx              # Root — board + connection status
│   │   ├── Board.tsx            # 3 columns + Add Card button
│   │   ├── Column.tsx           # Card list with count
│   │   └── Card.tsx             # Card with move arrows
│   ├── hooks/
│   │   └── useKanban.ts         # React hook: CRDT state + WS sync
│   └── frontend.tsx             # Entry point with HMR
├── tests/
│   └── kanban.spec.ts           # 16 Playwright tests
├── server.ts                    # Bun WebSocket + SQLite server
├── index.html                   # Tailwind CDN
├── playwright.config.ts
├── package.json
├── bunfig.toml
└── tsconfig.json
```

## Prerequisites

- [Bun](https://bun.sh) (runtime + bundler + package manager)
- [F\*](https://github.com/FStarLang/FStar) and [Z3](https://github.com/Z3Prover/z3) (for verification — available via `nix-shell ../shell.nix`)
- [karamel-js](../karamel/) (for JS extraction — pre-built at `../karamel/_build/default/src/Karamel.exe`)

## Scripts

```bash
bun dev             # Dev server with HMR at http://localhost:3000
bun run build       # Static build to dist/
bun start           # Production server
bun run test        # Run Playwright tests
bun run test:ui     # Playwright interactive UI
```
