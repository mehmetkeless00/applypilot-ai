// Pure offline scorer. No labels, sample/bucket tags, referrer, company,
// provider, pair IDs, CV IDs or other persona metadata enter the scorer.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scoreListingV2 } from "@/lib/jobs/match-v2";
import { scoreListing } from "@/lib/jobs/match";
import { extractSkills } from "@/lib/jobs/skills";
import type { ExperienceLevel } from "@/lib/jobs/types";
import { stringifyCsv } from "./lib/csv";
import { loadEvalPairs } from "./lib/dataset";

const levels: Record<string, ExperienceLevel> = {
  intern: "internship", junior: "junior", mid: "mid", senior: "senior", lead: "senior",
};
const directory = join(import.meta.dirname, "..", "results", "predictions");
const pairs = loadEvalPairs();
const columns = ["set", "pair_id", "score", "status", "detail"];

// Verify the frozen baseline without overwriting a single stored prediction.
const original = pairs.map(({ set, pair_id, cv, job }) => {
  const query = cv.meta.search_query;
  const result = scoreListing({ cvSkills: extractSkills(cv.text), roleKeywords: query }, {
    query, country: cv.meta.search_country, workMode: "onsite",
    experienceLevel: levels[cv.meta.seniority] ?? "any", employmentType: "any", maxDaysOld: 0,
  }, job);
  return { set, pair_id, score: String(result.score), status: "ok", detail: "" };
});
if (stringifyCsv(columns, original) !== readFileSync(join(directory, "heuristic.csv"), "utf8")) {
  throw new Error("V1 replay differs from frozen scores. Check input versions before comparing.");
}

const rows = pairs.map(({ set, pair_id, cv, job }) => {
  // The same two simulated user controls as V1. CV front matter is stripped.
  const result = scoreListingV2({
    text: cv.text, roleKeywords: cv.meta.search_query,
    experienceLevel: levels[cv.meta.seniority] ?? "any",
  }, { title: job.title, description: job.description });
  return {
    set, pair_id, score: String(result.score), status: "ok", detail: "",
    confidence: result.confidence, coverage: result.coverage.toFixed(4),
    role_fit: result.role.fit, seniority_fit: result.seniority.fit,
    constraints: result.constraints.map(rule => rule.reason).join("|"),
  };
});
const output = stringifyCsv([...columns, "confidence", "coverage", "role_fit", "seniority_fit", "constraints"], rows);
const file = join(directory, "matching-v2.csv");
if (process.argv.includes("--check")) {
  if (readFileSync(file, "utf8") !== output) throw new Error("V2 predictions changed");
} else {
  writeFileSync(file, output);
}
console.log(`V1 verified and V2 scored for ${rows.length} frozen pairs`);
