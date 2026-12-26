# Sieve

Verification harness comparing agent-generated unit tests against fast-check property invariants using Stryker mutation testing on a pure rate-limiter core.

## What this is

This repo treats AI-generated tests as a claim to verify, not a result to trust. For a small, stateful, rule-heavy rate-limiter domain (fixed window + burst + penalty, no DB, deterministic time), it compares two test suites against the same implementation:

- **Agent baseline** (`tests/agent-baseline/`) — a plausible test suite an agent might write from `SPEC.md`.
- **Property invariants** (`tests/properties/`) — fast-check properties encoding the spec's invariants.

Both suites are measured with [Stryker](https://stryker-mutator.io/) mutation testing. Surviving mutants are manually triaged in `results/notes.md` to separate real blind spots from equivalent/noise.

## Results (receipts)

Source of truth: [`results/summary.md`](results/summary.md) / [`results/summary.json`](results/summary.json) (generated 2026-12-25T04:58:50.638Z, commit `da67bad`).

`mutationScore = (killed + timeout) / (killed + survived + timeout + noCoverage) * 100`

| Suite | Total | Killed | Survived | Timeout | No coverage | Runtime err | Compile err | Ignored | Score % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| agent-baseline | 273 | 141 | 86 | 0 | 46 | 0 | 0 | 0 | 51.65 |
| properties | 273 | 71 | 42 | 0 | 28 | 132 | 0 | 0 | 50.35 |

> Note: the properties run had 132 runtime errors (excluded from the score denominator by Stryker's formula), so the two scores are not directly apples-to-apples. See `results/notes.md`.

## Key findings (from survivor inspection)

Concrete blind spots / gaps recorded in [`results/notes.md`](results/notes.md):

1. **Zero-cost / empty-id boundary missed by the agent baseline.** Mutants that accepted `cost == 0` as invalid (`#58`) and accepted an empty `requestId` (`#76`) survived the baseline suite but were killed by property invariants (INV15 / INV13). The baseline never exercised these boundary inputs.
2. **Malformed internal state is not fuzzed.** Mutants weakening `isValidState` (e.g., `&&` instead of `||` for integer/non-negative checks, `#89/#97/#105/#113`) survived the property suite because it generates reachable valid states only. The spec requires safe handling of invalid state, but no test asserts it.
3. **Invalid-path decision fields are underspecified/untested.** Mutants corrupting `remaining` on the invalid-input early return (`#154/#156`) survived: properties assert `denied_invalid` + state unchanged, but not the full decision shape on invalid paths. This is both a test gap and a small spec ambiguity to tighten.

Also observed: some survivors are equivalent/noise (e.g., `initialState().seenRequestIds` sentinel `#2`), and the stateful `RateLimiter` wrapper had no-coverage mutants in the properties-only run because that suite targets the pure `evaluate()` core.

## Repro

```sh
npm ci
npm run test                 # type-safe unit + property tests (fast)
npx tsc -p tsconfig.json --noEmit
```

Full mutation runs (slower; same commands CI uses on manual/scheduled runs):

```sh
npm run mutate:baseline      # Stryker vs agent-baseline suite -> reports/mutation/baseline.json
npm run mutate:properties    # Stryker vs property suite      -> reports/mutation/properties.json
npm run report               # builds results/summary.json + results/summary.md
```

## Repo layout

- `SPEC.md` — rate-limiter spec (15 invariants, explicit non-goals)
- `src/rate-limiter.ts` — pure `evaluate(state, config, request)` core + thin `RateLimiter` adapter
- `tests/agent-baseline/` — agent-style baseline tests
- `tests/properties/` — fast-check property/invariant tests
- `scripts/make-scoreboard.ts` — generates `results/summary.*` from Stryker JSON
- `results/` — committed scoreboard + manual survivor notes
- `.github/workflows/eval.yml` — PR: typecheck + tests; manual/scheduled: full Stryker mutation

## Scope / non-goals

- Fixed-window + burst + penalty only (no token/sliding window). No persistence, no network, no real clock.
- Mutation score is evidence, not a verdict: surviving mutants are triaged manually (`results/notes.md`).
- Small domain on purpose; the harness pattern is the point.
