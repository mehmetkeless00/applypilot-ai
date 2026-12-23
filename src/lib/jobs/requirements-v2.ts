import { extractSkills } from "./skills";
import { fold } from "./roles-v2";

function skills(text: string) {
  // Avoid crediting the web framework for a mobile-only mention.
  const clean = text.replace(/react native/gi, "react_native");
  const result = extractSkills(clean.replace(/react_native/gi, " "));
  if (/react_native/i.test(clean)) result.push("React Native");
  return result;
}

export function candidateEvidence(text: string, weakSignal = /\b(learning|familiar with|beginner|currently studying|ogreniyorum|asinalik|temel duzey)\b/) {
  const present = new Set<string>();
  const weak = new Set<string>();
  const negative = new Set<string>();
  for (const line of text.split(/\n|[;•]|[.!?](?=\s|$)/)) {
    const value = fold(line);
    const bucket = /\b(no experience (with|in)|never used|deneyimim yok|kullanmadim)\b/.test(value)
      ? negative : weakSignal.test(value)
        ? weak : present;
    for (const skill of skills(line)) bucket.add(skill);
  }
  return { present, weak, negative };
}

const required = /\b(must|essential|required|requirements?|mandatory|need to|zorunlu\w*|sart\w*|gerekli\w*|aranan nitelikler)\b/;
const preferred = /\b(preferred|preferably|nice to have|optional|bonus|a plus|desirable|not required|not mandatory|tercih\w*|avantaj\w*|opsiyonel|zorunlu degil)\b/;
const core = new Set(["Java","PHP","Python","C#","C++","Go","Rust","Kotlin","Swift","Ruby","React","Angular","Vue","Svelte","React Native","Flutter","iOS","Android",
  "Spring","Django","Flask","FastAPI","Rails","Laravel","Node.js",".NET","Next.js"]);
const common = new Set(["Scrum","Jira","Git","Agile","Kanban","Unit Testing","TDD"]);
const similar = [["Django","Flask","FastAPI"], ["AWS","Azure","GCP"], ["PostgreSQL","MySQL","SQL Server"]];
type Priority = "required" | "optional" | "context";

function clauses(description: string) {
  let section: Priority = "context";
  const parts: { text: string; priority: Priority }[] = [];
  for (const line of description.split(/\n|[;•]|[.!?](?=\s|$)|,\s*(?:but |while |ancak )/i)) {
    const value = fold(line);
    if (!value) continue;
    const kind = preferred.test(value) ? "optional" : required.test(value) ? "required" : undefined;
    if (kind && /^(requirements?|required skills|must have|nice to have|preferred qualifications|bonus|aranan nitelikler|tercih sebebi)\s*:?$/.test(value)) {
      section = kind;
    } else if (/^(benefits|responsibilities|about us|what we offer|gorevler|sorumluluklar)\s*:?$/.test(value)) {
      section = "context";
    } else {
      const items = line.split(/,\s*/);
      if (items.some(item => required.test(fold(item))) && items.some(item => preferred.test(fold(item)))) {
        for (const item of items) {
          const priority = preferred.test(fold(item)) ? "optional" : required.test(fold(item)) ? "required" : section;
          parts.push({ text: item, priority });
        }
      } else {
        parts.push({ text: line, priority: kind ?? section });
      }
    }
  }
  return parts;
}

export function assessRequirements(
  title: string, description: string, cv: ReturnType<typeof candidateEvidence>,
) {
  const titleSkills = new Set(skills(title));
  const priority = { optional: 1, context: 2, required: 3 };
  const needs = new Map<string, Priority>();
  const alternatives: string[][] = [];
  for (const part of [{ text: title, priority: "required" as const }, ...clauses(description)]) {
    // Keep "Vue or React" together without erasing "and SQL".
    for (const clause of part.text.split(/\s+(?:and|ve)\s+/i)) {
      const terms = skills(clause);
      const alternative = terms.length > 1 && /\b(or|veya|ya da)\b/.test(fold(clause));
      if (alternative) alternatives.push(terms);
      const selected = alternative ? [terms.find(term => cv.present.has(term)) ?? terms[0]] : terms;
      for (const term of selected) {
        const previous = needs.get(term);
        if (!previous || priority[part.priority] > priority[previous]) needs.set(term, part.priority);
      }
    }
  }
  const result = {
    required: [] as string[], optional: [] as string[], context: [] as string[],
    demonstrated: [] as string[], related: [] as string[], weak: [] as string[],
    contradicted: [] as string[], unverified: [] as string[], coreGaps: [] as string[],
  };
  let total = 0, earned = 0, known = 0, optionalMatches = 0;
  for (const [term, kind] of needs) {
    result[kind].push(term);
    if (kind === "optional") {
      if (cv.present.has(term)) {
        result.demonstrated.push(term);
        optionalMatches++;
      }
      continue;
    }
    const weight = (titleSkills.has(term) ? 4 : kind === "required" ? 3 : 1)
      * (common.has(term) ? 0.35 : 1);
    total += weight;
    if (cv.present.has(term)) {
      result.demonstrated.push(term);
      earned += weight;
      known += weight;
      continue;
    }
    const related = similar.some(group => group.includes(term) && group.some(s => cv.present.has(s)));
    if (cv.negative.has(term)) {
      result.contradicted.push(term);
      known += weight;
    } else if (related) {
      result.related.push(term);
      earned += weight * 0.6;
    } else if (cv.weak.has(term)) {
      result.weak.push(term);
      earned += weight * 0.2;
    }
    if (kind === "required") {
      result.unverified.push(term);
      if (core.has(term) && !related) result.coreGaps.push(term);
    }
  }
  return { ...result, alternatives, optionalMatches, alignment: total ? earned / total : null, coverage: total ? known / total : 0 };
}
