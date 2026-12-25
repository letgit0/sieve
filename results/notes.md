# Mutation Notes (manual survivor inspection)

Source: `results/summary.json` (generated 2026-12-25T04:58:50.638Z).

- `agent-baseline`: 273 mutants, 141 killed, 86 survived, 0 timeout, 46 no-coverage, score 51.65%.
- `properties`: 273 mutants, 71 killed, 42 survived, 0 timeout, 28 no-coverage, 132 runtime errors, score 50.35% (denominator 141; runtime/compile errors excluded from score).
- Inspected: 10 survivors/no-coverage mutants (IDs from Stryker JSON reports) across both suites.

## 1) Real spec/test gaps

- **`#58` (Survived, baseline) — `src/rate-limiter.ts:86` `request.cost <= 0`**  
  Mutant rejects `cost == 0` as invalid. The agent-baseline suite never exercises a zero-cost request, so it misses this. The properties suite catches it via INV15 (zero-cost allowed when not blocked/invalid). *Gap: baseline missing a zero-cost case.*

- **`#76` (Survived, baseline) — `src/rate-limiter.ts:89` empty `requestId` guard flipped to `false`**  
  Mutant would accept `requestId: ""`. Baseline has no test for empty requestId; properties INV13 kills this (`requestId: ""` must be `denied_invalid`). *Gap: baseline missing invalid-idempotency-key validation case.*

- **`#17` / `#24` (Survived, baseline) — `src/rate-limiter.ts:73-74` boundary operators (`limit <= 0`, `windowMs < 0`)**  
  Mutants make `limit == 0` or `windowMs == 0` be treated differently than spec. Baseline only uses `limit: 5, windowMs: 1000`, so it never probes boundary-valid configs. Properties partially constrain this via generated valid configs, but the suite does not assert “valid config must not yield `denied_invalid`” as a standalone invariant, so some boundary-config mutants survive. *Gap: missing explicit boundary-validity tests (e.g., `limit: 0` is valid; `windowMs: 0` is invalid).*

- **`#89/#97/#105/#113` (Survived, properties) — `src/rate-limiter.ts:105-108` `isValidState` uses `&&` instead of `||`**  
  Mutant accepts non-integer, non-negative state fields (e.g., `used: 1.5`) because `!isInteger(x) && x < 0` is false. The properties suite generates reachable/valid states and never feeds malformed state objects, so it doesn't detect this. *Gap: no property/test fuzzing malformed internal state; spec requires integer/non-negative state but tests don't assert it.*

- **`#154/#156` (Survived, properties) — `src/rate-limiter.ts:144` invalid-path `remaining` calculation (`Math.min` / `limit - burst`)**  
  Mutants corrupt the `remaining` value returned on the invalid-input early-return path. Current properties check remaining mainly on normal paths; the invalid-input property asserts `denied_invalid` + state unchanged but not the `remaining/resetAt` fields. *Gap: spec says “no negative accounting” / safe decision even on invalid input, but decision-field expectations for invalid paths are underspecified and untested.*

## 2) Equivalent mutants (same observable behavior under the spec)

- **`#2` (Survived, both) — `src/rate-limiter.ts:63` `initialState().seenRequestIds` `[]` -> `["Stryker was here"]`**  
  Every caller gets `initialState()`/cloned arrays; tests compare states produced by the same implementation. There is no spec-observable external oracle for the literal initial sentinel contents beyond “empty/no seen IDs”. Under current tests this behaves equivalently. *Action: make the invariant explicit (e.g., assert `seenRequestIds` deep-equals `[]`) if we want to pin it.*

- **`#8` (Survived, both) — `src/rate-limiter.ts:69` `isInteger` guard relaxed (`typeof === "number"` forced true)**  
  `Number.isInteger` already implies numeric type in practice; with the surrounding type checks and integer-only generated inputs, this mutant is effectively equivalent for observable behavior. *Equivalent/noise given JS number semantics and current spec surface.*

- **`#164/#166` (Survived, properties) — `src/rate-limiter.ts:156` invalid-config/state early-return condition tweaked**  
  The function already returns a safe `denied_invalid` decision for invalid input; several mutants only change *which* fallback branch computes the safe decision, not the observable result for inputs the spec considers valid/handled. Classified as equivalent/low-signal unless we tighten spec for malformed internal state shape.

## 3) No coverage / unreachable (by the suite)

- **`#251/#252/#260/#262/#265` (NoCoverage, properties) — `src/rate-limiter.ts:247-284` `RateLimiter` wrapper methods (`setConfig`/`getState`/`check`)**  
  The properties suite only exercises the pure `evaluate()` function, so the stateful adapter is not covered there (baseline covers some wrapper behavior, but these specific mutants remained no-coverage in the properties run). *Not unreachable code; just out of scope for the properties suite.*

- **`#94/#102/#110/#119/#123/#133` (NoCoverage, baseline & properties) — `src/rate-limiter.ts:105-110` parts of `isValidState`**  
  Defensive validation for malformed internal state is rarely/never hit by generated reachable states or baseline cases. *Defensive branch with no direct coverage; needs targeted invalid-state tests to become meaningful.*

- **`#150/#171` (Survived/weakly covered) — `src/rate-limiter.ts:141,157` invalid-path/reset math**  
  Only triggered on invalid/stale-state defensive paths; not exercised with assertions on those fields. *Effectively no meaningful coverage of invalid-path decision details.*

## Follow-ups (to strengthen the harness)

1. Add property/spec cases for malformed state objects (non-integer/negative fields) to kill `isValidState` survivors.
2. Add explicit boundary tests: `limit=0` valid, `windowMs=0` invalid, `cost=0` valid, empty `requestId` invalid.
3. Assert invalid-path decision fields (`remaining`, `resetAtMs`, `retryAfterMs`) or mark them as unspecified in `SPEC.md`.
4. Run mutation on the wrapper separately (or include wrapper-focused tests in the properties/baseline suite) to reduce no-coverage noise.
5. Investigate the 132 runtime errors in the properties mutation run (likely mutant-induced exceptions interacting with fast-check/shrinking) and confirm they are not masking real gaps.
