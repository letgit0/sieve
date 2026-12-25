# Mutation Scoreboard

Generated from Stryker JSON reports. `mutationScore = (killed + timeout) / (killed + survived + timeout + noCoverage) * 100`.

| Suite | Total | Killed | Survived | Timeout | No coverage | Runtime err | Compile err | Ignored | Score % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| agent-baseline | 273 | 141 | 86 | 0 | 46 | 0 | 0 | 0 | 51.65 |
| properties | 273 | 71 | 42 | 0 | 28 | 132 | 0 | 0 | 50.35 |

## Source reports

- agent-baseline: `reports/mutation/baseline.json`
- properties: `reports/mutation/properties.json`
