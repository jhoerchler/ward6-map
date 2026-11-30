"""Build site/votes/votes.json: how Alderwoman Daniela Velazquez voted on
every board bill that reached a final passage vote, with each bill's full
roll call.

Standard library only (runs on a bare GitHub Actions runner). Source: the
Board of Aldermen's vote pages on stlouis-mo.gov --
  * "Votes by Alderman" (votes/sponsor.cfm, one page per session): her vote on
    every bill that got a final passage vote
  * each bill's vote page (votes/board-bill.cfm): date, tally, consent group and
    how every member voted

The city publishes FINAL PASSAGE votes only (no committee or perfection votes).
A recorded vote never changes, so votes already in the live copy
(VOTES_PREV_URL) are reused and only new ones are fetched. If the city's site
is down, the previous copy is kept and the build still succeeds.

    python votes.py
"""
from __future__ import annotations

import datetime
import html
import json
import os
import re
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "site", "votes", "votes.json")

MEMBER = {"name": "Daniela Velazquez", "title": "Alderwoman, Ward 6", "aldid": "1560", "ward": "6"}
FIRST_SESSION = "2023-2024"          # her first session on the Board
BASE = "https://www.stlouis-mo.gov/government/city-laws/board-bills/"
LIST_URL = BASE + "votes/sponsor.cfm?aldid={aldid}&session={session}&assignmentType=1&ward={ward}"
VOTE_URL = BASE + "votes/board-bill.cfm?bbid={id}"
BILL_URL = BASE + "boardbill.cfm?bbDetail=true&BBId={id}"
PREV_URL = os.environ.get("VOTES_PREV_URL", "https://jhoerchler.github.io/ward6-map/votes/votes.json")
UA = {"User-Agent": "Ward6-Vote-Record/1.0 (+GitHub Actions)"}
POSITIONS = ["Aye", "No", "Present", "Abstain", "Absent", "Did Not Vote"]


def get(url: str, tries: int = 3) -> str:
    err = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read().decode("utf-8", "replace")
        except Exception as e:  # noqa: BLE001
            err = e
            time.sleep(3 * (i + 1))
    raise RuntimeError(f"{url}: {err}")


def text(fragment: str) -> str:
    # "<[^>]*>?" also eats the city's unclosed "</span" right before "</td>"
    s = re.sub(r"<[^>]*>?", " ", fragment or "")
    return re.sub(r"\s+", " ", html.unescape(s)).strip()


def iso(mdy: str) -> str:
    m = re.match(r"(\d{1,2})/(\d{1,2})/(\d{2,4})", mdy or "")
    if not m:
        return ""
    y = int(m.group(3))
    y = y + 2000 if y < 100 else y
    return f"{y}-{int(m.group(1)):02d}-{int(m.group(2)):02d}"


def position(s: str) -> str:
    s = text(s)
    for p in POSITIONS:
        if s.lower() == p.lower():
            return p
    return s or "Unknown"


# ----------------------------------------------------------------- listing

def sessions_available() -> list[str]:
    page = get(LIST_URL.format(session=FIRST_SESSION, **MEMBER))
    found = sorted(set(re.findall(r'value="(20\d\d-20\d\d)"', page)) or set(re.findall(r"\b(20\d\d-20\d\d)\b", page)))
    return [s for s in found if s >= FIRST_SESSION]


def votes_in_session(session: str) -> list[dict]:
    """Her vote on each bill in the session, from the Votes-by-Alderman page."""
    page = get(LIST_URL.format(session=session, **MEMBER))
    m = re.search(r'<table[^>]*id="jsclass"[^>]*>(.*?)</table>', page, re.S)
    if not m:
        return []
    out, seen = [], set()
    for row in re.findall(r"<tr>(.*?)</tr>", m.group(1), re.S):
        cells = re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)
        if len(cells) < 3:
            continue
        a = re.search(r'bbid=(\d+)"\s*>\s*BB\s*([0-9A-Za-z]+)\s*</a>(.*)', cells[1], re.S | re.I)
        if not a:
            continue
        key = (a.group(1), cells[0].strip())
        if key in seen:              # the city's page sometimes lists a vote twice
            continue
        seen.add(key)
        out.append({"id": a.group(1), "number": a.group(2), "session": session,
                    "title": text(a.group(3)), "date": iso(text(cells[0])), "vote": position(cells[2])})
    return out


