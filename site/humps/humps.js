/* Speed hump map (site/humps/index.html).
 *
 * Reads humps.json: one row per physical speed hump site, from the
 * STL_Speed_Bumps project (Board of Aldermen ordinances + OpenStreetMap,
 * deduplicated), with each site's current ward computed from the 2022 ward
 * map. Opens on Ward 6; "Whole city" shows all 831 sites.
 *
 * Ward 6 view: the 6th Ward office's own speed hump list (office.json, built
 * by mymap.py from the office's Google MyMap) leads, coloured by status, and
 * the office's accessible routes (streets kept clear of new humps) are drawn.
 * A hump in humps.json that is on the office's list (same street and block,
 * or within a few metres) is folded into the office's dot, adding its
 * ordinance; the rest show as "Other known humps".
 *   ?scope=city    open on the whole city
 */
(function () {
  "use strict";

  var ORD_URL = "https://www.stlouis-mo.gov/government/city-laws/ordinances/ordinance.cfm?ord=";
  var OSM_URL = "https://www.openstreetmap.org/";
  var WARD = 6;

  // Row layout (see "fields" in humps.json).
  var LAT = 0, LON = 1, WARDI = 2, SRC = 3, LOC = 4, AUTH = 5, OSMN = 6,
      ORDS = 7, BBS = 8, EFF = 9, SPON = 10, PREC = 11, OSMIDS = 12;

  // One class per year the ordinance took effect, cool to warm, plus the
  // sites no ordinance names (mapped on OpenStreetMap only).
  var CLASSES = [
    { key: "2022", label: "2022", color: "#3b6fb6" },
    { key: "2023", label: "2023", color: "#2a9d8f" },
    { key: "2024", label: "2024", color: "#d4a000" },
    { key: "2025", label: "2025", color: "#ef7d22" },
    { key: "2026", label: "2026", color: "#c70f2e" },
    { key: "none", label: "No ordinance on file", color: "#7d8691" }
  ];
  var CLASS_BY_KEY = {};
  CLASSES.forEach(function (c) { CLASS_BY_KEY[c.key] = c; c.on = true; });

  // Ward 6 view, when the office's list loaded.
  var OFFICE_CLASSES = [
    { key: "installed", label: "Installed", color: "#2a9d8f" },
    { key: "approved", label: "Approved", color: "#3b6fb6" },
    { key: "bill", label: "In a speed hump bill", color: "#ef7d22" },
    { key: "requested", label: "Requested / petition", color: "#d4a000" },
    { key: "hold", label: "On hold", color: "#7d8691", hollow: true },
    { key: "other", label: "Other known humps", color: "#5c6676", small: true }
  ];
  var OFFICE_BY_KEY = {};
  OFFICE_CLASSES.forEach(function (c) { OFFICE_BY_KEY[c.key] = c; c.on = true; });
  var ROUTE_COLOR = "#9c27b0";

  var PRECISION = [
    "Placed where the hump was mapped on OpenStreetMap.",
    "Placed at an address in the block the ordinance names.",
    "Approximate: placed at the intersection the ordinance names.",
    "Approximate: placed at the middle of the street, which on a long street can be some way from the hump."
  ];

  var params = new URLSearchParams(location.search);
  var S = { scope: params.get("scope") === "city" ? "city" : "ward", rows: [], sponsors: [], shown: [],
            office: null, routes: [] };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch];
    });
  }
  function fmtDate(iso) {
    if (!iso) return "";
    var p = iso.split("-");
    return new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }
  function classOf(r) {
    var y = (r[EFF] || "").slice(0, 4);
    return CLASS_BY_KEY[y] || CLASS_BY_KEY.none;
  }

  // Street + block key for matching the office's list to humps.json.
  var SUFFIX = /\b(street|st|avenue|ave|av|boulevard|blvd|place|pl|drive|dr|court|ct|road|rd|terrace|ter|lane|ln)\b\.?/g;
  function streetKey(s) {
    s = String(s || "").toLowerCase().replace(/\b\d+\s*block of\b/, " ").replace(/^[\d\s-]+/, " ");
    s = s.replace(SUFFIX, " ").replace(/\b(n|s|e|w|north|south|east|west)\b\.?/g, " ");
    return s.replace(/[^a-z0-9]/g, "");
  }
  function blocks(s) {
    var m = /^\s*(\d{3,5})(?:\s*-\s*(\d{3,5}))?/.exec(String(s || ""));
    if (!m) return null;
    var a = Math.floor(+m[1] / 100) * 100, b = m[2] ? Math.floor(+m[2] / 100) * 100 : a;
    return [Math.min(a, b), Math.max(a, b)];
  }
  function meters(aLat, aLon, bLat, bLon) {
    var dy = (aLat - bLat) * 111000, dx = (aLon - bLon) * 111000 * Math.cos(aLat * Math.PI / 180);
    return Math.sqrt(dx * dx + dy * dy);
  }
  function matchOffice() {
    var used = {};
    S.office.forEach(function (h) {
      // The MyMap masks house numbers ("38XX Utah St"); read XX as 00 for the block.
      var nm = String(h.name || "").replace(/(\d)XX\b/gi, "$100");
      h.key = streetKey(nm); h.blk = blocks(nm); h.rows = [];
    });
    S.rows.forEach(function (r, i) {
      if (r[WARDI] !== WARD) return;
      var k = streetKey(r[LOC]), blk = blocks(r[LOC]);
      var best = null, bestD = 1e9;
      S.office.forEach(function (h) {
        var d = meters(r[LAT], r[LON], h.lat, h.lon), ok = false;
        if (k && k === h.key) {
          if (blk && h.blk) ok = blk[0] <= h.blk[1] && h.blk[0] <= blk[1] && d < 400;
          else ok = d < 150;
        } else ok = d < 35;
        if (ok && d < bestD) { best = h; bestD = d; }
      });
      if (best) { best.rows.push(r); used[i] = true; }
    });
    S.officeUsed = used;
    S.office.forEach(function (h) {
      // An ordinance on file for a hump the office lists as requested or in a bill: it passed.
      var withOrd = h.rows.filter(function (r) { return r[ORDS]; });
      h.cls = h.status;
      if ((h.status === "bill" || h.status === "requested") && withOrd.length) h.cls = "approved";
    });
  }

  // ------------------------------------------------------------------ map

  var map = L.map("map", { preferCanvas: true, minZoom: 11, maxZoom: 19, zoomSnap: 0.25 });
  map.attributionControl.setPrefix(false);
  L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
    maxNativeZoom: 16, maxZoom: 19,
    attribution: "Tiles &copy; Esri | Data: St. Louis Board of Aldermen, &copy; OpenStreetMap contributors"
  }).addTo(map);
  L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}", {
    maxNativeZoom: 16, maxZoom: 19, pane: "overlayPane"
  }).addTo(map);
  map.setView([38.63, -90.24], 12);

  var routes = L.layerGroup().addTo(map);
  var dots = L.layerGroup().addTo(map);
  var wardLayer = null;

  // ---------------------------------------------------------------- popup

  function popupHtml(r) {
    var c = classOf(r);
    var title = r[LOC] || "Speed hump";
    var rows = [];
    if (r[AUTH]) rows.push(["Humps authorized", String(r[AUTH])]);
    if (r[ORDS]) {
      rows.push(["Ordinance", r[ORDS].split(/,\s*/).map(function (o) {
        return '<a href="' + ORD_URL + encodeURIComponent(o) + '" target="_blank" rel="noopener">' + esc(o) + "</a>";
      }).join(", ")]);
    }
    if (r[BBS]) rows.push(["Board bill", esc(r[BBS])]);
    if (r[EFF]) rows.push(["Took effect", esc(fmtDate(r[EFF]))]);
    if (r[SPON] >= 0) rows.push(["Sponsor", esc(S.sponsors[r[SPON]])]);
    if (r[OSMN]) {
      var ids = (r[OSMIDS] || "").split(/\s+/).filter(Boolean);
      rows.push(["On OpenStreetMap", ids.map(function (id, i) {
        var path = id.charAt(0) === "w" ? "way/" + id.slice(1) : "node/" + id;
        return '<a href="' + OSM_URL + path + '" target="_blank" rel="noopener">' + (ids.length > 1 ? "device " + (i + 1) : "view") + "</a>";
      }).join(", ") || (r[OSMN] + " device" + (r[OSMN] === 1 ? "" : "s"))]);
    }
    var source = r[SRC] === 2 ? "In an ordinance and mapped on OpenStreetMap."
      : r[SRC] === 1 ? "Mapped on OpenStreetMap; no ordinance names this block. It may predate the aldermanic program."
      : "From a Board of Aldermen ordinance.";
    return '<div class="pop"><h3>' + esc(title) + "</h3>" +
      '<div class="meta">' + (r[WARDI] ? "Ward " + r[WARDI] : "Outside the ward map") +
      ' · <span class="tag" style="box-shadow:inset 3px 0 0 ' + c.color + '">' + esc(c.label) + "</span></div>" +
      (rows.length ? "<dl>" + rows.map(function (x) { return "<dt>" + x[0] + "</dt><dd>" + x[1] + "</dd>"; }).join("") + "</dl>" : "") +
      '<div class="note">' + source + " " + PRECISION[r[PREC]] + "</div></div>";
  }

  var OFFICE_STATUS = {
    installed: "Installed",
    approved: "Approved; sent for construction",
    bill: "In a speed hump bill before the Board of Aldermen",
    requested: "Requested; petition in progress",
    hold: "On hold"
  };

  function officePopup(h) {
    var c = OFFICE_BY_KEY[h.cls];
    var rows = [["Status", esc(h.cls !== h.status ? "Passed by ordinance" : (OFFICE_STATUS[h.status] || h.status))]];
    if (h.date) rows.push(["Date on file", esc(fmtDate(h.date))]);
    var ords = {}, effs = [];
    (h.ord || []).forEach(function (o) { ords[o] = 1; });
    h.rows.forEach(function (r) {
      if (r[ORDS]) r[ORDS].split(/,\s*/).forEach(function (o) { ords[o] = 1; });
      if (r[EFF]) effs.push(r[EFF]);
    });
    var ordList = Object.keys(ords).sort();
    if (ordList.length) {
      rows.push(["Ordinance", ordList.map(function (o) {
        return '<a href="' + ORD_URL + encodeURIComponent(o) + '" target="_blank" rel="noopener">' + esc(o) + "</a>";
      }).join(", ")]);
    }
    if (h.bb) rows.push(["Board bill", esc(h.bb.join(", "))]);
    if (effs.length) rows.push(["Took effect", esc(fmtDate(effs.sort().slice(-1)[0]))]);
    var note = "From the 6th Ward office's speed hump list.";
    if (h.earlier) note += " Installed during the previous alderperson's term.";
    return '<div class="pop"><h3>' + esc(h.name || "Speed hump") + "</h3>" +
      '<div class="meta">Ward 6 · <span class="tag" style="box-shadow:inset 3px 0 0 ' + c.color + '">' + esc(c.label) + "</span></div>" +
      "<dl>" + rows.map(function (x) { return "<dt>" + x[0] + "</dt><dd>" + x[1] + "</dd>"; }).join("") + "</dl>" +
      '<div class="note">' + note + "</div></div>";
  }

  function officeMode() { return S.scope === "ward" && S.office && S.office.length; }

  function paintOffice(fit) {
    dots.clearLayers();
    routes.clearLayers();
    var counts = {};
    S.routes.forEach(function (line) {
      L.polyline(line, { color: "#fff", weight: 9, opacity: 0.8, interactive: false }).addTo(routes);
      L.polyline(line, { color: ROUTE_COLOR, weight: 5, opacity: 0.85, dashArray: "2 8", lineCap: "round" })
        .bindTooltip("Accessible route: kept clear of new speed humps", { sticky: true }).addTo(routes);
    });
    S.rows.forEach(function (r, i) {
      if (r[WARDI] !== WARD || S.officeUsed[i]) return;
      counts.other = (counts.other || 0) + 1;
      if (!OFFICE_BY_KEY.other.on) return;
      L.circleMarker([r[LAT], r[LON]], {
        radius: 4.5, color: "#fff", weight: 1.5, fillColor: OFFICE_BY_KEY.other.color, fillOpacity: 0.85
      }).bindPopup(function () { return popupHtml(r); }, { maxWidth: 300, autoPanPadding: [20, 60] }).addTo(dots);
    });
    S.office.forEach(function (h) {
      var c = OFFICE_BY_KEY[h.cls] || OFFICE_BY_KEY.installed;
      counts[c.key] = (counts[c.key] || 0) + 1;
      if (!c.on) return;
      L.circleMarker([h.lat, h.lon], c.hollow
        ? { radius: 7, color: c.color, weight: 2.5, dashArray: "3 3", fillColor: "#fff", fillOpacity: 1 }
        : { radius: 7, color: "#fff", weight: 1.5, fillColor: c.color, fillOpacity: 0.95 }
      ).bindPopup(function () { return officePopup(h); }, { maxWidth: 300, autoPanPadding: [20, 60] }).addTo(dots);
    });

    $("title").textContent = "6th Ward Speed Humps";
    var waiting = (counts.bill || 0) + (counts.requested || 0) + (counts.hold || 0);
    $("sub").textContent = (counts.installed || 0) + " installed · " + (counts.approved || 0) + " approved · " +
      waiting + " requested or pending, from the 6th Ward office's list";
    $("legendHead").textContent = "Status";
    $("legendItems").innerHTML = OFFICE_CLASSES.map(function (c) {
      var n = counts[c.key] || 0;
      if (!n) return "";
      return '<button type="button" class="legend-item" data-key="' + c.key + '" aria-pressed="' + c.on + '">' +
        '<span class="sw" style="background:' + (c.hollow ? "#fff;border-color:" + c.color : c.color) + '"></span>' + esc(c.label) +
        '<span class="n">' + n.toLocaleString() + "</span></button>";
    }).join("") + (S.routes.length
      ? '<div class="legend-route"><span class="rt" style="border-color:' + ROUTE_COLOR + '"></span>Accessible route (no new humps)</div>' : "");
    $("legendNote").textContent = "Tap a status to hide or show it. \"Other known humps\" come from city ordinances and OpenStreetMap but aren't on the office's list (many are in Tower Grove Park).";
    if (fit && wardLayer) map.fitBounds(wardLayer.getBounds(), { padding: [16, 16] });
  }

  // --------------------------------------------------------------- render

  function inScope(r) { return S.scope === "city" || r[WARDI] === WARD; }

  function paint(fit) {
    if (officeMode()) return paintOffice(fit);
    routes.clearLayers();
    $("legendHead").textContent = "Year the ordinance took effect";
    $("legendNote").textContent = "Tap a year to hide or show it. Outlined dots are placed approximately.";
    dots.clearLayers();
    var counts = {}, shown = [];
    S.rows.forEach(function (r) {
      if (!inScope(r)) return;
      var c = classOf(r);
      counts[c.key] = (counts[c.key] || 0) + 1;
      if (!c.on) return;
      shown.push(r);
      var approx = r[PREC] >= 2;
      var radius = Math.min(5 + Math.max(r[AUTH], r[OSMN], 1) - 1, 9);
      L.circleMarker([r[LAT], r[LON]], {
        radius: radius,
        color: approx ? c.color : "#ffffff",
        weight: approx ? 2.5 : 1.5,
        fillColor: approx ? "#ffffff" : c.color,
        fillOpacity: approx ? 0.9 : 0.92
      }).bindPopup(function () { return popupHtml(r); }, { maxWidth: 300, autoPanPadding: [20, 60] }).addTo(dots);
    });
    S.shown = shown;

    var total = 0; for (var k in counts) total += counts[k];
    $("title").textContent = S.scope === "city" ? "St. Louis Speed Humps" : "6th Ward Speed Humps";
    $("sub").textContent = total.toLocaleString() + " known speed hump site" + (total === 1 ? "" : "s") +
      (S.scope === "city" ? " citywide" : " in Ward 6") + " · not a complete list";

    $("legendItems").innerHTML = CLASSES.map(function (c) {
      var n = counts[c.key] || 0;
      if (!n) return "";
      return '<button type="button" class="legend-item" data-key="' + c.key + '" aria-pressed="' + c.on + '">' +
        '<span class="sw" style="background:' + c.color + '"></span>' + esc(c.label) +
        '<span class="n">' + n.toLocaleString() + "</span></button>";
    }).join("");

    if (fit) {
      if (S.scope === "ward" && wardLayer) {
        map.fitBounds(wardLayer.getBounds(), { padding: [16, 16] });
      } else {
        var pts = S.rows.map(function (r) { return [r[LAT], r[LON]]; });
        if (pts.length) map.fitBounds(L.latLngBounds(pts), { padding: [16, 16] });
      }
    }
  }

  // --------------------------------------------------------------- events

  Array.prototype.forEach.call(document.querySelectorAll(".seg button"), function (b) {
    b.setAttribute("aria-checked", String(b.getAttribute("data-scope") === S.scope));
    b.addEventListener("click", function () {
      if (S.scope === b.getAttribute("data-scope")) return;
      S.scope = b.getAttribute("data-scope");
      Array.prototype.forEach.call(document.querySelectorAll(".seg button"), function (o) {
        o.setAttribute("aria-checked", String(o === b));
      });
      map.closePopup();
      paint(true);
    });
  });

  $("legendItems").addEventListener("click", function (e) {
    var b = e.target.closest(".legend-item");
    if (!b) return;
    var list = officeMode() ? OFFICE_CLASSES : CLASSES;
    var c = (officeMode() ? OFFICE_BY_KEY : CLASS_BY_KEY)[b.getAttribute("data-key")];
    c.on = !c.on;
    if (!list.some(function (x) { return x.on; })) list.forEach(function (x) { x.on = true; });
    paint(false);
  });

  var legend = $("legend");
  if (window.matchMedia("(max-width: 600px)").matches) {
    legend.classList.add("collapsed");
    $("legendToggle").setAttribute("aria-expanded", "false");
  }
  $("legendToggle").addEventListener("click", function () {
    var collapsed = legend.classList.toggle("collapsed");
    $("legendToggle").setAttribute("aria-expanded", String(!collapsed));
  });

  // -------------------------------------------------------------- loading

  var officeReady = fetch("office.json", { cache: "no-cache" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .catch(function () { return null; });

  fetch("humps.json")
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function (d) { return officeReady.then(function (o) { return [d, o]; }); })
    .then(function (both) {
      var d = both[0], o = both[1];
      S.rows = d.rows;
      S.sponsors = d.sponsors || [];
      if (d.ward6) {
        wardLayer = L.geoJSON(d.ward6, {
          interactive: false,
          style: { color: "#032673", weight: 3, fill: true, fillColor: "#f3db11", fillOpacity: 0.07, dashArray: "8 5" }
        }).addTo(map);
      }
      if (o && o.humps && o.humps.length) {
        S.office = o.humps;
        S.routes = o.routes || [];
        matchOffice();
      }
      paint(true);
    })
    .catch(function () {
      $("sub").textContent = "Could not load the speed hump data. Try again in a minute.";
    });
})();
