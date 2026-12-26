import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";

type MutantStatus =
  | "Killed"
  | "Survived"
  | "Timeout"
  | "NoCoverage"
  | "RuntimeError"
  | "CompileError"
  | "Ignored"
  | "Pending";

interface StrykerMutantResult {
  id?: string;
  status: MutantStatus;
  mutatorName?: string;
  location?: { start: { line: number }; end: { line: number } };
  replacement?: string;
}

interface StrykerReport {
  files?: Record<string, { mutants?: StrykerMutantResult[] }>;
  mutants?: StrykerMutantResult[];
}

interface SuiteSummary {
  suite: string;
  total: number;
  killed: number;
  survived: number;
  timeout: number;
  noCoverage: number;
  runtimeError: number;
  compileError: number;
  ignored: number;
  mutationScore: number | null;
  scoreDenominator: number;
  sourceReport: string;
  sourceSha256: string;
}

interface Comparison {
  mutantIdsMatch: boolean;
  bothKilled: number;
  propertiesOnlyKilled: number;
  baselineOnlyKilled: number;
  bothSurvived: number;
  bothNoCoverage: number;
  unionKilled: number;
  unionScore: number | null;
  propertiesAdvantageKilled: number;
  propertiesAdvantagePoints: number | null;
  propertiesOnlyKilledIds: string[];
  baselineOnlyKilledIds: string[];
  verdict: string;
}

interface Scoreboard {
  formula: string;
  commit: string | null;
  summaries: SuiteSummary[];
  comparison: Comparison | null;
  notes: string[];
}

function collectMutants(report: StrykerReport): StrykerMutantResult[] {
  if (Array.isArray(report.mutants)) return report.mutants;
  const mutants: StrykerMutantResult[] = [];
  for (const file of Object.values(report.files ?? {})) {
    if (Array.isArray(file.mutants)) mutants.push(...file.mutants);
  }
  return mutants;
}

function summarize(
  suite: string,
  reportPath: string,
  raw: string,
  report: StrykerReport
): { summary: SuiteSummary; mutants: Map<string, StrykerMutantResult> } {
  const mutants = collectMutants(report);
  const counts = {
    killed: 0,
    survived: 0,
    timeout: 0,
    noCoverage: 0,
    runtimeError: 0,
    compileError: 0,
    ignored: 0
  };

  const byId = new Map<string, StrykerMutantResult>();

  for (const m of mutants) {
    if (m.id !== undefined) byId.set(String(m.id), m);
    switch (m.status) {
      case "Killed": counts.killed++; break;
      case "Survived": counts.survived++; break;
      case "Timeout": counts.timeout++; break;
      case "NoCoverage": counts.noCoverage++; break;
      case "RuntimeError": counts.runtimeError++; break;
      case "CompileError": counts.compileError++; break;
      case "Ignored": counts.ignored++; break;
      default: break;
    }
  }

  const detected = counts.killed + counts.timeout;
  const valid = counts.killed + counts.survived + counts.timeout + counts.noCoverage;
  const score = valid === 0 ? null : Number(((detected / valid) * 100).toFixed(2));

  return {
    summary: {
      suite,
      total: mutants.length,
      ...counts,
      mutationScore: score,
      scoreDenominator: valid,
      sourceReport: reportPath.replaceAll("\\", "/"),
      sourceSha256: createHash("sha256").update(raw).digest("hex")
    },
    mutants: byId
  };
}

function compare(
  base: SuiteSummary,
  props: SuiteSummary,
  baseMutants: Map<string, StrykerMutantResult>,
  propsMutants: Map<string, StrykerMutantResult>
): Comparison {
  const idsMatch =
    baseMutants.size === propsMutants.size &&
    [...baseMutants.keys()].every((id) => propsMutants.has(id));

  let bothKilled = 0;
  let propertiesOnlyKilled = 0;
  let baselineOnlyKilled = 0;
  let bothSurvived = 0;
  let bothNoCoverage = 0;
  const propertiesOnlyKilledIds: string[] = [];
  const baselineOnlyKilledIds: string[] = [];

  for (const [id, bm] of baseMutants) {
    const pm = propsMutants.get(id);
    if (!pm) continue;
    const bKilled = bm.status === "Killed" || bm.status === "Timeout";
    const pKilled = pm.status === "Killed" || pm.status === "Timeout";
    if (bKilled && pKilled) bothKilled++;
    else if (pKilled) { propertiesOnlyKilled++; propertiesOnlyKilledIds.push(id); }
    else if (bKilled) { baselineOnlyKilled++; baselineOnlyKilledIds.push(id); }

    if (bm.status === "Survived" && pm.status === "Survived") bothSurvived++;
    if (bm.status === "NoCoverage" && pm.status === "NoCoverage") bothNoCoverage++;
  }

  const unionKilled = bothKilled + propertiesOnlyKilled + baselineOnlyKilled;
  const unionScore = base.total === 0 ? null : Number(((unionKilled / base.total) * 100).toFixed(2));
  const advantageKilled = propertiesOnlyKilled - baselineOnlyKilled;
  const advantagePoints =
    props.mutationScore !== null && base.mutationScore !== null
      ? Number((props.mutationScore - base.mutationScore).toFixed(2))
      : null;

  const verdict = idsMatch
    ? `Spec-encoded property invariants kill ${propertiesOnlyKilled} mutants that the agent baseline misses, vs ${baselineOnlyKilled} killed only by the baseline (net +${advantageKilled}, ${advantagePoints} score points). ${bothSurvived} mutants survive both suites; see results/notes.md.`
    : "Mutant ID mismatch between runs; direct per-mutant comparison unavailable.";

  return {
    mutantIdsMatch: idsMatch,
    bothKilled,
    propertiesOnlyKilled,
    baselineOnlyKilled,
    bothSurvived,
    bothNoCoverage,
    unionKilled,
    unionScore,
    propertiesAdvantageKilled: advantageKilled,
    propertiesAdvantagePoints: advantagePoints,
    propertiesOnlyKilledIds: propertiesOnlyKilledIds.sort((a, b) => Number(a) - Number(b)),
    baselineOnlyKilledIds: baselineOnlyKilledIds.sort((a, b) => Number(a) - Number(b)),
    verdict
  };
}

