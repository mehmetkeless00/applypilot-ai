"""Freeze unscored cases and prepare two separate, blank reviewer packets offline."""
import argparse
import csv
import hashlib
import json
import re
from metrics import ROOT, DATA, read_csv

PANEL = ROOT / "blind"
MANIFEST = PANEL / "manifest.json"
# Coordinator holds apply only to exports. The frozen panel remains intact.
REVIEW_HOLDS = frozenset({
    "7715b3d095f9ec8b",  # Possible email and phone
    "4dc63ce2f51bf62e",  # Possible contact name
    "56942fa7aee7d461",  # Possible name with title
    "aa597a582ed5a7ed",  # Score-like wording in source text
})


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def fingerprints(job):
    def clean(text):
        return " ".join(re.findall(r"\w+", (text or "").casefold()))
    return {("id", job["id"]), ("title", clean(job.get("company")), clean(job["title"])),
            ("text", clean(job["description"])[:300])}


def prepare():
    used = {row["job_id"] for file in ("pairs.csv", "pairs-fulltext.csv", "labels/calibration-pairs.csv")
            for row in read_csv(DATA / file)}
    jobs = {}
    for name in ("snapshot.jsonl", "snapshot-fulltext.jsonl"):
        with (DATA / "jobs" / name).open() as source:
            for line in source:
                job = json.loads(line)
                jobs[job["id"]] = job
    if not used <= jobs.keys():
        raise ValueError("Missing historical snapshot entries")
    blocked = set().union(*(fingerprints(jobs[k]) for k in used))
    candidates = [j for j in jobs.values() if j["language"] == "en" and len(j["description"]) >= 250]
    profiles = json.loads((PANEL / "profiles.json").read_text())
    cases, manifest = {}, []
    for i, profile in enumerate(profiles):
        direct = profile.get("titles") or re.escape(profile["query"]).replace(r"\ ", r"[ -]?")
        for group, pattern, count in [("own", direct, 4), ("near", profile["adjacent"], 4), ("random", ".*", 2)]:
            pool = sorted(candidates, key=lambda j: digest(f"blind1/{i}/{group}/{j['id']}"))
            for job in pool:
                if fingerprints(job) & blocked or not re.search(pattern, job["title"], re.I):
                    continue
                blocked.update(fingerprints(job))
                case = digest(f"panel/{i}/{job['id']}")[:16]
                body = f"CV\n{profile['text']}\n\nJob\n{job['title']}\n{job['description']}"
                cases[case] = body
                manifest.append(dict(case=case, profile=i, group=group, job_hash=digest(job["id"]),
                                     content_hash=digest(body)))
                count -= 1
                if not count:
                    break
            if count:
                raise ValueError(f"Insufficient pool for profile {i}, stratum {group}")
    if len(cases) != len(manifest):
        raise ValueError("Case collision")
    return cases, manifest


def packet(directory, cases, reviewer):
    if REVIEW_HOLDS.intersection(cases):
        raise ValueError("Packet includes a case on hold")
    directory.mkdir(mode=0o700, parents=True, exist_ok=False)
    order = sorted(cases, key=lambda case: digest(reviewer + case))
    with (directory / "cases.txt").open("x") as text, (directory / "answers.csv").open("x", newline="") as answers:
        writer = csv.writer(answers)
        writer.writerow(["case", "grade", "non_job", "evidence", "uncertainty"])
        for case in order:
            text.write(f"\n=== {case} ===\n{cases[case]}\n")
            writer.writerow([case, "", "", "", ""])


def review_packets(directory, cases):
    if len(cases) != 80 or not REVIEW_HOLDS.issubset(cases):
        raise ValueError("Review holds do not match panel v1")
    released = {key: body for key, body in cases.items() if key not in REVIEW_HOLDS}
    directory.mkdir(mode=0o700, parents=True, exist_ok=False)
    for reviewer in ("A", "B"):
        packet(directory / reviewer, released, reviewer)
    return len(released)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--freeze", action="store_true")
    parser.add_argument("--packets", action="store_true", help="Export only cases outside coordinator holds")
    args = parser.parse_args()
    cases, manifest = prepare()
    if args.freeze:
        with MANIFEST.open("x") as target:
            json.dump(manifest, target, indent=2)
            target.write("\n")
    if manifest != json.loads(MANIFEST.read_text()):
        raise ValueError("Panel drift")
    print(f"{len(cases)} unlabelled cases verified")
    if args.packets:
        count = review_packets(ROOT / "work" / "blind-v1-screened", cases)
        print(f"{count} cases per packet, {len(REVIEW_HOLDS)} on hold")
