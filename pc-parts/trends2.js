/* Trends v2.
 *
 * Reads public/trends2.json, which carries FOUR daily series per model
 * (cheapest / median / average / dearest across every in-stock listing that
 * day) rather than trends.json's single cheapest price. See export_trends_v2.py.
 *
 * Two things in the data shape that the drawing code depends on:
 *   `s.<field>` is run-length encoded [dayIndex, price] -- a price holds until
 *   the next entry. Prices are sticky (only ~5% of daily points are changes),
 *   which is most of why the file is small.
 *   `spans` are runs of consecutive IN-STOCK days. Out-of-stock rows are
 *   dropped at export, so without spans a line would be drawn straight across
 *   a two-month absence as though the price had held.
 */
(function () {
  "use strict";

  var CATS = ["GPU", "CPU", "RAM", "MOBO", "MONITOR"];
  var HUE = { GPU: "#338ced", CPU: "#e76624", RAM: "#00a888", MOBO: "#d28e05", MONITOR: "#e24d8b" };
  var ACCENT = "#00ffcc", INK = "#888", GRID = "#2b2b2b", AXIS = "#555";

  /* The four lines are ordered statistics of ONE quantity, so they share the
     category hue and separate by weight and dash -- not by four hues, which
     would read as four different products. */
  var LINES = [
    { f: "mx", label: "Dearest",  w: 1.4,  o: 0.45, dash: "" },
    { f: "av", label: "Average",  w: 1.6,  o: 0.8,  dash: "5 3" },
    { f: "md", label: "Median",   w: 1.6,  o: 0.8,  dash: "" },
    { f: "mn", label: "Cheapest", w: 2.4,  o: 1,    dash: "" }
  ];

  var SPANS = [
    { id: "1m",  label: "1M",  days: 30 },
    { id: "3m",  label: "3M",  days: 91 },
    { id: "6m",  label: "6M",  days: 182 },
    { id: "ytd", label: "YTD", days: null },
    { id: "1y",  label: "1Y",  days: 365 },
    { id: "max", label: "MAX", days: Infinity }
  ];

  var D = null, AX = [], SEL = null, SHOWN = 60, SPAN = "ytd", tip = null;

  var $ = function (s) { return document.querySelector(s); };
  function peso(n) { return "₱" + Math.round(n).toLocaleString("en-PH"); }
  function num(n) { return Math.round(n).toLocaleString("en-PH"); }
  function pct(n) { return (n > 0 ? "+" : "") + n.toFixed(1) + "%"; }
  function el(n, a) {
    var e = document.createElementNS("http://www.w3.org/2000/svg", n);
    for (var k in a) e.setAttribute(k, a[k]);
    return e;
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function dshort(iso) {
    var d = new Date(iso + "T00:00:00");
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit" });
  }

  /* ---------- series reconstruction ---------- */

  /* Rebuild one field as [[dayIndex, price], ...] segments, one per in-stock
     span, optionally clipped to [lo, hi]. */
  function lineOf(m, field, lo, hi) {
    var steps = m.s[field] || [];
    function at(i) {
      var p = null;
      for (var k = 0; k < steps.length; k++) {
        if (steps[k][0] <= i) p = steps[k][1]; else break;
      }
      return p;
    }
    var out = [];
    for (var s = 0; s < m.spans.length; s++) {
      var start = m.spans[s][0], len = m.spans[s][1], seg = [];
      for (var i = start; i < start + len; i++) {
        if (i < lo || i > hi) continue;
        var v = at(i);
        if (v !== null) seg.push([i, v]);
      }
      if (seg.length) out.push(seg);
    }
    return out;
  }

  /* The window [lo, hi] of day indexes for the current span and model. */
  function windowOf(m) {
    var lastIdx = AX.length - 1;
    var firstIdx = AX.indexOf(m.first);
    var spec = SPANS.filter(function (s) { return s.id === SPAN; })[0] || SPANS[5];
    var lo;
    if (spec.id === "ytd") {
      var jan = AX.indexOf(AX[lastIdx].slice(0, 4) + "-01-01");
      if (jan < 0) {
        // No Jan 1 row (the scrape did not run that night): take the first day
        // of the current year that does exist.
        var yr = AX[lastIdx].slice(0, 4);
        jan = 0;
        for (var i = 0; i < AX.length; i++) { if (AX[i].slice(0, 4) === yr) { jan = i; break; } }
      }
      lo = jan;
    } else if (spec.days === Infinity) {
      lo = 0;
    } else {
      lo = Math.max(0, lastIdx - spec.days);
    }
    return [Math.max(lo, firstIdx), lastIdx];
  }

  /* ---------- list ---------- */

  function entries() {
    return Object.keys(D.models).map(function (k) {
      var m = D.models[k]; m.key = k; return m;
    }).filter(function (m) { return m.cat !== "ACCESSORY"; });
  }

  function stat(m) {
    // Whole-history figures, used for the list columns and sorting.
    if (m._stat) return m._stat;
    var all = lineOf(m, "mn", 0, AX.length - 1).reduce(function (a, s) { return a.concat(s); }, []);
    var mxs = lineOf(m, "mx", 0, AX.length - 1).reduce(function (a, s) { return a.concat(s); }, []);
    var lo = Math.min.apply(null, all.map(function (p) { return p[1]; }));
    var hi = Math.max.apply(null, mxs.map(function (p) { return p[1]; }));
    var w = Math.min(21, all.length);
    var head = all.slice(0, w).map(function (p) { return p[1]; }).sort(function (a, b) { return a - b; });
    var tail = all.slice(-w).map(function (p) { return p[1]; }).sort(function (a, b) { return a - b; });
    var a0 = head[Math.floor(head.length / 2)], b0 = tail[Math.floor(tail.length / 2)];
    m._stat = { min: lo, max: hi, pct: a0 ? (b0 - a0) / a0 * 100 : null,
                spread: lo ? (hi - lo) / lo * 100 : 0 };
    return m._stat;
  }

  function filtered() {
    var q = $("#t2-q").value.trim().toLowerCase();
    var c = $("#t2-cat").value, s = $("#t2-sort").value;
    var a = entries().filter(function (m) {
      if (c && m.cat !== c) return false;
      if (!q) return true;
      return m.key.toLowerCase().indexOf(q) >= 0 ||
             (m.cheapest && m.cheapest.title || "").toLowerCase().indexOf(q) >= 0;
    });
    var by = {
      days: function (x, y) { return y.days - x.days; },
      "pct-up": function (x, y) { return (stat(y).pct || -1e9) - (stat(x).pct || -1e9); },
      "pct-dn": function (x, y) { return (stat(x).pct || 1e9) - (stat(y).pct || 1e9); },
      spread: function (x, y) { return stat(y).spread - stat(x).spread; },
      max: function (x, y) { return stat(y).max - stat(x).max; },
      name: function (x, y) { return x.key.localeCompare(y.key); }
    };
    return a.sort(by[s]);
  }

  function renderList() {
    var a = filtered(), tb = $("#t2-rows"), html = "";
    a.slice(0, SHOWN).forEach(function (m) {
      var st = stat(m);
      html += '<tr data-k="' + esc(m.key) + '" aria-selected="' + (m.key === SEL) + '">' +
        '<td><span class="t2-chip" style="background:' + HUE[m.cat] + '">' + m.cat + "</span> " + esc(m.key) + "</td>" +
        "<td>" + num(st.min) + "</td><td>" + num(st.max) + "</td>" +
        '<td class="' + (st.pct > 1 ? "up" : st.pct < -1 ? "dn" : "") + '">' +
          (st.pct === null ? "&mdash;" : pct(st.pct)) + "</td>" +
        "<td>" + m.days + "</td></tr>";
    });
    if (a.length > SHOWN) {
      html += '<tr><td colspan="5" style="text-align:center;padding:0.6rem">' +
        '<button id="t2-more" class="cat-btn">Show more (' + (a.length - SHOWN) + " left)</button></td></tr>";
    }
    tb.innerHTML = html;
    $("#t2-count").textContent = a.length.toLocaleString() + " models match · showing " +
      Math.min(SHOWN, a.length);
    var more = $("#t2-more");
    if (more) more.onclick = function () { SHOWN += 60; renderList(); };
    // Select WITHOUT re-rendering the list: replacing the row here detaches the
    // node between mousedown and mouseup and the browser never fires click.
    Array.prototype.forEach.call(tb.querySelectorAll("tr[data-k]"), function (tr) {
      tr.onclick = function () {
        SEL = tr.getAttribute("data-k");
        Array.prototype.forEach.call(tb.querySelectorAll("tr[data-k]"), function (x) {
          x.setAttribute("aria-selected", String(x === tr));
        });
        drawDetail(SEL);
      };
    });
  }

  /* ---------- detail ---------- */

  function drawDetail(key) {
    var m = D.models[key], box = $("#t2-detail");
    var win = windowOf(m), lo = win[0], hi = win[1];

    var ep = {};
    LINES.forEach(function (L) {
      var segs = lineOf(m, L.f, lo, hi);
      if (!segs.length) return;
      var last = segs[segs.length - 1];
      ep[L.f] = [segs[0][0][1], last[last.length - 1][1]];
    });
    var firstDay = null, lastDay = null;
    var mnSegs = lineOf(m, "mn", lo, hi);
    if (mnSegs.length) {
      firstDay = AX[mnSegs[0][0][0]];
      var ls = mnSegs[mnSegs.length - 1];
      lastDay = AX[ls[ls.length - 1][0]];
    }
    var hd = ep.mn && ep.mn[0] ? (ep.mn[1] - ep.mn[0]) / ep.mn[0] * 100 : null;
    var st = stat(m);

    var spanBtns = SPANS.map(function (s) {
      var covered = s.days === Infinity || s.id === "ytd" ||
                    (AX.length - 1 - AX.indexOf(m.first)) >= 1;
      return '<button data-span="' + s.id + '" aria-pressed="' + (s.id === SPAN) + '"' +
             (covered ? "" : " disabled") + ">" + s.label + "</button>";
    }).join("");

    var legend = LINES.slice().reverse().map(function (L) {
      return '<span><svg width="20" height="8" style="width:20px;flex:none">' +
        '<line x1="0" y1="4" x2="20" y2="4" stroke="' + HUE[m.cat] + '" stroke-width="' + L.w +
        '" stroke-opacity="' + L.o + '"' + (L.dash ? ' stroke-dasharray="' + L.dash + '"' : "") +
        "/></svg>" + L.label + "</span>";
    }).join("");

    box.innerHTML =
      '<h2><span class="t2-chip" style="background:' + HUE[m.cat] + '">' + m.cat + "</span> " + esc(key) + "</h2>" +
      (hd === null ? "" :
        '<p class="t2-hero"><b class="' + (hd > 1 ? "up" : hd < -1 ? "dn" : "") + '">' + pct(hd) + "</b>" +
        "<span>cheapest price, " + dshort(firstDay) + " → " + dshort(lastDay) + "</span></p>") +
      '<p class="t2-meta">In stock ' + m.days + " of " + AX.length + " days · " +
        m.first + " → " + m.last + " · up to " + m.last_n + " listing" +
        (m.last_n === 1 ? "" : "s") + " on the last day</p>" +
      '<div class="t2-stats">' +
        '<div><div class="k">CHEAPEST EVER</div><div class="n">' + peso(st.min) + "</div></div>" +
        '<div><div class="k">DEAREST EVER</div><div class="n">' + peso(st.max) + "</div></div>" +
        '<div><div class="k">GAP</div><div class="n">' + st.spread.toFixed(0) + "%</div></div>" +
        '<div><div class="k">DAYS</div><div class="n">' + m.days + "</div></div>" +
      "</div>" +
      '<div class="t2-spans">' + spanBtns + "</div>" +
      '<div class="t2-legend">' + legend + "</div>" +
      '<div id="t2-chart"></div>' +
      '<table class="t2-cmp" id="t2-cmp"></table>' +
      '<p class="t2-note" id="t2-cmpnote"></p>' +
      '<div class="t2-links" id="t2-links"></div>';

    Array.prototype.forEach.call(box.querySelectorAll(".t2-spans button"), function (b) {
      b.onclick = function () { SPAN = b.getAttribute("data-span"); drawDetail(key); };
    });

    var rows = LINES.slice().reverse().map(function (L) {
      var e = ep[L.f];
      if (!e) return "";
      var ch = e[0] ? (e[1] - e[0]) / e[0] * 100 : null;
      return "<tr><td>" + L.label + "</td><td>" + peso(e[0]) + "</td><td>" + peso(e[1]) + "</td>" +
        '<td class="' + (ch > 1 ? "up" : ch < -1 ? "dn" : "") + '">' +
        (ch === null ? "&mdash;" : pct(ch)) + "</td></tr>";
    }).join("");
    $("#t2-cmp").innerHTML = firstDay
      ? "<thead><tr><th></th><th>" + dshort(firstDay) + "</th><th>" + dshort(lastDay) +
        "</th><th>Change</th></tr></thead><tbody>" + rows + "</tbody>"
      : "";
    $("#t2-cmpnote").textContent = firstDay
      ? "Point-in-time: the first and last day this model was in stock inside the selected span. " +
        "The Change column in the list uses a three-week median at each end instead, which is " +
        "steadier than a single day and will not match exactly."
      : "Not in stock anywhere during this span.";

    renderLinks(m);
    renderChart(m, lo, hi);
  }

  function renderLinks(m) {
    var box = $("#t2-links");
    function card(kind, o) {
      if (!o) return "";
      var body = '<div class="lk">' + kind + " · " + esc(o.shop) + "</div>" +
        '<div class="lp">' + peso(o.price) + "</div>" +
        '<span class="lt">' + esc(o.title) + "</span>";
      // Not every scraper records a URL for every row, so the card degrades to
      // plain text rather than rendering a link that goes nowhere.
      if (!o.url) return '<div class="t2-link dead">' + body +
        '<span class="lt" style="color:#666">No product link recorded for this row.</span></div>';
      return '<a class="t2-link" href="' + esc(o.url) + '" target="_blank" rel="noopener noreferrer">' +
        body + '<span class="lt ls">Open at ' + esc(o.shop) + " ↗</span></a>";
    }
    box.innerHTML = "<p class=\"t2-note\" style=\"margin:0\">Listings on " + m.last +
      ", the most recent day this model was in stock.</p>" +
      card("Cheapest", m.cheapest) + card("Dearest", m.dearest);
  }

  function renderChart(m, lo, hi) {
    var c = $("#t2-chart");
    c.innerHTML = "";
    var W = c.clientWidth || 520, H = 250, P = { t: 14, r: 16, b: 26, l: 64 };
    var iw = W - P.l - P.r, ih = H - P.t - P.b;
    var span = Math.max(1, hi - lo);

    var peak = 0;
    lineOf(m, "mx", lo, hi).forEach(function (s) {
      s.forEach(function (p) { if (p[1] > peak) peak = p[1]; });
    });
    if (!peak) { c.innerHTML = '<p class="t2-count">No in-stock days in this span.</p>'; return; }
    var top = peak * 1.06;               // base 0, always
    function X(i) { return P.l + (i - lo) / span * iw; }
    function Y(v) { return P.t + (top - v) / top * ih; }

    var svg = el("svg", {
      viewBox: "0 0 " + W + " " + H, height: H, role: "img",
      "aria-label": "Daily cheapest, median, average and dearest in-stock price for " + m.key
    });

    var raw = top / 4, mag = Math.pow(10, Math.floor(Math.log10(raw))), step = mag * 10;
    [1, 2, 2.5, 5, 10].some(function (x) { if (x * mag >= raw) { step = x * mag; return true; } return false; });
    for (var v = 0; v <= top; v += step) {
      svg.appendChild(el("line", { x1: P.l, x2: W - P.r, y1: Y(v), y2: Y(v),
        stroke: v === 0 ? AXIS : GRID, "stroke-width": 1 }));
      var ty = el("text", { x: P.l - 8, y: Y(v) + 4, "text-anchor": "end", fill: INK,
        "font-size": 10.5, "font-family": "Arial, sans-serif" });
      ty.textContent = v >= 1000 ? (v / 1000) + "k" : v;
      svg.appendChild(ty);
    }

    // Roughly six date ticks, whatever the span length.
    var every = Math.max(1, Math.round(span / 6));
    for (var i = lo; i <= hi; i += every) {
      var tx = el("text", { x: X(i), y: H - 7, "text-anchor": "middle", fill: INK,
        "font-size": 10.5, "font-family": "Arial, sans-serif" });
      tx.textContent = new Date(AX[i] + "T00:00:00")
        .toLocaleDateString("en-US", span > 120 ? { month: "short" } : { month: "short", day: "numeric" });
      svg.appendChild(tx);
    }

    // Cheapest-to-dearest band, so the spread reads even where lines crowd.
    var mn = lineOf(m, "mn", lo, hi), mx = lineOf(m, "mx", lo, hi);
    mn.forEach(function (seg, si) {
      var topSeg = mx[si];
      if (!topSeg || seg.length < 2) return;
      var d = "M" + seg.map(function (p) { return X(p[0]).toFixed(1) + "," + Y(p[1]).toFixed(1); }).join("L");
      d += "L" + topSeg.slice().reverse().map(function (p) {
        return X(p[0]).toFixed(1) + "," + Y(p[1]).toFixed(1);
      }).join("L") + "Z";
      svg.appendChild(el("path", { d: d, fill: HUE[m.cat], "fill-opacity": 0.12, stroke: "none" }));
    });

    LINES.forEach(function (L) {
      lineOf(m, L.f, lo, hi).forEach(function (seg) {
        var d = "M";
        seg.forEach(function (p, n) {
          if (n) d += "L" + X(p[0]).toFixed(1) + "," + Y(seg[n - 1][1]).toFixed(1) + "L";
          d += X(p[0]).toFixed(1) + "," + Y(p[1]).toFixed(1);
        });
        var a = { d: d, fill: "none", stroke: HUE[m.cat], "stroke-width": L.w,
                  "stroke-opacity": L.o, "stroke-linejoin": "round", "stroke-linecap": "round" };
        if (L.dash) a["stroke-dasharray"] = L.dash;
        svg.appendChild(el("path", a));
      });
    });

    var byDay = {};
    LINES.forEach(function (L) {
      lineOf(m, L.f, lo, hi).forEach(function (seg) {
        seg.forEach(function (p) { (byDay[p[0]] = byDay[p[0]] || {})[L.f] = p[1]; });
      });
    });
    var idxs = Object.keys(byDay).map(Number).sort(function (a, b) { return a - b; });
    var cross = el("line", { y1: P.t, y2: P.t + ih, stroke: AXIS, "stroke-width": 1, opacity: 0 });
    svg.appendChild(cross);
    svg.appendChild(el("rect", { x: P.l, y: P.t, width: iw, height: ih, fill: "transparent" }));
    svg.addEventListener("pointermove", function (ev) {
      var b = svg.getBoundingClientRect();
      var t = ((ev.clientX - b.left) / b.width * W - P.l) / iw * span + lo;
      var best = null, bd = 1e9;
      idxs.forEach(function (i) { var d = Math.abs(i - t); if (d < bd) { bd = d; best = i; } });
      if (best === null || bd > span / 24 + 2) { tip.style.opacity = 0; cross.setAttribute("opacity", 0); return; }
      cross.setAttribute("x1", X(best)); cross.setAttribute("x2", X(best)); cross.setAttribute("opacity", 1);
      var o = byDay[best];
      tip.innerHTML = "<b>" + new Date(AX[best] + "T00:00:00")
        .toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) + "</b>" +
        LINES.slice().reverse().map(function (L) {
          return o[L.f] == null ? "" :
            '<div class="r"><span>' + L.label + "</span><span>" + peso(o[L.f]) + "</span></div>";
        }).join("");
      tip.style.opacity = 1;
      tip.style.left = Math.min(ev.clientX + 14, window.innerWidth - tip.offsetWidth - 10) + "px";
      tip.style.top = Math.max(10, ev.clientY - tip.offsetHeight - 12) + "px";
    });
    svg.addEventListener("pointerleave", function () {
      tip.style.opacity = 0; cross.setAttribute("opacity", 0);
    });
    c.appendChild(svg);
  }

  /* ---------- boot ---------- */

  function boot(doc) {
    D = doc; AX = D.axis;
    tip = document.createElement("div");
    tip.className = "t2-tip";
    document.body.appendChild(tip);

    var sel = $("#t2-cat");
    CATS.forEach(function (c) {
      var n = entries().filter(function (m) { return m.cat === c; }).length;
      if (!n) return;
      var o = document.createElement("option");
      o.value = c; o.textContent = c + " (" + n + ")";
      sel.appendChild(o);
    });

    // 'input' on the search box only: a 'change' listener there fires on BLUR,
    // so clicking a row would rebuild the list mid-click and swallow the click.
    $("#t2-q").addEventListener("input", function () { SHOWN = 60; renderList(); });
    sel.addEventListener("change", function () { SHOWN = 60; renderList(); });
    $("#t2-sort").addEventListener("change", function () { SHOWN = 60; renderList(); });

    renderList();
    var first = filtered()[0];
    if (first) { SEL = first.key; renderList(); drawDetail(SEL); }

    $("#t2-foot").textContent =
      "Four series a day -- cheapest, median, average and dearest across every " +
      "in-stock listing -- for " +
      Object.keys(D.models).length.toLocaleString() + " models over " + AX.length +
      " days (" + AX[0] + " to " + AX[AX.length - 1] + "). Out-of-stock rows are dropped, " +
      "because a dead listing keeps a stale price for months. Graphics cards are the only " +
      "category with history before 2026. Built " + (D.meta.generated || "").replace("T", " ") + ".";

    var rt;
    window.addEventListener("resize", function () {
      clearTimeout(rt);
      rt = setTimeout(function () { if (SEL) drawDetail(SEL); }, 150);
    });
  }

  fetch("trends2.json")
    .then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    })
    .then(boot)
    .catch(function (e) {
      $("#t2-detail").innerHTML = '<p class="t2-count">Could not load trends2.json: ' +
        esc(e.message) + "</p>";
    });
})();
