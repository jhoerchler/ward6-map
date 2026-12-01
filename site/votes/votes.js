/* Voting record (site/votes/index.html). Reads votes.json (votes.py) and,
   to mark her own bills, ../bills/bills.json (bills.py). */
(function () {
  "use strict";

  var GROUP = { "Aye": "aye", "No": "no", "Absent": "missed", "Did Not Vote": "missed", "Present": "other", "Abstain": "other" };
  var PAGE = 99;      // a multiple of 3: full rows of squares

  var params = new URLSearchParams(location.search);
  var F = {
    vote: params.get("vote") || "all",
    kind: params.get("kind") || "all",
    session: params.get("session") || "",   // none given: the current session (set once the data loads)
    q: params.get("q") || ""
  };
  if (params.get("embed")) document.body.classList.add("embed");
  // Embedded on the ward site: fold the source notes into one "About this data"
  // line so the bottom of the frame isn't a block of small print.
  if (params.get("embed")) (function () {
    var foot = document.querySelector(".foot");
    if (!foot) return;
    var d = document.createElement("details");
    d.className = "about";
    d.innerHTML = "<summary>About this data</summary>";
    Array.prototype.slice.call(foot.children).forEach(function (p) { if (p.id !== "updated") d.appendChild(p); });
    foot.appendChild(d);
  })();
  // ?limit=N: show N votes, then N more for each "Show more" (the site embed uses 6).
  PAGE = Math.max(1, parseInt(params.get("limit"), 10) || PAGE);
  var D = null, ROLE = {}, BY_ID = {}, shown = PAGE, current = [];

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  function fmt(iso) {
    if (!iso) return "";
    var p = iso.split("-");
    return new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }
  function link(href, text) {
    return href ? '<a href="' + esc(href) + '" target="_blank" rel="noopener">' + esc(text) + "</a>" : "";
  }
  var BASE = "https://www.stlouis-mo.gov/government/city-laws/board-bills/";
  function billUrl(id) { return BASE + "boardbill.cfm?bbDetail=true&BBId=" + id; }
  function voteUrl(id) { return BASE + "votes/board-bill.cfm?bbid=" + id; }
  function defaultSession() {
    return D.sessions.indexOf(D.current_session) >= 0 ? D.current_session : (D.sessions[0] || "all");
  }
  function group(v) { return GROUP[v] || "other"; }
  function majority(v) { return v.aye >= v.no ? "Aye" : "No"; }
  function against(v) { return (v.vote === "Aye" || v.vote === "No") && v.aye !== v.no && v.vote !== majority(v); }
  function split(v) { return v.no > 0; }

  // ------------------------------------------------------------- filters

  function matches(v) {
    if (F.vote !== "all" && group(v.vote) !== F.vote) return false;
    if (F.kind === "split" && !split(v)) return false;
    if (F.kind === "against" && !against(v)) return false;
    if (F.kind === "hers" && !ROLE[v.id]) return false;
    if (F.session !== "all" && v.session !== F.session) return false;
    if (F.q) {
      var hay = (v.title + " BB " + v.number + " BB" + v.number).toLowerCase();
      var words = F.q.toLowerCase().split(/\s+/).filter(Boolean);
      for (var i = 0; i < words.length; i++) if (hay.indexOf(words[i]) < 0) return false;
    }
    return true;
  }

  function syncUrl() {
    var p = new URLSearchParams(location.search);
    ["vote", "kind"].forEach(function (k) { if (F[k] === "all") p.delete(k); else p.set(k, F[k]); });
    // The current session is the default, so it stays out of the URL; "all" doesn't.
    if (F.session === defaultSession()) p.delete("session"); else p.set("session", F.session);
    if (F.q) p.set("q", F.q); else p.delete("q");
    var qs = p.toString();
    history.replaceState(null, "", location.pathname + (qs ? "?" + qs : ""));
  }

  // -------------------------------------------------------------- render

  function tally(v) {
    var total = (v.roll && v.roll.length) || (v.aye + v.no) || 1;
    var other = Math.max(0, total - v.aye - v.no);
    var pc = function (n) { return (100 * n / total).toFixed(2) + "%"; };
    return '<div class="tally"><div class="tbar" role="img" aria-label="' + v.aye + " aye, " + v.no + " no" + (other ? ", " + other + " other" : "") + '">' +
      '<span class="a" style="width:' + pc(v.aye) + '"></span><span class="n" style="width:' + pc(v.no) + '"></span><span class="o" style="width:' + pc(other) + '"></span></div>' +
      '<span class="tnum">' + v.aye + "–" + v.no + (other ? ' <span class="x">· ' + other + " not voting</span>" : "") + "</span></div>";
  }

  function rollHtml(v) {
    var me = D.member.ward;
    // The city lists the roll by position; show it in ward order, President last.
    var order = function (r) { return r[0] === "P" ? 99 : +r[0] || 98; };
    var roll = v.roll.slice().sort(function (a, b) { return order(a) - order(b); });
    return '<ul class="rollgrid">' + roll.map(function (r) {
      var mine = r[0] === me;
      return '<li class="' + (mine ? "me" : "") + '"><span><span class="w">' + (r[0] === "P" ? "Pres." : "W" + esc(r[0])) + "</span> " + esc(r[1]) + '</span><span class="p-' + group(r[2]) + '">' + esc(r[2]) + "</span></li>";
    }).join("") + "</ul>";
  }

  function card(v) {
    var g = group(v.vote), role = ROLE[v.id];
    var chips = '<span class="chip vt-' + g + '">' + (g === "missed" ? "Missed: " + esc(v.vote) : esc(v.vote)) + "</span>";
    if (against(v)) chips += '<span class="chip against">Against the majority</span>';
    if (role) chips += '<span class="chip role-' + role + '">' + (role === "sponsor" ? "Her bill" : "Co-sponsored") + "</span>";
    if (v.consent_vote) chips += '<span class="chip consent">Consent vote</span>';
    var cons = "";
    if (v.consent && v.consent.length) {
      var others = v.consent.map(function (id) { var o = BY_ID[id]; return o ? "BB " + o.number : null; }).filter(Boolean);
      var n = v.consent.length;
      cons = '<p class="consent-note">Passed in one roll call with ' + n + " other bill" + (n === 1 ? "" : "s") +
        (others.length ? " (" + esc(others.slice(0, 8).join(", ")) + (others.length > 8 ? ", …" : "") + ")" : "") + ".</p>";
    }
    var roll = v.roll && v.roll.length ? '<details class="roll" data-id="' + esc(v.id) + '"><summary>How every member voted (' + v.roll.length + ")</summary></details>" : "";
    return '<li class="bill vote v-' + g + '">' +
      '<div class="top"><span class="num">BB ' + esc(v.number) + "</span><span>" + esc(v.session) + " session</span>" +
      "<span>Voted " + esc(fmt(v.date)) + "</span>" + chips + "</div>" +
      "<h2>" + link(billUrl(v.id), v.title) + "</h2>" +
      tally(v) + cons +
      '<p class="links">' + link(billUrl(v.id), "Bill page") + link(voteUrl(v.id), "Official vote record") + "</p>" + roll + "</li>";
  }

  // In an iframe (?embed=1), tell the host page how tall the content is so it
  // can size the frame to fit: no inner scrollbar, and "Show more" grows it.
  function reportHeight() {
    if (!document.body.classList.contains("embed") || window.parent === window) return;
    var last = 0;
    var post = function () {
      var h = Math.ceil(document.body.getBoundingClientRect().height);
      if (h !== last) { last = h; window.parent.postMessage({ ward6Embed: true, height: h }, "*"); }
    };
    if (window.ResizeObserver) new ResizeObserver(post).observe(document.body); else setInterval(post, 1000);
    post();
  }

  function render(keepPage) {
    var sel = $("session");
    F.session = D.sessions.indexOf(sel.value) >= 0 ? sel.value : "all";
    F.q = $("q").value.trim();
    if (!keepPage) shown = PAGE;
    current = D.votes.filter(matches);
    var vis = current.slice(0, shown);
    $("list").innerHTML = vis.length ? vis.map(card).join("") : '<li class="empty">No votes match these filters.</li>';
    $("morewrap").hidden = current.length <= shown;
    $("showMore").innerHTML = "Show more <span aria-hidden=\"true\">&#9662;</span> <span class=\"left\">(" + (current.length - shown) + " more)</span>";

    var scope = D.votes.filter(function (v) { return F.session === "all" || v.session === F.session; });
    var when = F.session === "all" ? "all time"
      : F.session === D.current_session ? "this session (" + F.session + ")"
      : "the " + F.session + " session";
    $("count").textContent = current.length + " of " + scope.length + " votes, " + when;

    var n = function (fn) { return scope.filter(fn).length; };
    var total = scope.length || 1;
    var aye = n(function (v) { return v.vote === "Aye"; });
    var no = n(function (v) { return v.vote === "No"; });
    var missed = n(function (v) { return group(v.vote) === "missed"; });
    var pct = function (x) {
      var p = 100 * x / total;
      return '<span class="pct">' + (x > 0 && p < 1 ? "<1" : Math.round(p)) + "%</span>";
    };
    $("stats").innerHTML = [
      ["", scope.length, "", "Final votes"],
      ["aye", aye, pct(aye), "Voted aye"],
      ["", no, pct(no), "Voted no"],
      ["missed", missed, pct(missed), "Missed"]
    ].map(function (s) {
      return '<div class="stat ' + s[0] + '"><span class="n">' + s[1] + s[2] + '</span><span class="l">' + s[3] + "</span></div>";
    }).join("");
    syncUrl();
  }

  function bindSeg(id, key, attr) {
    var btns = document.querySelectorAll("#" + id + " button");
    Array.prototype.forEach.call(btns, function (b) {
      b.setAttribute("aria-checked", String(b.getAttribute(attr) === F[key]));
      b.addEventListener("click", function () {
        F[key] = b.getAttribute(attr);
        Array.prototype.forEach.call(btns, function (o) { o.setAttribute("aria-checked", String(o === b)); });
        render();
      });
    });
  }

  // ---------------------------------------------------------------- init

  var votesP = fetch("votes.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
  var billsP = fetch("../bills/bills.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : { bills: [] }; }).catch(function () { return { bills: [] }; });

  Promise.all([votesP, billsP]).then(function (res) {
    var d = res[0];
    D = d;
    (res[1].bills || []).forEach(function (b) { ROLE[b.id] = b.role; });
    d.votes.forEach(function (v) { BY_ID[v.id] = v; });
    var first = d.sessions[d.sessions.length - 1];
    $("sub").textContent = d.member.title + " · how she voted on every bill that reached a final vote since " + (first ? first.slice(0, 4) : "");
    var sel = $("session");
    sel.innerHTML += d.sessions.map(function (s) {
      return '<option value="' + s + '">' + s + (s === d.current_session ? " (current)" : "") + "</option>";
    }).join("");
    if (F.session !== "all" && d.sessions.indexOf(F.session) < 0) F.session = defaultSession();
    sel.value = F.session;
    sel.addEventListener("change", function () { render(); });
    sel.addEventListener("input", function () { render(); });
    window.addEventListener("pageshow", function () { if (D) render(true); });
    var q = $("q"); q.value = F.q;
    var t; q.addEventListener("input", function () { clearTimeout(t); t = setTimeout(render, 150); });
    bindSeg("voteSeg", "vote", "data-vote");
    bindSeg("kindSeg", "kind", "data-kind");
    $("showMore").addEventListener("click", function () { shown += PAGE; render(true); });
    // Roll calls are built only when opened: 500+ of them would bloat the page.
    $("list").addEventListener("toggle", function (e) {
      var el = e.target;
      if (!el.matches || !el.matches("details.roll")) return;
      // An open roll call needs room: its card spans the whole row.
      el.closest(".vote").classList.toggle("wide", el.open);
      if (!el.open || el.dataset.done) return;
      var v = BY_ID[el.dataset.id];
      if (v) { el.insertAdjacentHTML("beforeend", rollHtml(v)); el.dataset.done = "1"; }
    }, true);
    var built = new Date(d.built);
    $("updated").textContent = "Last checked " + built.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + ".";
    render();
    reportHeight();
  }).catch(function () {
    $("sub").textContent = "Could not load the voting record. Try again in a minute.";
  });
})();
