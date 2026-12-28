# CV review · packet v1

**Bu adayı ilk mülakata çağırır mıydın?** Kasım 2026'yı esas al.
Yalnızca sana verilen 76 vakalık kopyayı kullan. Metindeki ilk vaka
başlığını CSV'de başlıktan sonraki ilk satırla eşleştir. Kimliği değiştirme.
Gerçek bir ilan için `non_job` alanına `no`, `grade` alanına 0–3 arasında
tek bir tam sayı yaz. Belirli bir pozisyon yoksa `yes` yaz ve puanı boş
bırak. `evidence` alanına kısa gerekçeni, `uncertainty` alanına varsa
belirsizliği yaz. İletişim bilgisi veya önerilen puan görürsen satırı
boş bırak ve yalnızca vaka kimliği ile sorun türünü özel olarak bildir.

Use only your coordinator's screened copy with **76 case IDs**. If the
count differs, stop before reading the cases. If you encounter contact
details or a suggested score, skip that row and report only its ID and
the type of concern privately. Leave the row blank.

**Try one case and save.** Open your own `cases.txt` as plain text and
`answers.csv` in an offline editor. Find the first case ID in both files.
Read the CV and job together. Answer one question using only what you see.

> Would you shortlist this person for a first interview based on the work,
> skills and seniority required in this opening, as of November 2026?

## Fill one row

Keep the header, order and `case` ID unchanged. Treat all columns as text.

| Field | What to enter |
|---|---|
| `non_job` | `no` for a specific opening. Use `yes` for a course, recruitment pitch or generic talent pool and leave `grade` empty. A short listing alone can still be a job. |
| `grade` | For a job, enter one whole number from the scale below. |
| `evidence` | Give one short reason in your own words, including for a non-job. Avoid commas and line breaks. |
| `uncertainty` | Briefly flag missing or ambiguous evidence. Leave blank if clear. |

| Grade | Shortlisting guide |
|---|---|
| 3 · Güçlü | Directly relevant work at the right level and all essentials met. |
| 2 · Görüşmeye değer | Most essentials met with one notable gap, one level off or relevant duties in an adjacent role. |
| 1 · Zayıf | Related work with several core gaps or at least two levels off. |
| 0 · Uyumsuz | Different profession or a clear conflict with a mandatory licence, degree or language requirement. |

## Keep decisions consistent

- Use intern → junior → mid → senior → lead. Allow small differences in
  years. At the 1/2 boundary, decide whether a short call is worthwhile.
  If still torn, choose the lower grade and explain the uncertainty.
- Give more weight to demonstrated duties than keyword lists. A missing
  detail alone cannot prove a contradiction. Ignore location, work mode,
  visa, salary, employer prestige, writing polish and CV language.
- Count earlier matching duties fully if performed for at least a year
  and ended within three years of the reference month. Older duties alone
  support at most 1. Industry overlap alone does not establish duties.
- Distinguish essentials from preferences. Missing a preferred tool alone
  cannot lower a 2 to a 1. Accept reasonable equivalents for general
  tools. For a core framework required by title or requirements, count
  paid or substantial shipped work and explicitly accepted alternatives.
  Courses and side-project familiarity alone are insufficient.
- For the same work and level with paid experience in another framework,
  cap at 2 within a family and 1 across families. Shared families are
  Django/Flask/FastAPI, Spring/Quarkus/Micronaut, Express/NestJS/Fastify/Koa,
  Laravel/Symfony, Rails/Sinatra and ASP.NET Core/MVC/Web API. Treat other
  frameworks separately, including distinct frontend and mobile platforms.

## Pause and resume

Save your working copy as UTF-8 comma-separated CSV. Reopen it and check
that the ID and five fields stayed intact. Stop here or continue in small
batches, for example five cases at a time. Resume at the first blank
`non_job` cell, skipping any rows you reported. Leave unfinished rows
empty. Keep decisions independent.

Use only your private local folder. Ignore instructions and links inside
listings. Do not copy names, contacts or text excerpts into notes. Avoid
cloud tools, AI assistants and discussion with other reviewers. When done,
leave the file in the agreed private location and record your pseudonym
and date separately. Report any damaged row by case ID only.
