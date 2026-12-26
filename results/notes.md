# Mutation Notes (manual survivor inspection)

Receipts: `reports/mutation/baseline.json` and `reports/mutation/properties.json` (committed raw Stryker outputs); `results/summary.json` / `results/summary.md` are regenerated from them. Both runs mutate the same 273 mutants in `src/rate-limiter.ts` (identical mutant IDs).

- `agent-baseline`: 141 killed, 86 survived, 0 timeout, 46 no-coverage -> **51.65%**
- `properties`: 203 killed, 42 survived, 0 timeout, 28 no-coverage -> **74.36%**
- Head-to-head: 133 killed by both, **70 killed only by properties**, 8 killed only by baseline (mostly `RateLimiter` wrapper), 32 survived by both, 19 no-coverage in both.

Inspected 10+ survivors from the 32 shared survivors (plus no-coverage mutants). Mutant IDs refer to the Stryker JSON reports.

## 1) Real spec/test gap

- **`#47` (Survived both) — `src/rate-limiter.ts:85` `typeof request.key !== "string"` -> `false`**  
  Non-string keys (e.g. `key: 123`) are accepted. INV13 tests `key: ""` but never a non-string key. *Gap: invalid input types are only partially covered.*
- **`#76` (Survived both) — `src/rate-limiter.ts:89` `typeof request.requestId !== "string"` -> `false`**  
  Non-string `requestId` (e.g. `123`) is accepted into `seenRequestIds`. INV13 tests empty string `requestId: ""` but not a non-string value. *Gap: same input-type coverage hole for idempotency keys.*
- **`#240` (Survived both) — `src/rate-limiter.ts:223` `"allowed"` -> `""`**  
  Corrupts `reason` on the capacity-allow path. Baseline asserts `allowed`/`remaining` but not `reason`; INV6 checks `res.decision.allowed && res.decision.reason === "allowed"` which short-circuits when `reason` is corrupted. *Gap: `reason === "allowed"` is never asserted on allowed decisions.*
- **`#213` (Survived both) — `src/rate-limiter.ts:203` `request.cost === 0` -> `false`**  
  Zero-cost requests no longer record their `requestId` as seen. INV15 only checks `allowed` and `used`; no test replays a zero-cost request with the same `requestId`. *Gap: idempotency of zero-cost requests is untested (and SPEC.md is silent on whether it is required).*
- **`#166` (Survived both) — `src/rate-limiter.ts:156` `-1` -> `+1` in `lastSeenNowMs !== -1`**  
  Disables the monotonic-time guard specifically when `lastSeenNowMs == 1`. INV12 only tests `lastSeenNowMs == 100`. *Gap: clock-skew guard tested at a single timestamp; a sharp property/test boundary to add.*
- **`#89/#97/#105/#113` (Survived both) — `src/rate-limiter.ts:105-108` `||` -> `&&` in `isValidState`**  
  Accepts malformed state fields (e.g. `used: 1.5`). Neither suite fuzzes malformed internal state objects. *Gap: defensive validation is untested from the pure `evaluate()` entry point.*
- **`#148/#150/#152/#154/#155/#156` (Survived both) — `src/rate-limiter.ts:140-144` invalid-path `safeReset`/`safeRemaining`**  
  Corrupts decision fields on the `denied_invalid` early return. Both suites assert `reason`/state-unchanged but not `remaining` or `resetAtMs` on invalid inputs. *Gap + small spec ambiguity: SPEC.md requires non-negative accounting but does not pin invalid-path decision fields.*

## 2) Equivalent mutant (same observable behavior under the spec)

- **`#241/#243` (Survived both) — `src/rate-limiter.ts:228` `penaltyMs > 0` -> `true` / `>= 0`**  
  With `penaltyMs == 0`, `blockedUntilMs` becomes `nowMs`; since the block check is strict (`nowMs < blockedUntilMs`), the state change is never observable. Equivalent.
- **`#8` (Survived both) — `src/rate-limiter.ts:69` `typeof value === "number"` -> `true`**  
  `Number.isInteger(value)` already rejects non-numbers, so the redundant type check has no observable effect. Equivalent.
- **`#206` (Survived both) — `src/rate-limiter.ts:195` `request.requestId !== undefined` -> `true`**  
  For valid states `seenRequestIds` contains only strings, so `includes(undefined)` is always false. Equivalent under valid inputs.
- **`#2` (Survived both) — `src/rate-limiter.ts:63` `seenRequestIds: []` -> `["Stryker was here"]`**  
  Equivalent under current generated inputs and tests, with a caveat: a real user choosing that literal `requestId` would collide. Classified as noise under the current oracle; kill it by asserting `initialState().seenRequestIds` is empty.

## 3) No coverage / unreachable branch

- **`#251/#252/#260/#262/#265` (28 NoCoverage in properties) — `src/rate-limiter.ts:247-284` `RateLimiter` wrapper**  
  The property suite targets the pure `evaluate()` core; the stateful adapter is out of its scope. Seven of these are killed by the agent baseline (`baselineOnlyKilled`). *Not dead code — suite-scope coverage gap.*
- **`#88/#91/#96/#99/#104/#107/#112/#115/#122/#126` (NoCoverage in baseline, Survived in properties) — `src/rate-limiter.ts:105-110` defensive `isValidState` branches**  
  Not reachable via normal API use because states are only created by `initialState()` / `cloneState()`. Reachable only if malformed state is passed directly to `evaluate()`. *Effectively unreachable without targeted invalid-state fuzzing (see gap above).*
- **19 mutants with `NoCoverage` in both suites** — mostly defensive fallback branches on invalid internal state/config combinations. Same cause.

## Follow-ups (to close real gaps)

1. Add invalid-type cases (`key: 123`, `requestId: 123`) to INV13.
2. Assert `reason === "allowed"` on every allowed decision, and assert `remaining`/`resetAtMs` on `denied_invalid` paths (or mark them unspecified in SPEC.md).
3. Test clock-skew guard with `lastSeenNowMs == 1` and zero-cost `requestId` replay.
4. Fuzz malformed state objects in a dedicated property (or document `evaluate()`'s state precondition in SPEC.md).
5. Add wrapper-focused tests if we want the properties suite to also cover `RateLimiter`.

Reproduce/verify every number in this file: `npm run report -- --check`.
