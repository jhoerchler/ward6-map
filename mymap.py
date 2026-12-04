"""Build the ward office's project data from its Google MyMap.

Reads the 6th Ward office's "Capital Expense Map Ward 6" MyMap and writes:
  site/capital/capital.json   every capital project (ward capital spending), by layer
  site/humps/office.json      the office's own speed hump list, with a status per hump,
                              plus the accessible routes where no new humps go

Standard library only (runs on a bare GitHub Actions runner).

    python mymap.py                      # fetch the live MyMap
    python mymap.py --file "Capital Expense Map Ward 6.kmz"   # from an export

The live MyMap is read from Google's KML export, which only answers when the
map is shared as "Anyone with the link can view". If the fetch fails, the
outputs already in the repo are kept and the build still succeeds.

PRIVACY: the MyMap holds working notes that must never reach the public site.
This script publishes only what it builds on purpose:
  * speed humps: location name, a status, a date and an ordinance/bill number.
    The note text itself is never published.
  * capital projects: the name and the note, with HTML removed, cut at the first
    "//" (anything after "//" is an internal note), and with any placemark whose
    note contains "#private" left out.
  * a layer named "ACCESSIBLE ROUTE" (or "ACCESIBLE"): its LINES only, with no
    names or notes. Its points (e.g. a resident's home) are always dropped.
  * a layer whose name starts with "PRIVATE" is skipped entirely.
"""
from __future__ import annotations

import datetime
import html
import io
import json
import os
import re
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_CAPITAL = os.path.join(HERE, "site", "capital", "capital.json")
OUT_HUMPS = os.path.join(HERE, "site", "humps", "office.json")

MID = os.environ.get("MYMAP_MID", "1lISVr7Bcm9qzMmXwBWAQD6KHcaLfi78")
KML_URL = "https://www.google.com/maps/d/kml?mid={mid}&forcekml=1"
UA = {"User-Agent": "Mozilla/5.0 (Ward6-MyMap/1.0; +GitHub Actions)"}
NS = "{http://www.opengis.net/kml/2.2}"

GREEN = "7CB342"          # the MyMap's "active project" colour


# ------------------------------------------------------------------ input

def fetch(mid: str) -> bytes:
    err = None
    for i in range(3):
        try:
            req = urllib.request.Request(KML_URL.format(mid=mid), headers=UA)
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            err = e
            time.sleep(3 * (i + 1))
    raise RuntimeError(f"MyMap fetch failed: {err}")


def kml_text(raw: bytes) -> str:
    if raw[:2] == b"PK":                       # a KMZ
        z = zipfile.ZipFile(io.BytesIO(raw))
        name = next(n for n in z.namelist() if n.lower().endswith(".kml"))
        raw = z.read(name)
    s = raw.decode("utf-8", "replace")
    if "<kml" not in s[:2000]:
        raise RuntimeError("not KML (is the MyMap shared as 'Anyone with the link can view'?)")
    return s


# ---------------------------------------------------------------- helpers

def clean(s: str) -> str:
    s = re.sub(r"<br\s*/?>", "\n", s or "", flags=re.I)
    s = re.sub(r"<[^>]*>", " ", s)
    s = html.unescape(s)
    return re.sub(r"[^\S\n]+", " ", s).strip()     # also folds non-breaking spaces


def public_note(desc: str) -> str:
    s = clean(desc).split("//")[0]
    return re.sub(r"\s*\n\s*", "; ", s).strip(" ;")


DATE_RE = re.compile(r"\b(\d{1,2})/(\d{1,2})/(\d{2}|\d{4})\b")


def first_date(s: str) -> str:
    m = DATE_RE.search(s or "")
    if not m:
        return ""
    mo, d, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
    if y < 100:
        y += 2000
    try:
        return datetime.date(y, mo, d).isoformat()
    except ValueError:
        return ""


def coords(pm) -> tuple[str, list]:
    """('point', [lat, lon]) or ('line', [[lat, lon], ...]) or ('', None)."""
    for tag, kind in (("Point", "point"), ("LineString", "line"), ("Polygon", "line")):
        g = pm.find(f".//{NS}{tag}")
        if g is None:
            continue
        txt = g.findtext(f".//{NS}coordinates") or ""
        pts = []
        for tok in txt.split():
            p = tok.split(",")
            if len(p) >= 2:
                pts.append([round(float(p[1]), 6), round(float(p[0]), 6)])
        if not pts:
            return "", None
        return (kind, pts[0]) if kind == "point" else (kind, pts)
    return "", None


def placemarks(doc):
    """(folder name, placemark) for every placemark, folder = top-level layer."""
    for folder in doc.findall(f"{NS}Folder"):
        fname = (folder.findtext(f"{NS}name") or "").strip()
        for pm in folder.iter(f"{NS}Placemark"):
            yield fname, pm
    for pm in doc.findall(f"{NS}Placemark"):
        yield "", pm


def is_accessible(fname: str) -> bool:
    return bool(re.search(r"acc?ess?ible", fname, re.I))


def is_humps(fname: str) -> bool:
    return bool(re.search(r"speed\s*hump", fname, re.I)) and not is_accessible(fname)


