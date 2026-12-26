# Sieve

Verification harness comparing agent-generated unit tests against fast-check property invariants using Stryker mutation testing on a pure rate-limiter core.

## What this is

This repo treats AI-generated tests as a claim to verify, not a result to trust. For a small, stateful, rule-heavy rate-limiter domain (fixed window + burst + penalty, no DB, deterministic time), it compares two test suites against the same implementation:

- **Agent baseline** (`tests/agent-baseline/`) — a plausible test suite an agent might write from `SPEC.md`.
- **Property invariants** (`tests/properties/`) — fast-check properties encoding the spec's invariants.

Both suites are measured with [Stryker](https://stryker-mutator.io/) mutation testing over the same 273 mutants in `src/rate-limiter.ts`. The raw JSON reports are committed so every number below is independently verifiable, and surviving mutants are manually triaged in `results/notes.md`.

## Results (receipts)

Source of truth: [`results/summary.md`](results/summary.md) / [`results/summary.json`](results/summary.json), generated from the committed raw Stryker reports at commit `f8c2d4e`.

`mutationScore = (killed + timeout) / (killed + survived + timeout + noCoverage) * 100`

| Suite | Total | Killed | Survived | Timeout | No coverage | Runtime err | Compile err | Ignored | Score % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| agent-baseline | 273 | 141 | 86 | 0 | 46 | 0 | 0 | 0 | 51.65 |
| properties | 273 | 203 | 42 | 0 | 28 | 0 | 0 | 0 | 74.36 |

Head-to-head (identical mutant IDs across both runs):

| Killed by both | Killed by properties only | Killed by baseline only | Survived by both | No coverage in both | Union killed | Union score % |
|---:|---:|---:|---:|---:|---:|---:|
| 133 | 70 | 8 | 32 | 19 | 211 | 77.29 |

**Verdict:** the spec-encoded property suite kills 70 mutants the agent baseline misses and loses only 8 (almost all in the `RateLimiter` wrapper, which the pure properties suite does not cover): net +62 mutants, +22.71 score points. The agent baseline cannot be trusted as a proxy for spec coverage.

## Key findings (from survivor inspection)

Concrete blind spots / ambiguities recorded in [`results/notes.md`](results/notes.md):

1. **Input-type validation gaps (`#47`, `#76`).** Both suites miss mutants that drop the `typeof` checks for `key` and `requestId` — they test empty strings but never non-string values like `key: 123`.
2. **Allowed-decision reason and zero-cost idempotency (`#240`, `#213`).** Neither suite asserts `reason === "allowed"` on the capacity-allow path (`#240` changes it to `""`), and no test replays a zero-cost request with the same `requestId` (`#213`).
3. **Defensive state and invalid-path decision fields (`#89/#97/#105/#113`, `#148/#154/#156`).** Malformed internal state is never fuzzed, and `remaining`/`resetAtMs` on `denied_invalid` paths are underspecified in `SPEC.md` and untested — a real gap plus a spec ambiguity.

The remaining survivors are mostly equivalent mutants (e.g. `#241/#243` penalty boundary when `penaltyMs == 0`, `#8` redundant `typeof` guard) or no-coverage branches (e.g. the `RateLimiter` wrapper in the properties-only run).

## Repro

```sh
npm ci
npm run test                 # unit + property tests (fast)
npx tsc -p tsconfig.json --noEmit
npm run report -- --check    # verify committed scoreboard against committed raw reports
```

Full mutation runs (slower; same commands CI uses on manual/scheduled runs):

```sh
npm run mutate:baseline      # Stryker vs agent-baseline suite -> reports/mutation/baseline.json
npm run mutate:properties    # Stryker vs property suite      -> reports/mutation/properties.json
npm run report               # rebuilds results/summary.json + results/summary.md from raw reports
```

## Repo layout

- `SPEC.md` — rate-limiter spec (15 invariants, explicit non-goals)
- `src/rate-limiter.ts` — pure `evaluate(state, config, request)` core + thin `RateLimiter` adapter
- `tests/agent-baseline/` — agent-style baseline tests
- `tests/properties/` — fast-check property/invariant tests (`await fc.assert(...)` so failures are real test failures, not unhandled rejections)
- `reports/mutation/*.json` — committed raw Stryker reports (verifiable receipts)
- `scripts/make-scoreboard.ts` — deterministic scoreboard generator + `--check` verifier
- `results/` — scoreboard (`summary.json`, `summary.md`) + manual survivor notes (`notes.md`)
- `.github/workflows/eval.yml` — PR: typecheck + tests + receipt verification; manual/scheduled: full Stryker mutation

## Scope / non-goals

- Fixed-window + burst + penalty only (no token/sliding window). No persistence, no network, no real clock.
- Mutation score is evidence, not a verdict: surviving mutants are triaged manually (`results/notes.md`).
- Small domain on purpose; the harness pattern is the point.