function toMarkdown(board: Scoreboard): string {
  const lines: string[] = [];
  lines.push("# Mutation Scoreboard");
  lines.push("");
  lines.push(
    "Generated from committed Stryker JSON reports. `mutationScore = (killed + timeout) / (killed + survived + timeout + noCoverage) * 100`."
  );
  if (board.commit) lines.push(`Commit: \`${board.commit}\`.`);
  lines.push("");
  lines.push(
    "| Suite | Total | Killed | Survived | Timeout | No coverage | Runtime err | Compile err | Ignored | Score % |"
  );
  lines.push("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
  for (const s of board.summaries) {
    lines.push(
      `| ${s.suite} | ${s.total} | ${s.killed} | ${s.survived} | ${s.timeout} | ${s.noCoverage} | ${s.runtimeError} | ${s.compileError} | ${s.ignored} | ${s.mutationScore ?? "n/a"} |`
    );
  }
  lines.push("");

  const c = board.comparison;
  if (c) {
    lines.push("## Head-to-head (same mutant IDs)");
    lines.push("");
    lines.push("| Killed by both | Killed by properties only | Killed by baseline only | Survived by both | No coverage in both | Union killed | Union score % |");
    lines.push("|---:|---:|---:|---:|---:|---:|---:|");
    lines.push(`| ${c.bothKilled} | ${c.propertiesOnlyKilled} | ${c.baselineOnlyKilled} | ${c.bothSurvived} | ${c.bothNoCoverage} | ${c.unionKilled} | ${c.unionScore ?? "n/a"} |`);
    lines.push("");
    lines.push(c.verdict);
    lines.push("");
  }

  lines.push("## Source reports (committed receipts)");
  lines.push("");
  for (const s of board.summaries) {
    lines.push(`- ${s.suite}: \`${s.sourceReport}\` \`sha256:${s.sourceSha256}\``);
  }
  if (board.notes.length > 0) {
    lines.push("");
    lines.push("## Notes");
    lines.push("");
    for (const note of board.notes) lines.push(`- ${note}`);
  }
  lines.push("");
  return lines.join("\n");
}

async function main() {
  const check = process.argv.includes("--check");
  const root = process.cwd();
  const inputs = [
    { suite: "agent-baseline", file: "reports/mutation/baseline.json" },
    { suite: "properties", file: "reports/mutation/properties.json" }
  ];

  const summaries: SuiteSummary[] = [];
  const mutantsBySuite = new Map<string, Map<string, StrykerMutantResult>>();
  const notes: string[] = [];

  for (const input of inputs) {
    const full = path.join(root, input.file);
    if (!existsSync(full)) {
      notes.push(`Missing report for suite "${input.suite}" at ${input.file}. Run its mutation script first.`);
      continue;
    }
    const raw = await readFile(full, "utf8");
    const parsed = JSON.parse(raw) as StrykerReport;
    const { summary, mutants } = summarize(input.suite, input.file, raw, parsed);
    summaries.push(summary);
    mutantsBySuite.set(input.suite, mutants);
  }

  // Use the commit that introduced the raw reports so --check stays stable across later commits.
  let commit: string | null = null;
  try {
    commit = execFileSync(
      "git",
      ["log", "-1", "--format=%h", "--", "reports/mutation/baseline.json", "reports/mutation/properties.json"],
      { encoding: "utf8" }
    ).trim() || null;
  } catch {
    commit = null;
  }

  const base = summaries.find((s) => s.suite === "agent-baseline");
  const props = summaries.find((s) => s.suite === "properties");
  const comparison =
    base && props
      ? compare(
          base,
          props,
          mutantsBySuite.get("agent-baseline") ?? new Map(),
          mutantsBySuite.get("properties") ?? new Map()
        )
      : null;

  const board: Scoreboard = {
    formula: "(killed + timeout) / (killed + survived + timeout + noCoverage) * 100",
    commit,
    summaries,
    comparison,
    notes
  };

  const json = JSON.stringify(board, null, 2) + "\n";
  const md = toMarkdown(board);

  if (check) {
    let ok = true;
    for (const [file, content] of [
      ["results/summary.json", json],
      ["results/summary.md", md]
    ] as const) {
      const full = path.join(root, file);
      if (!existsSync(full) || (await readFile(full, "utf8")) !== content) {
        console.error(`MISMATCH: ${file} does not match committed raw reports.`);
        ok = false;
      }
    }
    if (!ok) process.exit(1);
    console.log("Verified: results/summary.json and results/summary.md match committed raw reports.");
    return;
  }

  const outDir = path.join(root, "results");
  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, "summary.json"), json, "utf8");
  await writeFile(path.join(outDir, "summary.md"), md, "utf8");
  console.log("Wrote results/summary.json and results/summary.md");
  if (notes.length > 0) {
    for (const note of notes) console.warn(`NOTE: ${note}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
