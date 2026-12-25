import { expect, it } from "vitest";
import { compareV21, scoreListingV21 } from "./match-v21";
import type { ExperienceLevel } from "./types";

function score(text: string, title: string, description = "", experienceLevel: ExperienceLevel = "mid") {
  return scoreListingV21({ text, roleKeywords: "", experienceLevel }, { title, description }, "2026-11");
}

it("recognizes reporting experience across data roles without using SQL alone", () => {
  const cv = "Data scientist. Built Tableau dashboards and reporting pipelines with SQL.";
  for (const title of ["Data Analist", "Data Analyst", "Veri analisti"]) {
    expect(score(cv, title).score).toBeGreaterThanOrEqual(50);
    expect(score("Data scientist. SQL and Python.", title).score).toBeLessThan(50);
  }
});

it("credits a matching specialization across adjacent roles", () => {
  expect(score("ML Engineer. Developed NLP models.", "Data Engineer NLP").score).toBeGreaterThanOrEqual(50);
  expect(score("Data Analyst. SQL, Python.", "Data Engineer SQL").score).toBeLessThan(50);
});

it("distinguishes Machine Learning from learning a skill", () => {
  const job = "Statistische Modellierung, Machine Learning";
  expect(score("Machine Learning Engineer. PyTorch.", "Data Scientist", job).requirements.demonstrated).toContain("Machine Learning");
  expect(score("Data Scientist. Learning Machine Learning.", "Data Scientist", job).requirements.weak).toContain("Machine Learning");
});

it("counts sustained recent professional duties but not industry mentions or stale work", () => {
  const match = (role: string, dates: string) => score(
    "Frontend Developer\n**" + role + "** · Example\n" + dates + "\nRan SEO campaigns with Google Analytics.",
    "Digital Marketing Specialist",
  ).score;
  expect(match("Marketing Specialist", "May 2021 – January 2025")).toBeGreaterThanOrEqual(50);
  expect(match("Developer at a marketing agency", "May 2021 – January 2025")).toBeLessThan(50);
  expect(match("Marketing Specialist", "May 2021 – January 2022")).toBeLessThan(50);
  expect(match("Marketing Specialist", "May 2025 – July 2025")).toBeLessThan(50);
});

it("keeps explicit requirements binding despite a partial title stack", () => {
  const cv = "Backend engineer. Built C# and .NET services.";
  const title = "Software Engineer (C#/.NET/Node.js)";
  expect(score(cv, title).score).toBeGreaterThanOrEqual(50);
  expect(score(cv, title, "Node.js required.").score).toBeLessThan(50);
  expect(score(cv, "Java Developer").score).toBeLessThan(50);
});

it("recognizes same-category framework choices without relaxing conjunctions", () => {
  const cv = "Frontend Developer. Shipped React.";
  expect(score(cv, "Frontend Entwickler – Angular / React / Vue.js").score).toBeGreaterThanOrEqual(50);
  expect(score(cv, "Frontend Developer Angular and React").score).toBeLessThan(50);
});

it("does not promote a partial stack to a specialized AI role", () => {
  expect(score("Backend Developer. Built Node.js services.", "AI Full Stack Engineer").score).toBeLessThan(50);
  expect(score("iOS Developer. Swift.", "Web Developer", "React and HTML", "senior").score).toBeLessThan(50);
});

it("respects French mandatory evidence and basic-only skills", () => {
  expect(score("DevOps Engineer. AWS.", "DevOps Engineer", "Solide expérience en Java exigée.").score).toBeLessThan(50);
  expect(score("iOS Developer. Basic Kotlin.", "Développeur mobile Kotlin").score).toBeLessThan(50);
  expect(score("iOS Developer. Swift.", "Développeur mobile", "Kotlin serait un plus.").score).toBeGreaterThanOrEqual(50);
});

it("does not interpret a departmental acronym as a technical profession", () => {
  expect(score("ML Engineer. NLP.", "Pharmaziepraktikant im Bereich NLP").score).toBeLessThan(50);
});

it("exposes evidence coverage independent of correctness", () => {
  const no = score("Frontend developer. No experience with Vue.", "Mid Frontend Developer Vue");
  expect(no).not.toHaveProperty("confidence");
  expect(no.evidenceCoverage).toBe(1);
  expect(no.score).toBeLessThan(50);
  expect(score("", "Unknown").evidenceCoverage).toBe(0);
  expect(Object.values(no.points).reduce((a,b) => a+b, 0)).toBe(no.score);
});

it("sorts equal scores by required evidence then stable listing identity", () => {
  const a = { id: "z", ...score("Frontend Developer. React and CSS.", "Frontend Developer React CSS") };
  const b = { id: "a", ...score("Frontend Developer. React and CSS.", "Frontend Developer React") };
  expect(a.score).toEqual(b.score);
  expect([b,a].sort(compareV21)[0]).toBe(a);
  expect([a,{ ...a, id: "b" }].sort(compareV21)[0].id).toBe("b");
  expect(compareV21(a,a)).toBe(0);
});

it("reads line-wrapped skill names in dated duties", () => {
  const text = "Frontend Developer\nMarketing Specialist\n*May 2020 – August 2025*\nManaged campaigns with Google\nAnalytics.";
  expect(score(text, "Marketing Specialist").decisions).toContain("recentDuties");
});

it("requires support on both sides when transferring to a listing with detailed duties", () => {
  const cv = "Data scientist. Built Tableau reporting dashboards with SQL.";
  expect(score(cv, "Data Analyst", "Process incoming mail and handle staff scheduling.").score).toBeLessThan(50);
  expect(score(cv, "Data Analyst", "Create dashboard reports.").score).toBeGreaterThanOrEqual(50);
});

it("does not lose an independent requirement after a slash-separated choice", () => {
  const cv = "Frontend Developer. Shipped React.";
  expect(score(cv, "Frontend Developer React/Vue, Java").requirements.coreGaps).toContain("Java");
});
