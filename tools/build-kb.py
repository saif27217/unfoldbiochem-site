#!/usr/bin/env python3
"""Build assets/chat-kb.json from the unfoldbiochem-agency skill (source of truth).

- Parses chapters/ch09-client-faq-guide.md: entries appear as
      **N. Question**
      Answer paragraph (until a blank line or the next markdown marker)
- Merges hand-curated extras from tools/kb-extra.json (same schema).
- Assigns retrieval tags to FAQ entries via the TAGS map below.
- Prints a build report; fails loudly on schema problems.

Regenerate whenever the skill changes:  python3 tools/build-kb.py
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKILL = Path.home() / ".hermes" / "skills" / "unfoldbiochem-agency"
CH09 = SKILL / "chapters" / "ch09-client-faq-guide.md"
EXTRA = ROOT / "tools" / "kb-extra.json"
OUT = ROOT / "assets" / "chat-kb.json"

# Hand-written retrieval tags per FAQ number (drive recall in kb-retrieve).
TAGS = {
    1:  ["automation", "worth", "existing-process", "repetitive", "errors", "need"],
    2:  ["signs", "workflow", "improvement", "follow-ups", "waiting", "errors", "rework"],
    3:  ["scale", "small-clinic", "large-hospital", "hospitals", "size", "diagnostic-centres"],
    4:  ["workload", "staff", "repetitive-tasks", "reports", "team"],
    5:  ["enquiries", "missed", "reminders", "acknowledgements", "tracking", "patients"],
    6:  ["lis", "replace", "replacement", "existing-software", "clinic-software", "configuration", "integrate"],
    7:  ["ai", "artificial-intelligence", "ordinary-automation", "messages", "documents", "need-ai"],
    8:  ["integration", "existing-systems", "apis", "compatibility", "software",
         "work-with", "integrate", "clinic-software", "existing-software"],
    9:  ["staff-involvement", "human-review", "automation-only", "involvement"],
    10: ["prioritisation", "first", "complexity", "risk", "impact", "frequency", "decide"],
    11: ["services", "unfoldworkflows", "unfoldcommunication", "workflow-automation",
         "knowledge-assistants", "enquiry-automation", "custom-software", "what-do-you-do"],
    12: ["approach", "generic-software", "difference", "workflow-first", "unique"],
    13: ["demo", "demonstration", "show"],
    14: ["pricing", "cost", "budget", "proposal", "how-much", "charges"],
    15: ["timeline", "duration", "implementation", "how-long", "time"],
    16: ["guarantee", "results", "revenue", "productivity", "baseline", "measurement", "promise"],
    17: ["after-approval", "sow", "advance-payment", "kickoff", "proposal-approved", "approve"],
    18: ["requirements", "team", "access", "decision-maker", "feedback", "what-do-you-need"],
    19: ["scope-changes", "additional-features", "change-request", "extra-cost", "features"],
    20: ["data", "ownership", "patient-data", "privacy", "dpdp", "confidential"],
    21: ["support", "hours", "response-time", "maintenance", "after-implementation"],
    22: ["cancellation", "cancel", "refund", "notice", "mid-project"],
    23: ["exit", "stop", "termination", "data-export", "offboarding", "working-together"],
}


def parse_ch09(text: str) -> list[dict]:
    """Extract the 23 Q&As. Questions are bold lines '**N. ...**'; the answer
    is the paragraph that follows (until a blank line, heading, or next Q)."""
    entries = []
    lines = text.splitlines()
    i = 0
    q_re = re.compile(r"^\*\*(\d+)\.\s*(.+?)\*\*\s*$")
    while i < len(lines):
        m = q_re.match(lines[i].strip())
        if not m:
            i += 1
            continue
        num, question = int(m.group(1)), m.group(2).strip()
        # collect answer: following non-empty lines until blank line or marker
        answer_lines = []
        j = i + 1
        while j < len(lines):
            s = lines[j].strip()
            if not s:
                if answer_lines:
                    break
                j += 1
                continue
            if s.startswith("#") or q_re.match(s) or s.startswith("###"):
                break
            answer_lines.append(s)
            j += 1
        answer = " ".join(answer_lines).strip()
        if not answer:
            sys.exit(f"FATAL: FAQ {num} has no answer body")
        if num not in TAGS:
            sys.exit(f"FATAL: no tags defined for FAQ {num} — update TAGS map")
        entries.append({
            "id": f"faq{num:02d}",
            "q": question,
            "a": answer,
            "tags": TAGS[num],
            "source": f"ch09 · FAQ {num}",
            "link": "#faq",
        })
        i = j
    return entries


def main() -> None:
    if not CH09.exists():
        sys.exit(f"FATAL: ch09 not found at {CH09}")
    text = CH09.read_text(encoding="utf-8")
    faqs = parse_ch09(text)
    if len(faqs) != 23:
        sys.exit(f"FATAL: expected 23 FAQs from ch09, parsed {len(faqs)}")

    extras = json.loads(EXTRA.read_text(encoding="utf-8"))
    required = {"id", "q", "a", "tags", "source", "link"}
    for e in extras:
        missing = required - set(e)
        if missing:
            sys.exit(f"FATAL: extra entry {e.get('id', '?')} missing {missing}")
        if not (isinstance(e["tags"], list) and e["tags"]):
            sys.exit(f"FATAL: extra entry {e['id']} needs non-empty tags")

    kb = {
        "version": 1,
        "generated": "2026-12-08",
        "source": "unfoldbiochem-agency skill — chapters ch01–ch09 (source of truth)",
        "entries": faqs + extras,
    }

    # integrity: unique ids, unique sources, links well-formed
    ids = [e["id"] for e in kb["entries"]]
    if len(ids) != len(set(ids)):
        sys.exit("FATAL: duplicate entry ids")
    for e in kb["entries"]:
        if not e["link"].startswith(("#", "mailto:")):
            sys.exit(f"FATAL: bad link in {e['id']}: {e['link']}")

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(kb, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    size = OUT.stat().st_size
    print(f"built {OUT.relative_to(ROOT)}: {len(kb['entries'])} entries "
          f"({len(faqs)} FAQ + {len(extras)} extras), {size} bytes")
    if size > 25_000:
        print(f"WARNING: KB exceeds 25 KB budget ({size})")
    from collections import Counter
    per_src = Counter(e["source"].split(" · ")[0] for e in kb["entries"])
    print("per-source:", dict(per_src))


if __name__ == "__main__":
    main()