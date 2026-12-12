/* Energie-Dashboard – Import und Export nach Energieträger (Reiter „Import/Export“).
   Daten: handel/mix.json (täglich per GitHub Action aus Energy-Charts/ENTSO-E berechnet). */
(function () {
"use strict";
const TZ = "Europe/Berlin", H = 3600000;
const nf0 = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fDate = new Intl.DateTimeFormat("de-DE", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" });
const fDay = new Intl.DateTimeFormat("de-DE", { timeZone: TZ, weekday: "short", day: "2-digit", month: "2-digit" });
const fFull = new Intl.DateTimeFormat("de-DE", { timeZone: TZ, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const fMonLong = new Intl.DateTimeFormat("de-DE", { timeZone: "UTC", month: "long", year: "numeric" });
const css = v => getComputedStyle(document.querySelector(".ed")).getPropertyValue(v).trim();
const $ = id => document.getElementById(id);

const CAT = {
  kern: { n: "Kernenergie", c: "--c-kern" },
  wind: { n: "Wind", c: "--c-wind", ee: true },
  pv: { n: "Photovoltaik", c: "--c-pv", ee: true },
  wasser: { n: "Wasserkraft & sonst. EE", c: "--c-wasser", ee: true },
  bio: { n: "Biomasse", c: "--c-bio", ee: true, dark: true },
  gas: { n: "Erdgas", c: "--c-gas" },
  stein: { n: "Steinkohle", c: "--c-stein" },
  braun: { n: "Braunkohle", c: "--c-braun" },
  sonst: { n: "Speicher, Öl & Sonstige", c: "--c-sonst" },
  unbek: { n: "unbekannt", c: "--c-unbek", dark: true }
};
let M = null, loading = null;

function load() {
  if (!loading) loading = fetch("handel/mix.json?v=" + Math.floor(Date.now() / 600000), { cache: "no-cache" })
    .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(d => (M = d)).catch(e => { loading = null; throw e; });
  return loading;
}

/* ---------- Auswahl je nach Zeitraum ---------- */
function pick(range) {
  const cats = M.cats, nC = cats.length;
  const sum = rows => { const s = new Array(nC).fill(0); rows.forEach(r => r.forEach((v, k) => s[k] += v)); return s; };
  const blk = (b, n) => { const a = Math.max(0, b.keys.length - n); return { keys: b.keys.slice(a), imp: b.imp.slice(a), exp: b.exp.slice(a), a }; };
  let series, label, per, from, to, ctyB;
  if (range === 24 || range === 168) {
    const st = M.stunden, n = Math.min(range, st.t.length), a = st.t.length - n;
    series = { t: st.t.slice(a), imp: st.imp.slice(a).map(r => r.map(v => v / 1000)), exp: st.exp.slice(a).map(r => r.map(v => v / 1000)), res: "hour" };
    per = "hour"; ctyB = blk(M.tage, range === 24 ? 1 : 7);
    label = range === 24 ? "Letzte 24 Stunden" : "Letzte 7 Tage";
  } else if (range === "m3" || range === "y1") {
    const b = blk(M.tage, range === "m3" ? 92 : 366);
    series = { t: b.keys.map(k => Date.parse(k + "T00:00:00+01:00")), imp: b.imp, exp: b.exp, res: "day", keys: b.keys };
    ctyB = b; label = range === "m3" ? "Letzte 3 Monate" : "Letzte 12 Monate";
  } else {
    const b = range === "y5" ? blk(M.monate, 60) : blk(M.monate, 1e9);
    series = { t: b.keys.map(k => Date.parse(k + "-01T00:00:00Z")), imp: b.imp, exp: b.exp, res: "month", keys: b.keys };
    ctyB = b; label = range === "y5" ? "Letzte 5 Jahre" : "Seit 2015";
  }
  const imp = sum(series.imp), exp = sum(series.exp);
  // Länder
  const base = ctyB.keys.length && ctyB.keys[0].length === 7 ? M.monate : M.tage;
  const cty = M.countries.map(n => { const rows = base.cimp[n].slice(ctyB.a, ctyB.a + ctyB.keys.length); const ex = d3.sum(base.cexp[n].slice(ctyB.a, ctyB.a + ctyB.keys.length)); return { n, mix: sum(rows), exp: ex }; });
  cty.forEach(c => c.imp = d3.sum(c.mix));
  const first = ctyB.keys[0], last = ctyB.keys[ctyB.keys.length - 1];
  return { series, imp, exp, cty, label, ctyLabel: (first || "").length === 7 ? fmtMonth(first) + " bis " + fmtMonth(last) : fmtDay(first) + (first === last ? "" : " bis " + fmtDay(last)) };
}
const fmtDay = k => k ? k.slice(8, 10) + "." + k.slice(5, 7) + "." + k.slice(0, 4) : "";
const fmtMonth = k => k ? fMonLong.format(new Date(k + "-01T00:00:00Z")) : "";

/* ---------- Zeichnen ---------- */
function unitOf(total) { return total >= 10000 ? { div: 1000, u: "TWh", f: nf1 } : { div: 1, u: "GWh", f: total >= 100 ? nf0 : nf1 }; }
function mixBar(el, vals, cats) {
  el.textContent = ""; const tot = d3.sum(vals);
  if (!(tot > 0)) { el.innerHTML = '<div style="flex:1;background:var(--wash);color:var(--muted);font-weight:400">kein Fluss in diese Richtung</div>'; return; }
  cats.forEach((k, j) => { const v = vals[j]; if (!(v > 0)) return; const d = document.createElement("div"); d.style.flex = v + " 1 0"; d.style.background = `var(${CAT[k].c})`; if (CAT[k].dark) d.className = "dk";
    const pct = v / tot * 100; d.title = CAT[k].n + ": " + nf0.format(pct) + " %"; el.appendChild(d);
    requestAnimationFrame(() => { const lab = nf0.format(pct) + " %"; if (d.clientWidth > lab.length * 7 + 10) d.textContent = lab; }); });
}
function topList(vals, cats, u) {
  const tot = d3.sum(vals); if (!(tot > 0)) return "";
  return cats.map((k, j) => [k, vals[j]]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([k, v]) => CAT[k].n + " " + nf0.format(v / tot * 100) + " %").join(" · ");
}

function render(range) {
  const P = pick(range), cats = M.cats;
  const tot = Math.max(d3.sum(P.imp), d3.sum(P.exp)), U = unitOf(tot);
  $("mixSub").textContent = P.label + " · geschätzt aus dem Erzeugungsmix des Herkunftslandes";
  [["imp", P.imp, "Import"], ["exp", P.exp, "Export"]].forEach(([id, v, n]) => {
    const s = d3.sum(v);
    $("mix_" + id + "_v").textContent = U.f.format(s / U.div) + " " + U.u;
    mixBar($("mix_" + id + "_bar"), v, cats);
    $("mix_" + id + "_top").textContent = topList(v, cats);
    const ee = d3.sum(cats.map((k, j) => CAT[k].ee ? v[j] : 0)), fo = d3.sum(cats.map((k, j) => ["gas", "stein", "braun"].includes(k) ? v[j] : 0)), ke = v[cats.indexOf("kern")];
    $("mix_" + id + "_grp").textContent = s > 0 ? "Erneuerbar " + nf0.format(ee / s * 100) + " % · fossil " + nf0.format(fo / s * 100) + " % · Kernenergie " + nf0.format(ke / s * 100) + " %" : "";
  });
  const lg = $("mixLegend2"); lg.textContent = "";
  cats.forEach((k, j) => { if (!(P.imp[j] > 0 || P.exp[j] > 0)) return; const sp = document.createElement("span"); const i = document.createElement("i"); i.style.background = `var(${CAT[k].c})`; sp.append(i, document.createTextNode(CAT[k].n)); lg.appendChild(sp); });
  // Tabelle
  const tb = $("mixTable2"); tb.innerHTML = `<tr><th>Energieträger</th><th>Import ${U.u}</th><th>Export ${U.u}</th></tr>`;
  cats.forEach((k, j) => { if (!(P.imp[j] > 0.005 || P.exp[j] > 0.005)) return; const r = tb.insertRow(); r.insertCell().textContent = CAT[k].n; r.insertCell().textContent = U.f.format(P.imp[j] / U.div); r.insertCell().textContent = U.f.format(P.exp[j] / U.div); });
  const r = tb.insertRow(); r.insertCell().textContent = "Summe"; r.insertCell().textContent = U.f.format(d3.sum(P.imp) / U.div); r.insertCell().textContent = U.f.format(d3.sum(P.exp) / U.div);
  drawTime(P, cats);
  drawCountries(P, cats);
  $("mixStand").textContent = "Berechnet am " + fDate.format(new Date(M.stand)) + " · Daten bis " + fmtDay(M.tage.keys[M.tage.keys.length - 1]) + " · Quelle: Energy-Charts (Fraunhofer ISE), Daten von ENTSO-E, CC BY 4.0; eigene Berechnung.";
}

function drawTime(P, cats) {
  const S = P.series, el = $("mixTime"); el.textContent = "";
  const n = S.t.length; if (!n) return;
  const W = el.clientWidth || 340, Hh = W < 500 ? 240 : 280, m = { t: 10, r: 8, b: 26, l: 44 };
  const step = S.res === "hour" ? H : S.res === "day" ? 864e5 : 0;
  const tEnd = S.res === "month" ? Date.parse(nextMonth(S.keys[n - 1]) + "-01T00:00:00Z") : S.t[n - 1] + step;
  const endOf = i => i + 1 < n ? S.t[i + 1] : tEnd;
  // Einheit: Stunden in GW (GWh je Stunde), sonst GWh bzw. TWh je Tag/Monat
  const perHour = S.res === "hour";
  const maxAbs = d3.max(d3.range(n), i => Math.max(d3.sum(S.imp[i]), d3.sum(S.exp[i]))) || 1;
  const twh = !perHour && maxAbs >= 5000, div = twh ? 1000 : 1;
  const unit = perHour ? "GW" : twh ? "TWh" : "GWh";
  $("mixTimeSub").textContent = "Export nach oben, Import nach unten, " + (perHour ? "in GW (Stundenmittel)" : "in " + unit + " je " + (S.res === "day" ? "Tag" : "Monat"));
  const svg = d3.select(el).append("svg").attr("width", W).attr("height", Hh);
  const x = d3.scaleTime().domain([S.t[0], tEnd]).range([m.l, W - m.r]);
  const ymaxE = d3.max(d3.range(n), i => d3.sum(S.exp[i])) / div, ymaxI = d3.max(d3.range(n), i => d3.sum(S.imp[i])) / div;
  const y = d3.scaleLinear().domain([-(ymaxI || 0.01) * 1.05, (ymaxE || 0.01) * 1.05]).nice().range([Hh - m.b, m.t]);
  svg.append("g").attr("class", "grid").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickSize(-(W - m.l - m.r)).tickFormat(""));
  svg.append("g").attr("transform", `translate(${m.l - 6},0)`).call(d3.axisLeft(y).ticks(5).tickSize(0).tickFormat(v => nf0.format(Math.abs(v)))).call(g => g.select("path").remove());
  const span = tEnd - S.t[0];
  let ticks, fmt;
  if (perHour) { const hr = t => +new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(t);
    ticks = S.t.filter(t => span <= 36 * H ? hr(t) % 6 === 0 : hr(t) === 0).map(t => new Date(t));
    fmt = span <= 36 * H ? (t => new Intl.DateTimeFormat("de-DE", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }).format(t)) : (t => fDay.format(t).replace(".,", ",")); if (W < 560 && span > 36 * H) fmt = t => new Intl.DateTimeFormat("de-DE", { timeZone: TZ, day: "2-digit", month: "2-digit" }).format(t); }
  else if (span <= 400 * 864e5) { ticks = x.ticks(d3.timeMonth.every(span > 200 * 864e5 ? (W < 500 ? 3 : 2) : 1)); fmt = t => new Intl.DateTimeFormat("de-DE", { month: "short", ...(t.getMonth() === 0 ? { year: "2-digit" } : {}) }).format(t); }
  else { ticks = x.ticks(d3.timeYear.every(span > 7 * 365 * 864e5 && W < 700 ? 2 : 1)); fmt = t => String(t.getFullYear()); }
  ticks = ticks.filter(t => +t <= S.t[n - 1]);
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${Hh - m.b})`).call(d3.axisBottom(x).tickValues(ticks).tickFormat(fmt).tickSizeOuter(0).tickSize(4));
  const g = svg.append("g");
  const gap = n > 100 ? 0 : 1;
  for (let i = 0; i < n; i++) {
    const x0 = x(S.t[i]) + gap / 2, w = Math.max(0.6, x(endOf(i)) - x(S.t[i]) - gap);
    let up = 0, dn = 0;
    cats.forEach((k, j) => {
      const e = S.exp[i][j] / div, im = S.imp[i][j] / div;
      if (e > 0) { g.append("rect").attr("x", x0).attr("width", w).attr("y", y(up + e)).attr("height", Math.max(0, y(up) - y(up + e))).attr("fill", css(CAT[k].c)); up += e; }
      if (im > 0) { g.append("rect").attr("x", x0).attr("width", w).attr("y", y(dn)).attr("height", Math.max(0, y(dn - im) - y(dn))).attr("fill", css(CAT[k].c)).attr("fill-opacity", 0.85); dn -= im; }
    });
  }
  svg.append("line").attr("class", "base").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y(0)).attr("y2", y(0));
  svg.append("text").attr("x", m.l + 4).attr("y", m.t + 10).text("Export ↑");
  svg.append("text").attr("x", m.l + 4).attr("y", Hh - m.b - 6).text("Import ↓");
  // Tooltip
  const tip = document.createElement("div"); tip.className = "ed-tip"; el.appendChild(tip);
  const dock = W < 560; if (dock) tip.classList.add("dock");
  const cross = svg.append("rect").attr("y", m.t).attr("height", Hh - m.t - m.b).attr("fill", css("--ink")).attr("fill-opacity", 0.08).style("opacity", 0);
  const fill = i => {
    cross.attr("x", x(S.t[i])).attr("width", Math.max(1, x(endOf(i)) - x(S.t[i]))).style("opacity", 1);
    tip.textContent = "";
    const h = document.createElement("div"); h.className = "t";
    h.textContent = (S.res === "hour" ? fFull.format(S.t[i]) + " Uhr" : S.res === "day" ? fDay.format(S.t[i]) + S.keys[i].slice(0, 4) : fmtMonth(S.keys[i])) + " · " + unit;
    tip.appendChild(h);
    const row = (c, v, n, sum) => { const d = document.createElement("div"); d.className = "r" + (sum ? " sum" : ""); const ii = document.createElement("i"); ii.style.background = c; const b = document.createElement("b"); b.textContent = v; const s = document.createElement("span"); s.textContent = n; d.append(ii, b, s); tip.appendChild(d); };
    const fm = v => (perHour || v / div < 100 ? nf1 : nf0).format(v / div);
    const E = d3.sum(S.exp[i]), I = d3.sum(S.imp[i]);
    row(css("--pos"), fm(E), "Export gesamt", true);
    cats.map((k, j) => [k, S.exp[i][j]]).filter(([, v]) => v / (E || 1) >= 0.03).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => row(css(CAT[k].c), fm(v), CAT[k].n));
    row(css("--neg"), fm(I), "Import gesamt", true);
    cats.map((k, j) => [k, S.imp[i][j]]).filter(([, v]) => v / (I || 1) >= 0.03).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => row(css(CAT[k].c), fm(v), CAT[k].n));
    tip.style.opacity = 1;
    if (dock) return;
    const cx = x(S.t[i]); let left = cx + 14; if (left + tip.offsetWidth > W) left = cx - tip.offsetWidth - 14; tip.style.left = Math.max(0, left) + "px"; tip.style.top = m.t + "px";
  };
  svg.append("rect").attr("x", m.l).attr("y", 0).attr("width", W - m.l - m.r).attr("height", Hh).attr("fill", "transparent").style("cursor", "crosshair")
    .on("pointermove pointerdown", ev => { const [px] = d3.pointer(ev); const t = +x.invert(px); let i = d3.bisectRight(S.t, t) - 1; fill(Math.max(0, Math.min(n - 1, i))); })
    .on("pointerleave", () => { if (!dock) tip.style.opacity = 0; cross.style("opacity", 0); });
  if (dock) fill(n - 1);
}
const nextMonth = k => { let [y, m] = k.split("-").map(Number); m++; if (m > 12) { m = 1; y++; } return y + "-" + String(m).padStart(2, "0"); };

function drawCountries(P, cats) {
  const rows = P.cty.filter(c => c.imp > 0.05).sort((a, b) => b.imp - a.imp);
  const tot = d3.sum(rows, r => r.imp); const U = unitOf(tot);
  $("mixCtySub").textContent = P.ctyLabel + ", Import in " + U.u + " und woraus er im Herkunftsland erzeugt wurde";
  const el = $("mixCty"); el.textContent = "";
  if (!rows.length) { el.innerHTML = '<p class="muted">In diesem Zeitraum hat Deutschland keinen Strom importiert.</p>'; return; }
  const W = el.clientWidth || 340, rowH = 30, m = { t: 4, r: 52, b: 4, l: 92 }, Hh = m.t + m.b + rows.length * rowH;
  const svg = d3.select(el).append("svg").attr("width", W).attr("height", Hh);
  const x = d3.scaleLinear().domain([0, d3.max(rows, r => r.imp)]).range([m.l, W - m.r]);
  const tip = document.createElement("div"); tip.className = "ed-tip"; el.appendChild(tip);
  rows.forEach((r, k) => {
    const yy = m.t + k * rowH, by = yy + 7, bh = rowH - 14;
    svg.append("text").attr("x", m.l - 8).attr("y", yy + rowH / 2 + 4).attr("text-anchor", "end").style("fill", css("--ink2")).style("font-size", "12px").text(r.n);
    let acc = 0;
    cats.forEach((c, j) => { const v = r.mix[j]; if (!(v > 0)) return; const x0 = x(acc), x1 = x(acc + v); svg.append("rect").attr("x", x0).attr("y", by).attr("width", Math.max(0, x1 - x0 - (x1 - x0 > 2 ? 1 : 0))).attr("height", bh).attr("fill", css(CAT[c].c)); acc += v; });
    svg.append("text").attr("x", x(r.imp) + 6).attr("y", yy + rowH / 2 + 4).style("fill", css("--ink2")).text(U.f.format(r.imp / U.div));
    svg.append("rect").attr("x", 0).attr("y", yy).attr("width", W).attr("height", rowH).attr("fill", "transparent")
      .on("pointermove pointerdown", ev => { tip.textContent = ""; const h = document.createElement("div"); h.className = "t"; h.textContent = "Import aus " + r.n + " · " + U.f.format(r.imp / U.div) + " " + U.u; tip.appendChild(h);
        cats.map((c, j) => [c, r.mix[j]]).filter(([, v]) => v > 0 && v / r.imp >= 0.01).sort((a, b) => b[1] - a[1]).forEach(([c, v]) => { const d = document.createElement("div"); d.className = "r"; const i = document.createElement("i"); i.style.background = css(CAT[c].c); const b = document.createElement("b"); b.textContent = nf0.format(v / r.imp * 100) + " %"; const s = document.createElement("span"); s.textContent = CAT[c].n; d.append(i, b, s); tip.appendChild(d); });
        tip.style.opacity = 1; const [px] = d3.pointer(ev, el); let left = px + 12; if (left + tip.offsetWidth > W) left = px - tip.offsetWidth - 12; tip.style.left = Math.max(0, left) + "px"; tip.style.top = Math.max(0, yy - 10) + "px"; })
      .on("pointerleave", () => tip.style.opacity = 0);
  });
}

async function show() {
  const range = window.edRange ? window.edRange() : 168;
  if (!M) { $("mixSub").textContent = "Lade …"; try { await load(); } catch (e) { $("mixSub").textContent = "Die Aufschlüsselung ist noch nicht verfügbar (sie wird einmal täglich berechnet)."; return; } }
  if (!M.stunden || !M.stunden.t.length) { if (range === 24 || range === 168) { $("mixSub").textContent = "Die Stundenwerte werden gerade erstmals berechnet. Bitte einen längeren Zeitraum wählen oder später wiederkommen."; return; } }
  render(range);
}
window.HandelsMix = { show };
})();
