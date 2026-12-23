// Experimental professional fit only. Production search continues to call
// scoreListing in match.ts, including its separate logistics checks.
import { assessRole, fold } from "./roles-v2";
import { candidateEvidence, assessRequirements } from "./requirements-v2";
import type { ExperienceLevel, JobListing } from "./types";

export interface CandidateV2 {
  text: string;
  roleKeywords: string;
  experienceLevel: ExperienceLevel;
}

function seniority(level: ExperienceLevel, title: string, description: string) {
  const explicit = fold(title);
  const requirements = description.split(/[;.!?\n]/).map(fold)
    .filter(line => !/preferred|nice to have|bonus|optional|not required|tercih|avantaj/.test(line));
  const years = requirements.join(" ").match(/\b(?:at least |minimum |en az )?(\d{1,2})\+?\s*(?:years?(?: of)? (?:relevant |professional )?experience|yil\w* (?:deneyim|tecrube)\w*)\b/);
  const minimum = years ? Number(years[1]) : null;
  const target = /\b(intern(ship)?|trainee|stajyer|staj)\b/.test(explicit) ? 0
    : /\b(junior|jr|entry level|graduate|yeni mezun)\b/.test(explicit) ? 1
    : /\b(lead|staff|principal|head of|director|lideri)\b/.test(explicit) ? 4
    : /\b(senior|sr|kidemli)\b/.test(explicit) ? 3
    : /\b(mid|intermediate|medior|orta seviye)\b/.test(explicit) ? 2
    : minimum !== null && minimum >= 5 ? 3
    : minimum !== null && minimum >= 3 ? 2 : null;
  const candidate = { any: null, internship: 0, entry: 1, junior: 1, mid: 2, senior: 3 }[level];
  const distance = target === null || candidate === null ? null : Math.abs(target - candidate);
  const fit = distance === null ? "unknown" : distance >= 2 ? "gap" : distance === 1 ? "near" : "match";
  return { target, candidate, minimum, fit } as const;
}

export function scoreListingV2(cv: CandidateV2, listing: Pick<JobListing, "title" | "description">) {
  return scoreWithEvidence(cv, listing, candidateEvidence(cv.text));
}

export function scoreWithEvidence(
  cv: CandidateV2, { title, description }: Pick<JobListing, "title" | "description">,
  evidence: ReturnType<typeof candidateEvidence>,
) {
  const role = assessRole(cv.text, cv.roleKeywords, title, evidence.present);
  const requirements = assessRequirements(title, description, evidence);
  const level = seniority(cv.experienceLevel, title, description);
  const roleKnown = role.fit !== "unknown";
  const coverage = (Number(roleKnown) + Number(level.fit !== "unknown") + requirements.coverage) / 3;
  const confidence = !roleKnown || coverage < 0.4 ? "low" : coverage < 0.8 ? "medium" : "high";

  // 45 role, 35 skill evidence, 20 seniority. No requirements means
  // uncertainty. A single incidental skill should not decide the entire fit.
  const points = {
    role: { direct: 45, transferable: 31, adjacent: 12, different: 0, unknown: 15 }[role.fit],
    skills: Math.min(35, Math.round(35 * (requirements.alignment ?? 0.4)) + Math.min(3, requirements.optionalMatches)),
    seniority: { match: 20, near: 12, unknown: 9, gap: 0 }[level.fit],
    constraints: 0,
  };
  const constraints: { reason: string; maximum: number }[] = [];
  const cap = (reason: string, maximum: number) => constraints.push({ reason, maximum });
  if (!cv.text.trim()) cap("noProfile", 20);
  if (role.fit === "different") cap("differentProfession", 25);
  if (role.fit === "unknown" && role.overlap.length < 2) cap("insufficientRoleEvidence", 44);
  if (role.fit === "adjacent" && role.overlap.length < 2) cap("adjacentWithoutSpecialization", 42);
  if (level.fit === "gap") cap("seniorityGap", 39);
  if (requirements.coreGaps.length) cap("coreTechnologyUnverified", 44);
  if (requirements.unverified.length >= 2 && (requirements.alignment ?? 0) < 0.5) {
    cap("multipleRequirementsUnverified", 43);
  }
  if (requirements.contradicted.some(term => requirements.required.includes(term))) {
    cap("explicitContradiction", 30);
  }
  const raw = points.role + points.skills + points.seniority;
  const score = Math.min(raw, ...constraints.map(rule => rule.maximum));
  points.constraints = score - raw;
  return { score, role, requirements, seniority: level, points, constraints, confidence, coverage };
}