def is_border(fname: str) -> bool:
    return bool(re.search(r"border", fname, re.I))


def is_proposed(fname: str) -> bool:
    return bool(re.search(r"request|not approved|proposed", fname, re.I))


# ------------------------------------------------------------ speed humps

HUMP_STATUS = [
    ("hold", re.compile(r"\bremoved\b|on hold|not moving", re.I)),
    ("bill", re.compile(r"\bbill\b", re.I)),
    ("approved", re.compile(r"sent to bps|first on list|approved|construction", re.I)),
    ("requested", re.compile(r"petition|waiting|wants|request", re.I)),
]


def hump_status(note: str) -> str:
    for key, rx in HUMP_STATUS:
        if rx.search(note):
            return key
    return "installed"


def hump_row(name: str, desc: str, pt: list) -> dict:
    note = clean(desc).split("//")[0]
    status = hump_status(note)
    ords = re.findall(r"\bOrd(?:inance)?\.?\s*#?\s*(\d{5})\b", note, re.I)
    bbs = re.findall(r"\bBB\s*#?\s*(\d{1,3})\b", note, re.I)
    row = {"name": name, "lat": pt[0], "lon": pt[1], "status": status,
           "date": first_date(note)}
    if ords:
        row["ord"] = sorted(set(ords))
    if bbs:
        row["bb"] = sorted(set(bbs))
    if re.search(r"green era|from green", note, re.I):
        row["earlier"] = True                    # installed under the previous alderperson
    if status == "bill":
        m = re.search(r"\b(20\d\d)\b[^.]*\bbill\b", note, re.I)
        if m:
            row["bill_year"] = m.group(1)
    return row


# ------------------------------------------------------------------ build

def build(kml: str, source: str) -> tuple[dict, dict]:
    root = ET.fromstring(kml.encode("utf-8"))
    doc = root.find(f"{NS}Document")
    if doc is None:
        raise RuntimeError("KML has no Document")

    layers, items, borders = [], [], []
    humps, routes = [], []
    for fname, pm in placemarks(doc):
        if re.match(r"\s*private", fname, re.I):
            continue
        name = (pm.findtext(f"{NS}name") or "").strip()
        desc = pm.findtext(f"{NS}description") or ""
        style = pm.findtext(f"{NS}styleUrl") or ""
        kind, geo = coords(pm)
        if not kind:
            continue
        if "#private" in desc.lower():
            continue

        if is_accessible(fname):
            if kind == "line":
                routes.append(geo)                 # lines only, never names or notes
            continue
        if is_humps(fname):
            if kind == "point":
                humps.append(hump_row(name, desc, geo))
            continue
        if is_border(fname):
            if kind == "line":
                borders.append({"name": name, "ward": bool(re.search(r"ward", name, re.I)), "line": geo})
            continue
        if name.lower() == "notes" or not name:
            continue                               # the map's own change log

        note = public_note(desc)
        if is_proposed(fname):
            status = "proposed"
        elif GREEN.lower() in style.lower() or re.search(r"\bactive\b", note, re.I):
            status = "active"
        else:
            status = "completed"
        if fname not in layers:
            layers.append(fname)
        item = {"layer": layers.index(fname), "name": name, "status": status,
                "date": first_date(note), "note": note}
        item["point" if kind == "point" else "line"] = geo
        items.append(item)

    built = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    ward = None
    wpath = os.path.join(HERE, "geodata", "wards.geojson")   # the city's Ward 6 outline
    if os.path.exists(wpath):
        with open(wpath, encoding="utf-8") as f:
            ward = json.load(f)
        borders = [b for b in borders if not b["ward"]]      # the MyMap's hand-drawn one has gaps
    capital = {"source": source, "built": built, "layers": layers, "items": items,
               "borders": borders, "ward": ward, "humps": len(humps)}
    office = {"source": source, "built": built, "humps": humps, "routes": routes}
    return capital, office


def write(path: str, data: dict) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(json.dumps(data, separators=(",", ":"), ensure_ascii=False) + "\n")
    os.replace(tmp, path)


def main() -> int:
    args = sys.argv[1:]
    try:
        if args[:1] == ["--file"]:
            with open(args[1], "rb") as f:
                kml = kml_text(f.read())
            source = "export"
        else:
            kml = kml_text(fetch(MID))
            source = "live"
        capital, office = build(kml, source)
    except Exception as e:  # noqa: BLE001
        print(f"WARNING: {e}. Keeping the copies already in site/.", file=sys.stderr)
        return 0
    if not capital["items"] and not office["humps"]:
        print("WARNING: the MyMap came back empty. Keeping the copies already in site/.", file=sys.stderr)
        return 0
    write(OUT_CAPITAL, capital)
    write(OUT_HUMPS, office)
    counts = {}
    for it in capital["items"]:
        counts[it["status"]] = counts.get(it["status"], 0) + 1
    print(f"capital: {len(capital['items'])} items in {len(capital['layers'])} layers {counts}; "
          f"humps: {len(office['humps'])}, accessible routes: {len(office['routes'])} ({source})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
