// Offline only. Preserve V2's evidence model, contributions and hard constraints
// except where the additional evidence below explicitly resolves a gap.
import { scoreWithEvidence, type CandidateV2 } from "./match-v2";
import { assessRole, fold } from "./roles-v2";
import { assessRequirements, candidateEvidence } from "./requirements-v2";
import type { JobListing } from "./types";

const weak = /\b((?<!machine )(?<!deep )learning|basic|familiar with|beginner|currently studying|ogreniyorum|asinalik|temel duzey)\b/;
const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
function monthNumber(name: string, year: string) {
  const index = months.indexOf(name.toLowerCase().slice(0, 3));
  return index < 0 ? NaN : Number(year) * 12 + index;
}

// Only dated, completed jobs with a recognizable role heading and corroborating
// duties. Deliberately abstain on ambiguous dates, employer and education lines.
function previousWork(text: string, title: string, asOf: string) {
  const [year, month] = asOf.split("-").map(Number);
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const dates = lines[i].match(/([a-z]+) (\d{4})\s*[–—-]\s*([a-z]+) (\d{4})/i);
    if (!dates) continue;
    const end = monthNumber(dates[3], dates[4]);
    const duration = end - monthNumber(dates[1], dates[2]);
    const age = year * 12 + month - 1 - end;
    if (!(duration >= 12 && age >= 0 && age <= 36)) continue;
    const heading = (lines[i].slice(0, dates.index).replace(/\*/g, "").trim() || lines[i-1] || "")
      .split(/·|\||\s+at\s+/i)[0];
    if (!/\b(developer|engineer|specialist|analyst|scientist|manager|designer)\b/i.test(heading)) continue;
    const duties = lines.slice(i+1, i+7).join("\n").split(/\n\s*(?:#|\*\*)/)[0];
    const skills = candidateEvidence(duties.replace(/\s+/g, " "), weak).present;
    const role = assessRole(heading, "", title, skills);
    if (role.fit === "direct" && role.overlap.length && /\b(built|ran|managed|developed|created|designed|led|owned|implemented)\b/i.test(duties)) {
      return true;
    }
  }
  return false;
}

function normalizeTitle(title: string) {
  return title
    .replace(/\b(data analist|datenanalyst|analyste de donnees|analyste de données)\b/gi, "Data Analyst")
    .replace(/\b(entwickler|développeur|developpeur)\b/gi, "Developer")
    // Slash-separated peer frameworks can denote choices. Do not interpret a
    // multi-layer stack (React / Node.js) or an explicit conjunction as OR.
    .replace(/\b(?:angular|vue(?:\.js)?|react|svelte)(?:\s*\/\s*(?:angular|vue(?:\.js)?|react|svelte))+\b/gi,
      list => " and " + list.replace(/\s*\/\s*/g, " or ") + " and ");
}

function normalizeDescription(text: string) {
  return text.replace(/\b(oder|ou)\b/gi, "or")
    .replace(/\b(und|et)\b/gi, "and")
    .replace(/\b(souhaite[e]?s?|souhaitées?|serait un plus|wünschenswert|von vorteil|facultatif)\b/gi, "preferred")
    .replace(/\b(exigées?|exigés?|indispensable|obligatoire|solide (?:background|expérience)|erforderlich|zwingend|voraussetzung)\b/gi, "required");
}

export function scoreListingV21(
  cv: CandidateV2, listing: Pick<JobListing, "title" | "description">, asOf: string,
) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(asOf)) throw new Error("Expected YYYY-MM");
  const title = normalizeTitle(listing.title);
  const description = normalizeDescription(listing.description);
  const evidence = candidateEvidence(cv.text, weak);
  const base = scoreWithEvidence(cv, {title, description}, evidence);
  const {role, requirements: req, seniority, coverage: evidenceCoverage} = base;
  const {candidate, job, fit} = role;
  const points = { ...base.points, constraints: 0 };
  const decisions: string[] = [];
  const constraints = [...base.constraints];
  const resolve = (...names: string[]) => {
    for (const name of names) {
      const index = constraints.findIndex(item => item.reason === name);
      if (index >= 0) constraints.splice(index, 1);
    }
  };
  const limit = (reason: string, maximum: number) => constraints.push({ reason, maximum });
  const normalized = fold(title);
  const supported = req.required.filter(term => req.demonstrated.includes(term));
  const reportingTasks = /\b(dashboards?|reporting|reports?|raporlama|raporlari|rapportages?|berichte|rapports?)\b/;
  const reporting = job === "analytics" && (candidate === "science" || candidate === "dataEngineering")
    && role.overlap.length > 0 && evidence.present.has("SQL")
    && reportingTasks.test(fold(cv.text))
    && (!description.trim() || reportingTasks.test(fold(description)));
  const specialist = fit === "adjacent" && supported.some(term =>
    ["NLP","Computer Vision","Machine Learning","Kubernetes","React Native","Spark","dbt"].includes(term));
  const previous = (fit === "different" || fit === "adjacent") && previousWork(cv.text, title, asOf);
  if (previous || reporting || specialist) {
    decisions.push(previous ? "recentDuties" : reporting ? "reportingWork" : "sharedSpecialization");
    resolve("adjacentWithoutSpecialization", "differentProfession");
    points.role = previous ? 45 : 31;
  }

  // A mixed title can list several runtimes. A proven primary stack can
  // compensate for one secondary gap, never for an explicit body requirement.
  if (req.coreGaps.length && (fit === "direct" || fit === "transferable")) {
    const body = assessRequirements("", description, evidence);
    const stack = supported.filter(s => ["C#", ".NET", "Java", "Python", "Node.js", "React", "Flutter", "Swift", "Kotlin", "PHP", "Ruby", "Go", "Angular", "Vue"].includes(s));
    const primary = stack.some(s => normalized.startsWith(fold(s) + " "));
    const mixed = /[,/()]/.test(title) && !/\b(and|ve|und|et)\b/i.test(title);
    if (mixed && !body.coreGaps.length && body.unverified.length < 2 &&
        ((req.coreGaps.length === 1 && stack.length >= 2) ||
         (primary && /\([^)]*\/[^)]*\)/.test(title) && req.coreGaps.length === 2))) {
      resolve("coreTechnologyUnverified", "multipleRequirementsUnverified");
      decisions.push("partialStack");
      limit("secondaryStackGap", 65);
    }
  }

  if (fit === "transferable") {
    const ai = /\b(gen ?ai|artificial intelligence|ai|llm)\b/.test(normalized);
    const hasAI = ["LLM","Machine Learning","NLP","PyTorch","TensorFlow"].some(s => evidence.present.has(s));
    if (job === "software" && candidate === "mobile" && /\bweb\b/.test(normalized)) limit("webPlatformGap", 40);
    if (job === "fullstack" && !supported.length && (seniority.fit === "near" || (ai && !hasAI))) {
      limit("unprovenFullStackAndSpecialty", 45);
    }
    if (job === "software" && seniority.fit === "near" && !supported.length && !hasAI &&
        /\b(gen ?ai|ai infrastructure|llm)\b/.test(fold(description))) limit("levelAndDomainGap", 45);
  }
  if (/\b(pharmaziepraktikant|pharmacy intern|stagiaire en pharmacie)\b/.test(normalized)
      && candidate !== "healthcare") limit("unverifiedClinicalRole", 20);
  if (/\b(marketing manager|marketing director|pazarlama muduru)\b/.test(normalized)
      && ["entry","junior","internship"].includes(cv.experienceLevel)) limit("managementGap", 39);

  // Context is weaker than explicit requirements. Shrink noisy single-term
  // matches toward the neutral skill score, preserving required evidence.
  if (!req.required.length && req.context.length) {
    const weight = req.context.length / (req.context.length + 2);
    points.skills = Math.round(14 + weight * (points.skills - 14));
    decisions.push("contextWeight");
  }
  if (seniority.fit === "near") points.seniority = 7;
  const raw = points.role + points.skills + points.seniority;
  const score = Math.min(raw, ...constraints.map(rule => rule.maximum));
  points.constraints = score - raw;
  const tie = [supported.length, -req.unverified.length, points.role,
    Number(seniority.fit === "match"), req.demonstrated.length, evidenceCoverage];
  return {score, tie, evidenceCoverage, role, seniority, requirements: req, points, constraints, decisions};
}

type Ranked = {id: string, score: number, tie: number[]};
export function compareV21(a: Ranked, b: Ranked) {
  if (a.score !== b.score) return b.score - a.score;
  for (let i = 0; i < a.tie.length; i++) {
    if (a.tie[i] !== b.tie[i]) return b.tie[i] - a.tie[i];
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