# ------------------------------------------------------------------ detail

def vote_detail(v: dict) -> dict:
    page = get(VOTE_URL.format(id=v["id"]))
    d = dict(v)
    t = re.search(r'<p class="page-summary">(.*?)</p>', page, re.S)
    if t and text(t.group(1)):
        d["title"] = text(t.group(1))
    h = re.search(r"<h3>\s*(\d{1,2}/\d{1,2}/\d{4})\s*Final Passage Vote Results", page)
    if h:
        d["date"] = iso(h.group(1))

    c = re.search(r"consent vote</a>\s*along with(.*?)</div>", page, re.S)
    d["consent"] = [x for x in re.findall(r"bbid=(\d+)", c.group(1)) if x != v["id"]] if c else []
    d["consent_vote"] = bool(c)

    nums = re.findall(r'<span class="stat-title">.*?>(Aye|No)<.*?<span class="stat-number">\s*(\d+)\s*</span>', page, re.S)
    tally = {k: int(n) for k, n in nums}

    roll = []
    tb = re.search(r'<table class="data striped" id="jsclass">(.*?)</table>', page, re.S)
    if tb:
        for row in re.findall(r"<tr>(.*?)</tr>", tb.group(1), re.S):
            cells = re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)
            if len(cells) >= 3:
                ward = text(cells[0])
                roll.append([ward if ward != "President" else "P", text(cells[1]), position(cells[2])])
    counts = {}
    for _, _, p in roll:
        counts[p] = counts.get(p, 0) + 1
    d["aye"] = tally.get("Aye", counts.get("Aye", 0))
    d["no"] = tally.get("No", counts.get("No", 0))
    d["counts"] = counts
    d["roll"] = roll
    mine = next((r for r in roll if r[0] == MEMBER["ward"] or "velazquez" in r[1].lower()), None)
    if mine and mine[2] != d["vote"]:
        print(f"note: BB {v['number']} ({v['session']}) list says {d['vote']}, roll call says {mine[2]}")
    if not roll:
        raise RuntimeError("no roll call on the vote page")
    return d


# -------------------------------------------------------------------- main

def load_prev() -> dict:
    try:
        return json.loads(get(PREV_URL, tries=2))
    except Exception as e:  # noqa: BLE001
        print("no previous votes.json:", e)
        return {}


def write(out: dict) -> None:
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))


def main() -> int:
    prev = load_prev()
    prev_by = {(v["id"], v["date"]): v for v in prev.get("votes", [])}
    try:
        sessions = sessions_available()
        current = max(sessions)
        listing = []
        for s in sessions:
            listing += votes_in_session(s)
            time.sleep(0.5)
        if not listing:
            raise RuntimeError("vote pages listed no votes")
        votes, fetched = [], 0
        for v in listing:
            old = prev_by.get((v["id"], v["date"]))
            if old and old.get("roll"):
                votes.append(old)
                continue
            try:
                votes.append(vote_detail(v))
                fetched += 1
            except Exception as e:  # noqa: BLE001
                print("vote page failed", v["id"], e)
                if old:
                    votes.append(old)
            time.sleep(0.3)
    except Exception as e:  # noqa: BLE001
        print("city site unavailable, keeping previous data:", e)
        if not prev:
            return 1
        write(prev)
        return 0

    votes.sort(key=lambda v: (v["date"], v["session"], v["number"].zfill(6)), reverse=True)
    out = {
        "member": {k: MEMBER[k] for k in ("name", "title", "ward")},
        "built": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="minutes"),
        "current_session": current,
        "sessions": sorted({v["session"] for v in votes}, reverse=True),
        "source": BASE + "votes/by-sponsor.cfm",
        "votes": votes,
    }
    write(out)
    tally = {}
    for v in votes:
        tally[v["vote"]] = tally.get(v["vote"], 0) + 1
    print(f"{len(votes)} votes ({fetched} fetched now) {tally}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
