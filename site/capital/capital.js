/* Ward capital project map (site/capital/index.html).
 *
 * Reads capital.json, built by mymap.py from the 6th Ward office's Google
 * MyMap. Every MyMap layer (folder) becomes a project type in the legend, so a
 * layer added in the MyMap shows up here on the next rebuild. Project status:
 *   active     the MyMap's green icon/line colour, or "active" in the note
 *   completed  anything else
 *   proposed   a layer named "Requested ..." / "... not approved/proposed"
 * The office's speed humps (../humps/office.json) are an extra type, on at first (?humps=0 hides them).
 *   ?embed=1   drop the title (the RUN! page has its own heading)
 *   ?status=active|completed   open on one status
 */
(function () {
  "use strict";

  var params = new URLSearchParams(location.search);
  if (params.get("embed")) document.body.classList.add("embed");

  var PALETTE = [
    [/traffic|pedestrian|calming|crosswalk|cross walk/i, "#c70f2e"],
    [/sidewalk/i, "#3b6fb6"],
    [/bollard/i, "#8f6c00"],
    [/feature/i, "#2a9d8f"],
    [/request|proposed|not approved/i, "#7d8691"],
    [/misc|repair/i, "#7b3fa0"]
  ];
  var SPARE = ["#0b7a75", "#a0522d", "#5c6bc0", "#d81b60", "#558b2f"];
  var HUMP_COLOR = "#ef7d22";
  var HUMP_LABEL = { installed: "Installed", approved: "Approved, awaiting construction",
    bill: "In a speed hump bill", requested: "Requested", hold: "On hold" };

  var S = { status: ["active", "completed"].indexOf(params.get("status")) >= 0 ? params.get("status") : "all",
            items: [], layers: [], humps: [] };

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
  function tidy(name) {
    name = String(name || "").trim();
    if (name && name === name.toUpperCase()) name = name.charAt(0) + name.slice(1).toLowerCase();
    return name;
  }
  function sentence(s) { s = String(s || "").trim(); return s ? s.charAt(0).toUpperCase() + s.slice(1) : ""; }

  // ------------------------------------------------------------------ map

  var map = L.map("map", { minZoom: 11, maxZoom: 19, zoomSnap: 0.25 });
  map.attributionControl.setPrefix(false);
  L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
    maxNativeZoom: 16, maxZoom: 19,
    attribution: "Tiles &copy; Esri | Data: 6th Ward office"
  }).addTo(map);
  L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}", {
    maxNativeZoom: 16, maxZoom: 19, pane: "overlayPane"
  }).addTo(map);
  map.setView([38.603, -90.252], 14);

  var refLayer = L.featureGroup().addTo(map);
  var lineLayer = L.featureGroup().addTo(map);
  var dotLayer = L.featureGroup().addTo(map);
  var wardBounds = null;

  // ---------------------------------------------------------------- popup

  function popupHtml(it) {
    var L0 = S.layers[it.layer];
    var rows = [];
    if (it.date) rows.push(["Date", esc(fmtDate(it.date))]);
    return '<div class="pop"><h3>' + esc(it.name) + "</h3>" +
      '<div class="meta"><span class="tag" style="box-shadow:inset 3px 0 0 ' + L0.color + '">' + esc(L0.label) + "</span> " +
      '<span class="pill ' + it.status + '">' + (it.status === "proposed" ? "Requested" : it.status) + "</span></div>" +
      (rows.length ? "<dl>" + rows.map(function (x) { return "<dt>" + x[0] + "</dt><dd>" + x[1] + "</dd>"; }).join("") + "</dl>" : "") +
      (it.note ? '<div class="note">' + esc(sentence(it.note)) + "</div>" : "") + "</div>";
  }

  function humpPopup(h) {
    var rows = [["Status", esc(HUMP_LABEL[h.status] || h.status)]];
    if (h.date) rows.push(["Date on file", esc(fmtDate(h.date))]);
    if (h.ord) rows.push(["Ordinance", h.ord.map(function (o) {
      return '<a href="https://www.stlouis-mo.gov/government/city-laws/ordinances/ordinance.cfm?ord=' + o + '" target="_blank" rel="noopener">' + o + "</a>";
    }).join(", ")]);
    return '<div class="pop"><h3>' + esc(h.name) + '</h3><div class="meta"><span class="tag" style="box-shadow:inset 3px 0 0 ' +
      HUMP_COLOR + '">Speed hump</span></div><dl>' +
      rows.map(function (x) { return "<dt>" + x[0] + "</dt><dd>" + x[1] + "</dd>"; }).join("") +
      '</dl><div class="note"><a href="../humps/" target="_blank" rel="noopener">Open the speed hump map</a></div></div>';
  }

  // --------------------------------------------------------------- render

  function wanted(it) {
    if (!S.layers[it.layer].on) return false;
    if (S.status === "all") return true;
    return it.status === S.status;
  }

  function paint() {
    lineLayer.clearLayers();
    dotLayer.clearLayers();
    var counts = {}, shown = 0, active = 0;
    S.items.forEach(function (it) {
      var okStatus = S.status === "all" || it.status === S.status;
      if (okStatus) counts[it.layer] = (counts[it.layer] || 0) + 1;
      if (!wanted(it)) return;
      shown++;
      if (it.status === "active") active++;
      var c = S.layers[it.layer].color;
      var pop = function () { return popupHtml(it); };
      if (it.line) {
        L.polyline(it.line, { color: "#fff", weight: 9, opacity: 0.85, interactive: false }).addTo(lineLayer);
        L.polyline(it.line, {
          color: it.status === "proposed" ? "#7d8691" : c, weight: 5, opacity: 0.95,
          dashArray: it.status === "completed" ? null : "9 7"
        }).bindPopup(pop, { maxWidth: 300 }).addTo(lineLayer);
      } else if (it.point) {
        var style = it.status === "completed"
          ? { radius: 7, color: "#fff", weight: 2, fillColor: c, fillOpacity: 0.95 }
          : it.status === "active"
            ? { radius: 7, color: c, weight: 3.5, fillColor: "#fff", fillOpacity: 1 }
            : { radius: 7, color: "#7d8691", weight: 2.5, dashArray: "3 3", fillColor: "#fff", fillOpacity: 1 };
        L.circleMarker(it.point, style).bindPopup(pop, { maxWidth: 300 }).addTo(dotLayer);
      }
    });

    var humpOn = S.humpLayer && S.humpLayer.on;
    if (humpOn) {
      S.humps.forEach(function (h) {
        L.circleMarker([h.lat, h.lon], {
          radius: 5, color: "#fff", weight: 1.5, fillColor: HUMP_COLOR,
          fillOpacity: h.status === "installed" ? 0.95 : 0.55
        }).bindPopup(function () { return humpPopup(h); }, { maxWidth: 280 }).addTo(dotLayer);
      });
    }

    var total = S.items.length, nActive = S.items.filter(function (i) { return i.status === "active"; }).length;
    $("sub").textContent = S.status === "all"
      ? total + " projects · " + nActive + " active"
      : shown + " " + S.status + " project" + (shown === 1 ? "" : "s");

    var items = S.layers.map(function (L0, i) {
      var n = counts[i] || 0;
      if (!n && S.status !== "all") return "";
      return '<button type="button" class="legend-item" data-layer="' + i + '" aria-pressed="' + L0.on + '">' +
        '<span class="sw" style="background:' + L0.color + '"></span>' + esc(L0.label) +
        '<span class="n">' + n + "</span></button>";
    });
    if (S.humpLayer) {
      items.push('<button type="button" class="legend-item" data-layer="humps" aria-pressed="' + S.humpLayer.on + '">' +
        '<span class="sw" style="background:' + HUMP_COLOR + '"></span>Speed humps' +
        '<span class="n">' + S.humps.length + "</span></button>");
    }
    $("legendItems").innerHTML = items.join("");
  }

  // --------------------------------------------------------------- events

  function syncSeg() {
    Array.prototype.forEach.call(document.querySelectorAll(".seg button"), function (o) {
      o.setAttribute("aria-checked", String(o.getAttribute("data-status") === S.status));
    });
  }
  syncSeg();
  Array.prototype.forEach.call(document.querySelectorAll(".seg button"), function (b) {
    b.addEventListener("click", function () {
      S.status = b.getAttribute("data-status");
      syncSeg();
      map.closePopup();
      paint();
    });
  });

  $("legendItems").addEventListener("click", function (e) {
    var b = e.target.closest(".legend-item");
    if (!b) return;
    var k = b.getAttribute("data-layer");
    var L0 = k === "humps" ? S.humpLayer : S.layers[+k];
    L0.on = !L0.on;
    paint();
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

  function load(url) {
    return fetch(url, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }

  load("capital.json")
    .then(function (d) {
      var spare = 0;
      S.layers = d.layers.map(function (name) {
        var hit = PALETTE.filter(function (p) { return p[0].test(name); })[0];
        var label = /request|not approved|proposed/i.test(name) ? "Requested (not yet approved)" : tidy(name);
        return { label: label, color: hit ? hit[1] : SPARE[spare++ % SPARE.length], on: true };
      });
      S.items = d.items;

      (d.borders || []).forEach(function (b) {
        if (b.ward) {
          L.polyline(b.line, { color: "#032673", weight: 3, dashArray: "8 5", interactive: false }).addTo(refLayer);
        } else {
          L.polyline(b.line, { color: "#a52714", weight: 1.5, opacity: 0.45, interactive: true })
            .bindTooltip(String(b.name || "").replace(/^neighborhood\s*-\s*/i, ""), { sticky: true }).addTo(refLayer);
        }
      });
      if (d.ward) {
        L.geoJSON(d.ward, { interactive: false,
          style: { color: "#032673", weight: 3, fill: true, fillColor: "#f3db11", fillOpacity: 0.07, dashArray: "8 5" } }).addTo(refLayer);
      }
      var wb = refLayer.getBounds();
      if (wb.isValid()) wardBounds = wb;

      if (d.built) {
        var dt = new Date(d.built.replace("Z", ":00Z"));
        $("updated").textContent = "Projects paid for with Ward Capital funds, as tracked by the 6th Ward office. Updated " +
          dt.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) + ".";
      }

      var all = L.featureGroup();
      S.items.forEach(function (it) {
        if (it.point) L.marker(it.point).addTo(all);
        if (it.line) L.polyline(it.line).addTo(all);
      });
      var b = wardBounds || (all.getLayers().length ? all.getBounds() : null);
      if (b) map.fitBounds(b, { padding: [16, 16] });
      paint();
    })
    .catch(function () {
      $("sub").textContent = "Could not load the project data. Try again in a minute.";
    });

  load("../humps/office.json")
    .then(function (d) {
      if (!d.humps || !d.humps.length) return;
      S.humps = d.humps;
      S.humpLayer = { on: params.get("humps") !== "0" };
      if (S.layers.length) paint();
    })
    .catch(function () {});
})();
