// No labels or bucket information. Grouping and listing identity are used
// only after scoring to replay the proposed ordering, including sample subsets.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compareV21, scoreListingV21 } from "@/lib/jobs/match-v21";
import type { ExperienceLevel } from "@/lib/jobs/types";
import { stringifyCsv } from "./lib/csv";
import { loadEvalPairs } from "./lib/dataset";

const levels: Record<string, ExperienceLevel> = {
  intern: "internship", junior: "junior", mid: "mid", senior: "senior", lead: "senior",
};
const scored = loadEvalPairs().map(({set, pair_id, cv, job}) => ({
  set, pair_id, cvId: cv.meta.id, id: job.id,
  ...scoreListingV21({
    text: cv.text, roleKeywords: cv.meta.search_query,
    experienceLevel: levels[cv.meta.seniority] ?? "any",
  }, job, "2026-11"),
}));
const ranks = new Map<typeof scored[number], number>();
for (const group of Map.groupBy(scored, row => row.cvId).values()) {
  group.sort(compareV21).forEach((item, index) => ranks.set(item, index + 1));
}
const rows = scored.map(row => ({
  set: row.set, pair_id: row.pair_id, status: "ok", score: String(row.score),
  rank: String(ranks.get(row)), evidence_coverage: row.evidenceCoverage.toFixed(4),
  decisions: row.decisions.join("|"), constraints: row.constraints.map(c => c.reason).join("|"),
}));
const file = join(import.meta.dirname, "../results/predictions/matching-v21.csv");
const output = stringifyCsv(Object.keys(rows[0]), rows);
if (process.argv.includes("--check")) {
  if (readFileSync(file, "utf8") !== output) throw new Error("V2.1 predictions changed");
} else {
  writeFileSync(file, output, {flag: "wx"});
}
console.log(`Scored ${rows.length} pairs offline`);
