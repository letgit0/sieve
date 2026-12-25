import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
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
  status: MutantStatus;
  mutatorName?: string;
  location?: { start: { line: number }; end: { line: number } };
  replacement?: string;
}

interface StrykerReport {
  files?: Record<string, { mutants?: StrykerMutantResult[] }>;
  mutants?: StrykerMutantResult[];
  projectRoot?: string;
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
}

function collectMutants(report: StrykerReport): StrykerMutantResult[] {
  if (Array.isArray(report.mutants)) return report.mutants;
  const mutants: StrykerMutantResult[] = [];
  for (const file of Object.values(report.files ?? {})) {
    if (Array.isArray(file.mutants)) mutants.push(...file.mutants);
  }
  return mutants;
}

function summarize(suite: string, reportPath: string, report: StrykerReport): SuiteSummary {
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

  for (const m of mutants) {
    switch (m.status) {
      case "Killed":
        counts.killed++;
        break;
      case "Survived":
        counts.survived++;
        break;
      case "Timeout":
        counts.timeout++;
        break;
      case "NoCoverage":
        counts.noCoverage++;
        break;
      case "RuntimeError":
        counts.runtimeError++;
        break;
      case "CompileError":
        counts.compileError++;
        break;
      case "Ignored":
        counts.ignored++;
        break;
      default:
        break;
    }
  }

  const detected = counts.killed + counts.timeout;
  const valid = counts.killed + counts.survived + counts.timeout + counts.noCoverage;
  const score = valid === 0 ? null : Number(((detected / valid) * 100).toFixed(2));

  return {
    suite,
    total: mutants.length,
    ...counts,
    mutationScore: score,
    scoreDenominator: valid,
    sourceReport: reportPath.replaceAll("\\", "/")
  };
}

function toMarkdown(summaries: SuiteSummary[], notes: string[]): string {
  const lines: string[] = [];
  lines.push("# Mutation Scoreboard");
  lines.push("");
  lines.push(
    "Generated from Stryker JSON reports. `mutationScore = (killed + timeout) / (killed + survived + timeout + noCoverage) * 100`."
  );
  lines.push("");
  lines.push(
    "| Suite | Total | Killed | Survived | Timeout | No coverage | Runtime err | Compile err | Ignored | Score % |"
  );
  lines.push("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
  for (const s of summaries) {
    lines.push(
      `| ${s.suite} | ${s.total} | ${s.killed} | ${s.survived} | ${s.timeout} | ${s.noCoverage} | ${s.runtimeError} | ${s.compileError} | ${s.ignored} | ${s.mutationScore ?? "n/a"} |`
    );
  }
  lines.push("");
  lines.push("## Source reports");
  lines.push("");
  for (const s of summaries) {
    lines.push(`- ${s.suite}: \`${s.sourceReport}\``);
  }
  if (notes.length > 0) {
    lines.push("");
    lines.push("## Notes");
    lines.push("");
    for (const note of notes) lines.push(`- ${note}`);
  }
  lines.push("");
  return lines.join("\n");
}

async function main() {
  const root = process.cwd();
  const inputs: Array<{ suite: string; file: string }> = [
    { suite: "agent-baseline", file: "reports/mutation/baseline.json" },
    { suite: "properties", file: "reports/mutation/properties.json" }
  ];

  const summaries: SuiteSummary[] = [];
  const notes: string[] = [];

  for (const input of inputs) {
    const full = path.join(root, input.file);
    if (!existsSync(full)) {
      notes.push(`Missing report for suite "${input.suite}" at ${input.file}. Run its mutation script first.`);
      continue;
    }
    const raw = await readFile(full, "utf8");
    const parsed = JSON.parse(raw) as StrykerReport;
    summaries.push(summarize(input.suite, input.file, parsed));
  }

  const outDir = path.join(root, "results");
  await mkdir(outDir, { recursive: true });

  const payload = {
    generatedAt: new Date().toISOString(),
    formula:
      "(killed + timeout) / (killed + survived + timeout + noCoverage) * 100",
    summaries,
    notes
  };

  await writeFile(path.join(outDir, "summary.json"), JSON.stringify(payload, null, 2) + "\n", "utf8");
  await writeFile(path.join(outDir, "summary.md"), toMarkdown(summaries, notes), "utf8");

  console.log(`Wrote results/summary.json and results/summary.md (${summaries.length} suite(s))`);
  if (notes.length > 0) {
    for (const note of notes) console.warn(`NOTE: ${note}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
