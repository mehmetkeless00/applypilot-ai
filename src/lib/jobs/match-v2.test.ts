import { describe, expect, it } from "vitest";
import { scoreListingV2 } from "./match-v2";

const profile = {
  text: "Frontend developer. Built and deployed React and TypeScript applications.",
  roleKeywords: "frontend developer",
  experienceLevel: "junior" as const,
};
function match(title: string, description = "", cv = profile) {
  return scoreListingV2(cv, { title, description });
}

describe("experimental matching", () => {
  it("recognizes bilingual roles independently of spelling and case", () => {
    const tr = match("ÖN YÜZ GELİŞTİRİCİ", "React zorunludur. Angular tercih sebebidir.");
    expect(tr.role.fit).toBe("direct");
    expect(tr.score).toBeGreaterThanOrEqual(50);
    expect(tr.requirements.optional).toContain("Angular");
    expect(tr.requirements.required).toContain("React");
    expect(tr.requirements.unverified).toEqual([]);
  });
  it("does not conflate sales and software development", () => {
    const result = match("Business Developer", "CRM and Excel. Work with frontend developers.");
    expect(result.role.fit).toBe("different");
    expect(result.score).toBeLessThan(50);
  });
  it("does not let a search query fabricate work history", () => {
    const result = match("Frontend Developer", "React", {
      ...profile, text: "Business Development Manager. Managed sales and CRM.",
    });
    expect(result.score).toBeLessThan(50);
  });
  it("does not infer a profession or a match from absent evidence", () => {
    const noCv = match("Frontend Developer", "", { ...profile, text: "" });
    expect(noCv.role.fit).toBe("unknown");
    expect(noCv.confidence).toBe("low");
    expect(noCv.score).toBeLessThan(50);
    expect(match("Specialist").role.fit).toBe("unknown");
  });
  it("keeps related data professions separate despite shared vocabulary", () => {
    const analyst = { ...profile, roleKeywords: "data analyst", text: "Veri analisti. SQL, Python ve Excel." };
    const result = match("Data Engineer", "Python, SQL", analyst);
    expect(result.role.fit).toBe("adjacent");
    expect(result.score).toBeLessThan(50);
    expect(match("Data Analyst", "SQL", analyst).score).toBeGreaterThanOrEqual(50);
  });
  it("does not infer React web experience from React Native alone", () => {
    const result = match("React Developer", "React required", {
      ...profile, text: "Mobile developer. Built React Native apps.",
    });
    expect(result.requirements.unverified).toContain("React");
    expect(result.score).toBeLessThan(50);
  });
  it("separates optional skills from required clauses and keeps dotted tokens", () => {
    const result = match("Frontend developer", "Must have React or Angular. Node.js preferred. .NET is not required.");
    expect(result.requirements.unverified).toEqual([]);
    expect(result.requirements.optional).toContain("Node.js");
    expect(result.requirements.required).not.toContain(".NET");
  });
  it("retains required and preferred sections and weak evidence separately", () => {
    const result = match("Frontend Developer", "Requirements:\n- Vue\n- TypeScript\nNice to have:\n- Docker", {
      ...profile, text: profile.text + " Learning Vue.",
    });
    expect(result.requirements.unverified).toContain("Vue");
    expect(result.requirements.optional).toContain("Docker");
    expect(result.requirements.unverified).not.toContain("Docker");
    expect(result.score).toBeLessThan(50);
  });
  it("distinguishes unknown evidence, explicit incompatibility and seniority gaps", () => {
    const unknown = match("Frontend Developer", "Angular required.");
    const incompatible = match("Frontend Developer", "Angular required.", {
      ...profile, text: profile.text + " No experience with Angular.",
    });
    expect(unknown.requirements.contradicted).toEqual([]);
    expect(incompatible.requirements.contradicted).toContain("Angular");
    expect(incompatible.score).toBeLessThan(unknown.score);
    expect(unknown.seniority.fit).toBe("unknown");
    expect(match("Kıdemli Frontend Developer", "React").score).toBeLessThan(50);
    expect(match("Frontend Developer", "At least 6 years of experience required").seniority.fit).toBe("gap");
  });
  it("reports reproducible contributions and evidence coverage", () => {
    const result = match("Junior Frontend Developer", "React is required. TypeScript preferred.");
    expect(result.score).toBe(Object.values(result.points).reduce((a,b) => a+b, 0));
    expect(result.coverage).toBe(1);
    expect(result.confidence).toBe("high");
    expect(result).toEqual(match("Junior Frontend Developer", "React is required. TypeScript preferred."));
    expect(match("Frontend Developer").coverage).toBeLessThan(result.coverage);
  });
});

it("does not turn optional-only mentions into the entire technical score", () => {
  const base = match("Frontend Developer");
  const nice = match("Frontend Developer", "Docker preferred.");
  expect(nice.score).toBeGreaterThanOrEqual(base.score);
  expect(nice.coverage).toBe(base.coverage);
});

it("assesses a required alternative separately from another mandatory skill", () => {
  const result = match("Frontend Developer", "Must have Vue or React and SQL.");
  expect(result.requirements.unverified).toEqual(["SQL"]);
  expect(result.requirements.demonstrated).toContain("React");
});

it("distinguishes core language specialization from the shared developer title", () => {
  const backend = { ...profile, text: "Backend engineer. Built Python and Django services.", roleKeywords: "backend engineer" };
  expect(match("Java Developer", "Docker and Git", backend).score).toBeLessThan(50);
  expect(match("Python Developer", "Docker and Git", backend).score).toBeGreaterThanOrEqual(50);
});

it("does not award web frontend experience solely for React Native", () => {
  const mobile = { ...profile, text: "Mobile developer. Built React Native apps." };
  expect(match("Frontend Developer", "", mobile).role.candidate).toBe("mobile");
});

it("understands Turkish evidence in an English role with an optional technology", () => {
  const tr = { ...profile, text: "Ön yüz geliştirici. React ile uygulama geliştirdim.", roleKeywords: "ön yüz geliştirici" };
  expect(match("Frontend Developer", "React zorunlu, Docker tercih sebebidir.", tr).requirements.required).toContain("React");
});

it("recognizes an unsupported language as unknown when there is no usable role signal", () => {
  expect(match("求人情報").role.fit).toBe("unknown");
});

it("allows a software generalist listing to use directly demonstrated work", () => {
  expect(match("Software Engineer", "React and TypeScript required.").score).toBeGreaterThanOrEqual(50);
  expect(match("Software Engineer", "Must have Flutter.").score).toBeLessThan(50);
});

it("does not treat a preferred experience length as mandatory", () => {
  expect(match("Frontend Developer", "6 years of experience preferred.").seniority.fit).toBe("unknown");
});

it("keeps a design job separate from UI implementation", () => {
  expect(match("UI Developer", "React").role.fit).toBe("direct");
  expect(match("UI Designer", "Figma").score).toBeLessThan(50);
});
