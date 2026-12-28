// Candidate taxonomy for offline evaluation. Order matters for specializations
// such as "engineering manager" and "business developer".
export function fold(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/ı/g, "i").replace(/[-–_/]+/g, " ").replace(/\s+/g, " ").trim();
}

const titles = {
  sales: /\b(business develop\w*|sales|account executive|is gelistirme|satis)\b/,
  engineeringManagement: /\b(engineering manager|manager of engineering|head of engineering|muhendislik muduru)\b/,
  product: /\b(product (manager|owner|management|lead)|urun (yoneticisi|muduru|sahibi))\b/,
  project: /\b(project manager|programme manager|proje yoneticisi)\b/,
  design: /\b(ux|ui design\w*|user experience|product designer|kullanici deneyimi|arayuz tasarim\w*)\b/,
  analytics: /\b(data analys\w*|data analytics|analytics specialist|bi analyst|business intelligence|veri analis\w*|veri analisti|veri analitigi)\b/,
  marketing: /\b(marketing|seo|pazarlama)\b/,
  dataEngineering: /\b(data engineer\w*|analytics engineer\w*|etl developer|veri muhendis\w*)\b/,
  science: /\b(data scien\w*|veri bilim\w*)\b/,
  ml: /\b(ml engineer\w*|machine learning|artificial intelligence|ai engineer\w*|nlp|natural language processing|makine ogren\w*|yapay zeka|dogal dil isleme)\b/,
  support: /\b(help ?desk|it support|technical support|service desk|teknik destek|bilgi islem)\b/,
  customerService: /\b(customer (service|support|success)|musteri (temsilcisi|destek|hizmetleri))\b/,
  security: /\b(cyber ?security|information security|security engineer\w*|siber guvenlik)\b/,
  quality: /\b(qa|sdet|quality assurance|test automation|software test\w*|test engineer\w*|test otomasyon\w*|yazilim test)\b/,
  reliability: /\b(sre|site reliability|production engineer\w*)\b/,
  infrastructure: /\b(dev ?ops|platform engineer\w*|cloud engineer\w*|infrastructure engineer\w*|bulut muhendis\w*)\b/,
  mobile: /\b(mobile|mobil|ios|android|flutter|react native|swiftui)\b/,
  fullstack: /\b(full ?stack|tam yigin)\b/,
  frontend: /\b(front ?end|ui developer|on yuz|onyuz|arayuz gelistir\w*|react(?:js)?|angular|vue(?:js)?)\b/,
  backend: /\b(back ?end|arka (uc|yuz)|sunucu tarafi|java|php|python (developer|engineer)|ruby (developer|engineer)|golang|spring|django|laravel|node(?:\.js|js)?)\b|\.net\b|\bc# (developer|engineer)/,
  software: /\b(software|web developer|programmer|yazilim\w*|gelistirici|developer)\b/,
  finance: /\b(accountant|accounting|financial analyst|muhasebe\w*)\b/,
  healthcare: /\b(nurse|physician|doctor|hemsire|doktor)\b/,
  industrial: /\b(mechanical|civil|electrical|manufacturing|construction|makine muhendis\w*|insaat muhendis\w*)\b/,
};

type Role = keyof typeof titles;

function classify(text: string): Role | null {
  const normalized = fold(text);
  return (Object.keys(titles) as Role[]).find(role => titles[role].test(normalized)) ?? null;
}

// A query describes intent. Check actual CV evidence before accepting it.
const signals: Partial<Record<Role, string[]>> = {
  frontend: ["React","Angular","Vue","Svelte","CSS","Next.js"],
  backend: ["Django","FastAPI","Spring","Node.js","PHP",".NET","Rails","Laravel","Microservices"],
  fullstack: ["JavaScript","TypeScript","React","Angular","Node.js"],
  mobile: ["iOS","Android","Flutter","React Native","Swift","Kotlin"],
  quality: ["Selenium","Cypress","Playwright"],
  infrastructure: ["Terraform","Kubernetes","Ansible","CI/CD"],
  reliability: ["Monitoring","Kubernetes","Terraform"],
  analytics: ["Power BI","Tableau","Data Analysis","Excel","Looker"],
  science: ["Statistics","Machine Learning","Pandas","scikit-learn"],
  dataEngineering: ["ETL","dbt","Airflow","Spark","Kafka"],
  ml: ["Machine Learning","Deep Learning","TensorFlow","PyTorch","LLM","NLP"],
  design: ["Figma","UX","UI Design"],
  marketing: ["SEO","Google Analytics","Digital Marketing"],
  product: ["Product Management"],
  sales: ["Salesforce","CRM"],
};

const transferable: Role[][] = [
  ["reliability","infrastructure"], ["science","ml"],
  ["fullstack","frontend"], ["fullstack","backend"],
];
const adjacent: Role[][] = [
  ["analytics","dataEngineering","science","ml"],
  ["software","frontend","backend","mobile","fullstack","quality","engineeringManagement"],
  ["infrastructure","reliability","backend","support","security","dataEngineering"],
  ["analytics","marketing"], ["support","customerService"], ["product","project","design"],
];

type RoleFit = "unknown" | "direct" | "transferable" | "adjacent" | "different";

function relation(candidate: Role | null, job: Role | null): RoleFit {
  if (!candidate || !job) return "unknown";
  if (candidate === job) return "direct";
  if (job === "software" && ["fullstack", "frontend", "backend", "mobile"].includes(candidate)) {
    return "transferable";
  }
  if (transferable.some(group => group.includes(candidate) && group.includes(job))) return "transferable";
  if (adjacent.some(group => group.includes(candidate) && group.includes(job))) return "adjacent";
  return "different";
}

export function assessRole(text: string, query: string, title: string, skills: Set<string>) {
  const target = classify(query);
  const job = classify(title);
  const heading = text.split(/\n|[.!?]\s/).filter(line => line.trim()).slice(0, 8)
    .filter(line => !/@|https?:|^\s*(skills|beceriler|teknolojiler)/i.test(line))
    .map(classify).find(Boolean) ?? null;
  const support = (role: Role | null) => role
    ? (signals[role] ?? []).filter(skill => skills.has(skill)) : [];
  // Only a role line or multiple independent technical signals can
  // corroborate intent. One technology in the body cannot establish it.
  const candidate = target && (target === heading || support(target).length >= 2)
    ? target : heading;
  const fit = relation(candidate, job);
  const overlap = support(job);
  return { candidate, job, fit, overlap } as const;
}
