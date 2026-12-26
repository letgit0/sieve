# Mutation Scoreboard

Generated from committed Stryker JSON reports. `mutationScore = (killed + timeout) / (killed + survived + timeout + noCoverage) * 100`.
Commit: `f8c2d4e`.

| Suite | Total | Killed | Survived | Timeout | No coverage | Runtime err | Compile err | Ignored | Score % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| agent-baseline | 273 | 141 | 86 | 0 | 46 | 0 | 0 | 0 | 51.65 |
| properties | 273 | 203 | 42 | 0 | 28 | 0 | 0 | 0 | 74.36 |

## Head-to-head (same mutant IDs)

| Killed by both | Killed by properties only | Killed by baseline only | Survived by both | No coverage in both | Union killed | Union score % |
|---:|---:|---:|---:|---:|---:|---:|
| 133 | 70 | 8 | 32 | 19 | 211 | 77.29 |

Spec-encoded property invariants kill 70 mutants that the agent baseline misses, vs 8 killed only by the baseline (net +62, 22.71 score points). 32 mutants survive both suites; see results/notes.md.

## Source reports (committed receipts)

- agent-baseline: `reports/mutation/baseline.json` `sha256:cad76f38fb290ca575a67c56c8e8f9311b903a8bdc34e829c12d607367b45887`
- properties: `reports/mutation/properties.json` `sha256:127139d3ff87533dde708ed601d90ac323ebcb3676368848ca9695ee8e80ef3e`
