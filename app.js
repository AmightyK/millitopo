"use strict";
const $ = (id) => document.getElementById(id);
const D = window.SITE_DATA;
const ARROW = [
  "M24 38V11M15 20l9-9 9 9",
  "M31 38V24Q31 18 25 18H13M20 10l-8 8 8 8",
  "M17 38V24Q17 18 23 18H35M28 10l8 8-8 8",
  "M24 38V11M15 20l9-9 9 9",
];
const LANE_ARROW = "M24 38V29M24 24V20M17 18l7-8 7 8";
const CMD_COLOR = ["#2f9e44", "#1f8fe0", "#e2482d"];
const CMD_NAME = {
  en: ["Go straight", "Turn left", "Turn right"],
  vi: ["Đi thẳng", "Rẽ trái", "Rẽ phải"],
};
const DRIVE_CMD_NAME = {
  en: ["Follow lane", "Turn left", "Turn right", "Go straight"],
  vi: ["Bám làn", "Rẽ trái", "Rẽ phải", "Đi thẳng"],
};
const DRIVE_COLORS = ["#5d7486", "#1f8fe0", "#e2482d", "#2f9e44"];
const BRIGHT_COLORS = ["#aab4b9", "#28aaff", "#ff5a3c", "#50dc50"];

let LANG = localStorage.getItem("millitopo_lang") === "vi" ? "vi" : "en";
const t = (v) => (v && typeof v === "object" ? v[LANG] ?? v.en : v);
const tr = (k) => (window.I18N[LANG] && window.I18N[LANG][k]) || window.I18N.en[k] || k;
const listeners = [];
const onLang = (fn) => listeners.push(fn);

function choose(box, items, pick, initIdx = 0) {
  const buttons = items.map((item, k) => {
    const b = document.createElement("button");
    b.type = "button";
    if (Array.isArray(item)) b.append(...item);
    else if (item instanceof Node) b.append(item);
    else b.textContent = item;
    b.onclick = () => select(k);
    return b;
  });
  const select = (k) => {
    buttons.forEach((b, n) => b.setAttribute("aria-pressed", n === k));
    pick(k);
  };
  box.replaceChildren(...buttons);
  select(initIdx);
}

function setSign(box, arrow, word, color) {
  box.style.setProperty("--c", color);
  box.querySelector("path").setAttribute("d", arrow);
  box.querySelector("b").textContent = word;
}

function applyI18n() {
  document.documentElement.lang = LANG;
  document.title = tr("meta.title");
  $("lang-en").setAttribute("aria-pressed", LANG === "en");
  $("lang-vi").setAttribute("aria-pressed", LANG === "vi");
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    el.textContent = tr(el.getAttribute("data-i18n"));
  });
  listeners.forEach((fn) => fn());
}

$("lang-en").onclick = () => { LANG = "en"; localStorage.setItem("millitopo_lang", "en"); applyI18n(); };
$("lang-vi").onclick = () => { LANG = "vi"; localStorage.setItem("millitopo_lang", "vi"); applyI18n(); };

/* 1. Hero drag-to-compare wipe */
{
  const box = $("wipe"), at = $("wipe-at"), [place, title, text] = $("wipe-told").children;
  const move = () => box.style.setProperty("--at", at.value + "%");
  at.oninput = move;
  let gIdx = 0, sIdx = 0;

  function showScene() {
    const g = D.wipeGroups[gIdx], s = g.scenes[sIdx];
    const [live, map] = box.querySelectorAll("img");
    live.src = s.live; live.alt = `${t(g.place)}, ${t(s.when)}`;
    map.src = s.map; map.alt = `${t(g.place)}, ${t(s.mapWhen)}`;
    place.textContent = t(g.place);
    title.textContent = LANG === "vi"
      ? `Xe nhận diện lại địa điểm này ${t(s.when)}`
      : `The car recognizes this place ${t(s.when)}`;
    const gpsNote = s.rankNote
      ? t(s.rankNote)
      : s.phoneGps
        ? (LANG === "vi" ? `khoảng ${s.errorM.toFixed(1)} m so với GPS điện thoại` : `about ${s.errorM.toFixed(1)} m from its phone GPS position`)
        : (LANG === "vi" ? `chỉ lệch ${s.errorM.toFixed(1)} m so với vị trí thực` : `${s.errorM.toFixed(1)} m from its true position`);
    text.textContent = LANG === "vi"
      ? `Ảnh bên trái được đối chiếu với bản đồ ghi ${t(s.mapWhen)}, ${gpsNote}`
      : `It took the photo on the left and found the same place in a map recorded ${t(s.mapWhen)}, ${gpsNote}`;
    at.value = 50; move();
  }

  function renderWipe() {
    choose($("wipe-groups"), D.wipeGroups.map((g) => {
      const sm = document.createElement("small"); sm.textContent = t(g.small);
      return [t(g.title), sm];
    }), (k) => {
      if (k !== gIdx) sIdx = 0;
      gIdx = k;
      const g = D.wipeGroups[gIdx];
      choose($("wipe-tabs"), g.scenes.map((s) => {
        const thumb = document.createElement("span"), b = document.createElement("b");
        thumb.className = "half";
        ["live", "map"].forEach((key) => { const i = new Image(); i.src = s[key].replace(".webp", "_s.webp"); i.alt = ""; thumb.append(i); });
        b.textContent = t(s.name);
        return [thumb, b];
      }), (j) => { sIdx = j; showScene(); }, sIdx);
    }, gIdx);
  }
  renderWipe();
  onLang(renderWipe);
}

/* 2. Teach-then-repeat route player (Leaflet for HCMC, SVG for Toronto/Ithaca) */
{
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const go = $("ride-go"), bar = $("ride-at"), way = $("way");
  const svgNode = (tag, attrs) => { const e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };

  const map = L.map("map", { scrollWheelZoom: false, zoomControl: false, zoomSnap: 0.25 });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; OpenStreetMap contributors" }).addTo(map);
  map.attributionControl.setPrefix("");
  const drawn = L.layerGroup().addTo(map), dots = L.layerGroup().addTo(map);
  const car = L.marker([0, 0], { interactive: false, icon: L.divIcon({ className: "", iconSize: [22, 22], html: '<div class="pin"></div>' }) });

  let rIdx = 0, first = 0, last = 0, cur = 0, timer = 0, seen = false, spots, dot, rSize = 1;

  function drawPieces(line, cmds, draw) {
    if (!cmds || cmds.length !== line.length) {
      draw(line, "#0f5bff");
      return;
    }
    for (let a = 0, b; a < line.length - 1; a = b) {
      for (b = a + 1; b < line.length - 1 && cmds[b] === cmds[a];) b++;
      draw(line.slice(a, b + 1), CMD_COLOR[cmds[a]] || "#0f5bff");
    }
  }

  function drawRoute() {
    const r = D.routes[rIdx];
    $("map").hidden = !r.geo; way.toggleAttribute("hidden", !!r.geo);
    drawn.clearLayers(); dots.clearLayers(); car.remove();
    if (r.geo) {
      map.invalidateSize();
      L.polyline(r.line, { color: "#fff", weight: 11 }).addTo(drawn);
      drawPieces(r.line, r.lineCmd, (seg, color) => L.polyline(seg, { color, weight: 5 }).addTo(drawn));
      map.fitBounds(L.latLngBounds(r.line), { padding: [18, 18], animate: false });
      return;
    }
    const xs = r.line.map((q) => q[0]), ys = r.line.map((q) => -q[1]);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
    const size = Math.max(w, h * 1.4, 60), pad = size * 0.1;
    way.setAttribute("viewBox", `${Math.min(...xs) - pad} ${Math.min(...ys) - pad} ${w + 2 * pad} ${h + 2 * pad}`);
    const wide = size / 60; rSize = size / 72;
    const dStr = (pts) => "M" + pts.map(([x, y]) => `${x} ${-y}`).join("L");
    spots = svgNode("g", {}); dot = svgNode("circle", { r: size / 30, fill: "#0b2f4a", stroke: "#fff", "stroke-width": size / 105 });
    way.replaceChildren(svgNode("path", { d: dStr(r.line), stroke: "#fff", "stroke-width": wide * 2.5 }));
    drawPieces(r.line, r.lineCmd, (seg, color) => {
      way.append(svgNode("path", { d: dStr(seg), stroke: color, "stroke-width": wide * 1.15 }));
    });
    way.append(spots, dot);
  }

  function mark(pt, n) {
    const r = D.routes[rIdx], shown = n < first ? n + 1 : 0;
    if (r.geo) {
      car.setLatLng(pt).addTo(map);
      if (!shown) return;
      while (dots.getLayers().length > shown) dots.removeLayer(dots.getLayers().at(-1));
      for (let k = dots.getLayers().length; k < shown; k++) {
        const col = CMD_COLOR[(r.storedCmd && r.storedCmd[k]) || 0] || "#2f9e44";
        L.circleMarker(r.stored[k], { radius: 4, weight: 0.8, color: "#fff", fillOpacity: 1, fillColor: col, interactive: false }).addTo(dots);
      }
      return;
    }
    dot.setAttribute("cx", pt[0]); dot.setAttribute("cy", -pt[1]);
    if (!shown) return;
    while (spots.childElementCount > shown) spots.lastChild.remove();
    for (let k = spots.childElementCount; k < shown; k++) {
      const [a, b] = r.stored[k];
      const col = CMD_COLOR[(r.storedCmd && r.storedCmd[k]) || 0] || "#2f9e44";
      spots.append(svgNode("circle", { cx: a, cy: -b, r: rSize, fill: col, stroke: "#fff", "stroke-width": rSize / 3 }));
    }
  }

  function updateBtn() { go.textContent = timer ? tr("city.pause") : cur >= last ? tr("city.replay") : tr("city.play"); }
  function stop() { clearTimeout(timer); timer = 0; updateBtn(); }

  function show(n) {
    const r = D.routes[rIdx];
    cur = Math.max(0, Math.min(last, n));
    bar.value = cur;
    const learn = cur < first, k = cur - first;
    const s = r.steps[learn ? Math.min(r.steps.length - 1, Math.floor(cur * r.steps.length / Math.max(1, first))) : k];
    const cmdVal = learn ? ((r.storedCmd && r.storedCmd[cur]) || 0) : s.cmd;
    $("ride-live").src = learn ? (s.t || s.m) : s.q;
    $("ride-tag").textContent = learn ? tr("city.tag_first") : `${tr("city.tag_later")}, ${t(r.small)}`;
    $("ride-was").classList.toggle("wait", learn);
    $("ride-cnt").textContent = String(cur + 1);
    setSign($("ride-sign"), ARROW[cmdVal], CMD_NAME[LANG][cmdVal], CMD_COLOR[cmdVal]);
    if (!learn) {
      $("ride-map").src = s.m;
      const ok = $("ride-ok");
      const errTxt = s.err == null ? "—" : `${s.err.toFixed(1)} m`;
      const cmdMatch = s.wanted == null || s.cmd === s.wanted;
      if (!s.ok) {
        ok.textContent = `${tr("city.no")} (${errTxt})`;
        ok.className = "no";
      } else if (!cmdMatch) {
        ok.textContent = `${tr("city.ok_wrong_cmd")} (${errTxt})`;
        ok.className = "no";
      } else {
        ok.textContent = `${tr("city.ok")} (${errTxt})`;
        ok.className = "";
      }
      for (let a = 1; a <= 4; a++) {
        if (k + a < r.steps.length) {
          new Image().src = r.steps[k + a].q;
          new Image().src = r.steps[k + a].m;
        }
      }
    }
    mark(learn ? r.stored[cur] : s.est, cur);
    updateBtn();
  }

  function tick() {
    if (cur >= last) return stop();
    const stride = Math.max(2, Math.ceil(first / 45));
    show(cur < first ? Math.min(cur + stride, first) : cur + 1);
    timer = setTimeout(tick, cur < first ? 75 : (rIdx < 2 ? 190 : 250));
  }
  function play() { if (cur >= last) show(0); timer = setTimeout(tick, 90); updateBtn(); }

  function renderPlaces() {
    choose($("places"), D.routes.map((r) => {
      const i = new Image(), sp = document.createElement("span"), sm = document.createElement("small");
      i.src = r.steps[Math.floor(r.steps.length * 0.25)].q; i.alt = "";
      sm.textContent = t(r.small); sp.append(t(r.title), sm);
      return [i, sp];
    }), (k) => {
      stop();
      const changed = k !== rIdx;
      rIdx = k;
      const r = D.routes[rIdx];
      first = r.stored.length; last = first + r.steps.length - 1; bar.max = last;
      if (changed || cur === 0) cur = first; // open straight on live recognition; Play replays teach->repeat!
      $("ride-says").textContent = t(r.summary);
      drawRoute();
      show(cur);
      if (seen && !still && changed) play();
    }, rIdx);
  }
  go.onclick = () => (timer ? stop() : play());
  bar.oninput = () => { stop(); show(+bar.value); };
  new ResizeObserver(() => { if (D.routes[rIdx].geo) map.invalidateSize(); }).observe($("map"));
  new IntersectionObserver(([e]) => {
    if (e.isIntersecting && !seen) { seen = true; if (!still && !timer) play(); }
    else if (!e.isIntersecting && timer) stop();
  }, { threshold: 0.4 }).observe(document.querySelector(".ride"));
  renderPlaces();
  onLang(() => { renderPlaces(); show(cur); });
}

/* 3. Closed-loop junction 3-command + pure HUD-free simulator chain */
{
  const [under, line] = $("ask-path").children;
  const ORDER_KEYS = [[1, 1, "#28aaff"], [3, 0, "#50dc50"], [2, 2, "#ff5a3c"]];
  let cmdIdx = 0;

  function renderOrders() {
    choose($("orders"), ORDER_KEYS.map(([aIdx, nameIdx]) => {
      const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      const q = document.createElementNS("http://www.w3.org/2000/svg", "path");
      s.setAttribute("viewBox", "0 0 48 48"); q.setAttribute("d", ARROW[aIdx]); s.append(q);
      return [s, CMD_NAME[LANG][nameIdx]];
    }), (k) => {
      cmdIdx = k;
      const [aIdx, nameIdx, color] = ORDER_KEYS[k];
      const pts = D.junction.paths[String(aIdx)];
      const d = "M" + pts.map(([x, y]) => `${(x * 960).toFixed(1)} ${(y * 540).toFixed(1)}`).join("L");
      under.setAttribute("d", d); line.setAttribute("d", d); line.setAttribute("stroke", color);
      $("orders").style.setProperty("--c", color); $("arch").style.setProperty("--c", color);
      $("arch-icon").setAttribute("d", ARROW[aIdx]);
      $("arch-word").textContent = CMD_NAME[LANG][nameIdx];
      $("arch-path").setAttribute("d", d);
      for (const e of [under, line]) {
        const len = e.getTotalLength();
        e.style.transition = "none"; e.style.strokeDasharray = len; e.style.strokeDashoffset = len;
        e.getBoundingClientRect(); e.style.transition = "stroke-dashoffset .6s ease-out"; e.style.strokeDashoffset = 0;
      }
    }, cmdIdx);
  }
  renderOrders();
  onLang(renderOrders);

  /* Synchronized pure-camera simulator replay */
  const film = $("film"), playBtn = $("play"), plan = $("plan");
  const cam = $("cam").getContext("2d"), ref = $("ref").getContext("2d");
  const ns = (tag, a) => { const e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const k in a) e.setAttribute(k, a[k]); return e; };
  let dIdx = 0, d, dot, held = matchMedia("(prefers-reduced-motion: reduce)").matches;

  function drawFrame() {
    if (film.readyState < 2) return;
    const vw = film.videoWidth, vh = film.videoHeight;
    // Video layout: 768x432 (2/3 width) live HD cam w/ steering ribbon on left, 384x216 (1/3 width) day ref on top-right
    cam.drawImage(film, 0, 0, vw * (768 / 1152), vh, 0, 0, 768, 432);
    ref.drawImage(film, vw * (768 / 1152), 0, vw * (384 / 1152), vh * 0.5, 0, 0, 384, 216);
  }
  function showTick(k) {
    const idx = Math.max(0, Math.min(d.pos.length - 1, k));
    const c = d.cmd[idx];
    setSign($("sign"), c ? ARROW[c] : LANE_ARROW, DRIVE_CMD_NAME[LANG][c], DRIVE_COLORS[c]);
    const [x, y] = d.pos[idx];
    dot.setAttribute("cx", x); dot.setAttribute("cy", y);
  }
  function loop() { showTick(Math.round(film.currentTime * d.fps)); drawFrame(); if (!film.paused && !film.ended) requestAnimationFrame(loop); }

  function loadDrive(k) {
    dIdx = k; d = D.drives[k];
    film.src = d.video;
    const xs = d.line.map((p) => p[0]), ys = d.line.map((p) => p[1]);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
    const pad = Math.max(w, h, 20) * 0.14;
    plan.setAttribute("viewBox", `${Math.min(...xs) - pad} ${Math.min(...ys) - pad} ${w + 2 * pad} ${h + 2 * pad}`);
    const sw = Math.max(w, h, 20) / 22;
    const pStr = (a, b) => "M" + d.line.slice(a, b).map(([x, y]) => `${x} ${y}`).join("L");
    dot = ns("circle", { r: sw * 1.15, fill: "#ffd23c", stroke: "#fff", "stroke-width": sw * 0.35 });
    plan.replaceChildren(
      ns("path", { class: "r", d: pStr(0, d.line.length), "stroke-width": sw * 1.15 }),
      ...d.junc.map((j) => ns("path", { class: "j", stroke: BRIGHT_COLORS[j.c], d: pStr(j.a, j.b + 1), "stroke-width": sw * 0.72 })),
      dot,
    );
    const b1 = document.createElement("b");
    const turnsTxt = (d.turnsTotal != null && d.turnsTotal > 0)
      ? ` • ${d.turnsCorrect}/${d.turnsTotal} ${LANG === "vi" ? "ngã rẽ" : "turns"}`
      : "";
    b1.textContent = `${d.km.toFixed(2)} km${turnsTxt} • ${d.collisions} ${LANG === "vi" ? "va chạm" : "collisions"} • ${LANG === "vi" ? "đích cách" : "goal"} ${d.goalErrM.toFixed(1)} m`;
    $("drive-says").replaceChildren(b1, t(d.summary));
    showTick(0);
    if (!held) film.play().catch(() => {});
  }
  film.onloadeddata = film.onseeked = () => { drawFrame(); showTick(Math.round(film.currentTime * d.fps)); };
  film.onplay = () => { playBtn.textContent = tr("chain.pause"); loop(); };
  film.onpause = film.onended = () => { playBtn.textContent = tr("chain.play"); };
  playBtn.onclick = () => { held = !film.paused; if (held) film.pause(); else film.play(); };
  new IntersectionObserver(([e]) => { if (!e.isIntersecting) film.pause(); else if (!held) film.play().catch(() => {}); }, { threshold: 0.35 }).observe(document.querySelector(".chain"));

  function renderDriveTabs() {
    choose($("drive-tabs"), D.drives.map((x) => t(x.title)), loadDrive, dIdx);
    playBtn.textContent = film.paused ? tr("chain.play") : tr("chain.pause");
  }
  renderDriveTabs();
  onLang(renderDriveTabs);
}

/* 4. Multi-method duel (2 hero cards + 4 baselines) + 10/20 Hz CPU toggle */
{
  const vs = D.versus, box = $("versus"), at = $("versus-at"), go = $("versus-go");
  const cells = vs.photoNames.map((name, m) => {
    const f = document.createElement("figure"), img = new Image(), c = document.createElement("figcaption"), sp = document.createElement("span");
    c.append(name, sp); f.append(img, c);
    box.append(f);
    return { f, img, sp, kind: m === 0 ? "ours" : "" };
  });
  let bIdx = 0, mode = "rt10", fIdx = 0, timer = 0;

  function showFrame() {
    const b = vs.benchmarks[bIdx];
    fIdx = Math.max(0, Math.min(b.frames.length - 1, fIdx));
    at.value = fIdx;
    const fr = b.frames[fIdx];
    $("versus-live").src = fr.q;
    cells.forEach(({ f, img, sp, kind }, m) => {
      const off = fr.off[m], right = off <= b.nearM;
      img.src = fr.maps[m]; img.alt = `${vs.photoNames[m]}, ${off.toFixed(1)} m`;
      f.className = right ? kind : `${kind} no`.trim();
      sp.textContent = off < 1000 ? `${off.toFixed(1)} m ${LANG === "vi" ? "lệch" : "away"}` : `${(off / 1000).toFixed(1)} km ${LANG === "vi" ? "lệch" : "away"}`;
    });
  }

  function renderBars() {
    const b = vs.benchmarks[bIdx];
    const scores = b.scores[mode], procs = b.procPct[mode];
    const mLabel = mode === "offline" ? tr("vs.m_off") : mode === "rt10" ? tr("vs.m_10") : tr("vs.m_20");
    $("versus-over").textContent = `${t(b.benchLabel)} — ${mLabel}`;
    $("versus-says").textContent = t(b.says);
    $("versus-bars").innerHTML = vs.methods.map((m, i) => {
      const v = scores[i], drop = !m.us && mode !== "offline" && procs[i] < 80 && (b.id === "ithaca" || v < b.scores.offline[i] - 5);
      const extra = mode !== "offline" && procs[i] < 99 ? ` (${procs[i].toFixed(0)}%)` : "";
      return `<span class="${m.us ? "us" : ""}">${m.name}</span><i class="${drop ? "drop" : ""}" style="--k:${Math.max(0.015, v / 100)}"><b>${v.toFixed(1)}%${extra}</b></i>`;
    }).join("");
  }

  function stop() { clearInterval(timer); timer = 0; go.textContent = tr("vs.play"); }
  function run() {
    stop();
    timer = setInterval(() => { fIdx = (fIdx + 1) % vs.benchmarks[bIdx].frames.length; showFrame(); }, 2300);
    go.textContent = tr("vs.pause");
  }
  go.onclick = () => (timer ? stop() : run());
  at.oninput = () => { stop(); fIdx = +at.value; showFrame(); };

  function renderVs() {
    choose($("versus-tabs"), vs.benchmarks.map((b) => t(b.title)), (k) => {
      if (k !== bIdx) fIdx = 0;
      bIdx = k; at.max = vs.benchmarks[bIdx].frames.length - 1;
      showFrame(); renderBars();
    }, bIdx);
    const mKeys = ["offline", "rt10", "rt20"];
    choose($("versus-modes"), [tr("vs.m_off"), tr("vs.m_10"), tr("vs.m_20")], (k) => {
      mode = mKeys[k]; renderBars();
    }, mKeys.indexOf(mode));
    go.textContent = timer ? tr("vs.pause") : tr("vs.play");
  }
  renderVs();
  onLang(renderVs);
}

/* 4B. Real 10 Hz Event-Triggered MilliTopo-FS timeline + Label-Free Margin Guard */
{
  const fs = D.fastSlow;
  if (fs && fs.tabs && fs.tabs.length) {
    let tIdx = 0, rIdx = 0;

    function renderRescueCard() {
      const tab = fs.tabs[tIdx];
      const rec = tab.rescues[rIdx] || tab.rescues[0];
      if (!rec) return;
      const num = rIdx + 1;
      $("fs-r-title").textContent = LANG === "vi"
        ? `Cứu hộ #${num} · km ${rec.km.toFixed(1)}`
        : `Rescue #${num} · km ${rec.km.toFixed(1)}`;
      const befTxt = rec.errBefore >= 900
        ? (LANG === "vi" ? "mất vị trí" : "lost")
        : `${rec.errBefore.toFixed(0)} m`;
      $("fs-r-stat").textContent = `u_t = ${rec.u.toFixed(1)} · ${befTxt} → ${rec.errAfter.toFixed(1)} m`;
      $("fs-r-live").src = rec.liveImg;
      $("fs-r-map").src = rec.mapImg;
      $("fs-bench-note").textContent = t(tab.benchNote);
    }

    function renderFsSvg() {
      const tab = fs.tabs[tIdx];
      const n = tab.u.length;
      const x0 = 54, x1 = 740, w = x1 - x0;
      const uTop = 26, uBot = 120, uMax = 9.5;
      const eTop = 166, eBot = 266, eMax = 90.0;
      const px = (i) => x0 + (i / Math.max(1, n - 1)) * w;
      const pyU = (v) => uBot - (Math.min(uMax, Math.max(0, v)) / uMax) * (uBot - uTop);
      const pyE = (v) => eBot - (Math.min(eMax, Math.max(0, v)) / eMax) * (eBot - eTop);

      const uPath = "M" + tab.u.map((v, i) => `${px(i).toFixed(1)} ${pyU(v).toFixed(1)}`).join("L");
      const efPath = "M" + tab.errFast.map((v, i) => `${px(i).toFixed(1)} ${pyE(v).toFixed(1)}`).join("L");
      const efsPath = "M" + tab.errFS.map((v, i) => `${px(i).toFixed(1)} ${pyE(v).toFixed(1)}`).join("L");
      const yTau = pyU(tab.tau).toFixed(1);
      const y5 = pyE(5.0).toFixed(1);

      const trigTicks = tab.trigBins.map((b) => {
        const bx = px(b).toFixed(1);
        return `<line x1="${bx}" y1="${uTop}" x2="${bx}" y2="${uBot}" stroke="#f59e0b" stroke-width="1.3" opacity=".55"/>`;
      }).join("");

      const activeRec = tab.rescues[rIdx] || tab.rescues[0];
      const activeX = activeRec ? px(activeRec.bin).toFixed(1) : x0;
      const pins = tab.rescues.map((r, k) => {
        const cx = px(r.bin).toFixed(1), cy = Math.max(uTop + 10, pyU(r.u) - 2).toFixed(1);
        return `<g class="fs-pin ${k === rIdx ? "on" : ""}" data-r="${k}"><circle cx="${cx}" cy="${cy}" r="10"/><text x="${cx}" y="${(+cy + 3.8).toFixed(1)}">${k + 1}</text></g>`;
      }).join("");

      const lblU = LANG === "vi" ? "Độ bất định u_t (lõi nhanh)" : "Belief uncertainty u_t (fast core)";
      const lblE = LANG === "vi" ? "Sai số vị trí ở 10 Hz CPU (m)" : "Position error at 10 Hz CPU (m)";
      const lblFast = LANG === "vi" ? "Chỉ lõi nhanh" : "Fast core alone";
      const lblFS = "MilliTopo-FS";
      const lblTau = `Val-p95 = ${tab.tau.toFixed(2)}`;
      const lbl5m = LANG === "vi" ? "vùng <5 m" : "<5 m zone";

      $("fs-svg").innerHTML =
        `<text class="fs-lbl" x="${x0}" y="15">${lblU}</text>` +
        `<text x="${x1}" y="15" text-anchor="end" style="fill:#e4202c;font-size:11.5px;font-weight:700">--- ${lblTau}</text>` +
        `<rect x="${x0}" y="${uTop}" width="${w}" height="${uBot - uTop}" fill="#f8fbff" stroke="#d5e0ea" rx="4"/>` +
        trigTicks +
        `<line x1="${x0}" y1="${yTau}" x2="${x1}" y2="${yTau}" stroke="#e4202c" stroke-width="1.4" stroke-dasharray="5 4"/>` +
        `<path d="${uPath}" fill="none" stroke="#004776" stroke-width="1.7"/>` +
        `<line x1="${activeX}" y1="${uTop}" x2="${activeX}" y2="${eBot}" stroke="#0f5bff" stroke-width="1.4" stroke-dasharray="3 3" opacity=".65"/>` +
        pins +
        `<text x="${x0 - 6}" y="${uTop + 9}" text-anchor="end">9</text>` +
        `<text x="${x0 - 6}" y="${uBot}" text-anchor="end">0</text>` +

        `<text class="fs-lbl" x="${x0}" y="155">${lblE}</text>` +
        `<text x="${x1 - 108}" y="155" text-anchor="end" style="fill:#b94a48;font-size:11.5px;font-weight:700">--- ${lblFast}</text>` +
        `<text x="${x1}" y="155" text-anchor="end" style="fill:#0f5bff;font-size:11.5px;font-weight:800">━ ${lblFS}</text>` +
        `<rect x="${x0}" y="${eTop}" width="${w}" height="${eBot - eTop}" fill="#f8fbff" stroke="#d5e0ea" rx="4"/>` +
        `<rect x="${x0}" y="${y5}" width="${w}" height="${(eBot - +y5).toFixed(1)}" fill="#dcfce7" opacity=".75"/>` +
        `<text x="${x1 - 5}" y="${(eBot - 3).toFixed(1)}" text-anchor="end" style="fill:#1d7f36;font-size:10.5px;font-weight:700">${lbl5m}</text>` +
        `<path d="${efPath}" fill="none" stroke="#d9534f" stroke-width="1.5" stroke-dasharray="4 3" opacity=".82"/>` +
        `<path d="${efsPath}" fill="none" stroke="#0f5bff" stroke-width="2.1"/>` +
        `<text x="${x0 - 6}" y="${eTop + 9}" text-anchor="end">90m</text>` +
        `<text x="${x0 - 6}" y="${pyE(45).toFixed(1)}" text-anchor="end">45m</text>` +
        `<text x="${x0 - 6}" y="${eBot}" text-anchor="end">0m</text>` +
        `<text x="${x0}" y="286">0 km</text>` +
        `<text x="${(x0 + w / 2).toFixed(1)}" y="286" text-anchor="middle">${(tab.totalKm / 2).toFixed(1)} km</text>` +
        `<text x="${x1}" y="286" text-anchor="end">${tab.totalKm.toFixed(1)} km</text>`;

      $("fs-svg").querySelectorAll(".fs-pin").forEach((el) => {
        el.onclick = () => {
          rIdx = +el.getAttribute("data-r");
          renderFsPicks();
        };
      });
    }

    function renderFsPicks() {
      const tab = fs.tabs[tIdx];
      choose($("fs-picks"), tab.rescues.map((_, k) => (LANG === "vi" ? `Cứu #${k + 1}` : `Rescue #${k + 1}`)), (k) => {
        rIdx = k;
        renderFsSvg();
        renderRescueCard();
      }, rIdx);
    }

    function renderFs() {
      choose($("fs-tabs"), fs.tabs.map((x) => t(x.title)), (k) => {
        if (k !== tIdx) rIdx = 0;
        tIdx = k;
        renderFsPicks();
      }, tIdx);
    }
    renderFs();
    onLang(renderFs);
  }

  const cal = D.calibration;
  if (cal && cal.rows) {
    function renderCal() {
      $("cal-bars").innerHTML = cal.rows.map((r) => {
        const k0 = Math.max(0.015, r.before / 100);
        const k1 = Math.max(0.025, r.after / 100);
        return `<div class="drow">` +
          `<div class="drow-head"><span>${t(r.label)}</span><span class="delta">${t(r.delta)}</span></div>` +
          `<div class="dtrack">` +
          `<div class="dbar" style="--k:${k0.toFixed(4)}"><b>${r.before.toFixed(1)}%</b></div>` +
          `<div class="dbar us" style="--k:${k1.toFixed(4)}"><b>${r.after.toFixed(1)}%</b></div>` +
          `</div></div>`;
      }).join("");
    }
    renderCal();
    onLang(renderCal);
  }
}

/* 5. Interactive Town12 20.8 km City-Scale Map + Frameless Size & Speed duel */
{
  const t12 = D.town12;
  if (t12) {
    let vIdx = 0;
    const svg = $("town12-svg");

    function segPaths(pts, jumpM, color, sw, dash = "") {
      const solid = [], jumps = [];
      let cur = [];
      for (let i = 0; i < pts.length; i++) {
        if (cur.length && Math.hypot(pts[i][0] - cur.at(-1)[0], pts[i][1] - cur.at(-1)[1]) > jumpM) {
          if (cur.length >= 2) solid.push("M" + cur.map((p) => `${p[0]} ${p[1]}`).join("L"));
          jumps.push(`M${cur.at(-1)[0]} ${cur.at(-1)[1]}L${pts[i][0]} ${pts[i][1]}`);
          cur = [pts[i]];
        } else {
          cur.push(pts[i]);
        }
      }
      if (cur.length >= 2) solid.push("M" + cur.map((p) => `${p[0]} ${p[1]}`).join("L"));
      return (solid.length ? `<path d="${solid.join("")}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${dash ? ` stroke-dasharray="${dash}"` : ""}/>` : "") +
        (jumps.length ? `<path d="${jumps.join("")}" fill="none" stroke="${color}" stroke-width="${(sw * 0.65).toFixed(2)}" stroke-dasharray="${(sw * 1.8).toFixed(1)} ${(sw * 1.4).toFixed(1)}" opacity=".72"/>` : "");
    }

    function renderTown12View() {
      const isGraph = vIdx === 0;
      const route = isGraph ? null : t12.routes[vIdx - 1];
      const [x0, y0, x1, y1] = isGraph ? t12.bbox : route.bbox;
      let bw = Math.max(100, x1 - x0), bh = Math.max(100, y1 - y0);
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const targetRatio = 1.6;
      if (bw / bh < targetRatio) bw = bh * targetRatio;
      else bh = bw / targetRatio;
      const pad = Math.max(bw, bh) * 0.06;
      const vx0 = cx - bw / 2 - pad, vy0 = cy - bh / 2 - pad, vw = bw + 2 * pad, vh = bh + 2 * pad;
      svg.setAttribute("viewBox", `${vx0.toFixed(1)} ${vy0.toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}`);
      const unit = Math.max(vw, vh) / 140;

      const bgClips = `<path d="${t12.clips.map((c) => "M" + c.map((p) => `${p[0]} ${p[1]}`).join("L")).join("")}" fill="none" stroke="${isGraph ? "#5b89b8" : "#cbd8e6"}" stroke-width="${(unit * (isGraph ? 0.62 : 0.45)).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" opacity="${isGraph ? ".85" : ".9"}"/>`;
      const bgBridges = isGraph
        ? `<path d="${t12.bridges.map((b) => `M${b[0]} ${b[1]}L${b[2]} ${b[3]}`).join("")}" fill="none" stroke="#0f5bff" stroke-width="${(unit * 0.95).toFixed(2)}" opacity=".65"/>`
        : "";

      let overlay = "";
      if (route) {
        const gtStr = "M" + route.gt.map((p) => `${p[0]} ${p[1]}`).join("L");
        const start = route.gt[0], end = route.gt.at(-1);
        overlay =
          `<path d="${gtStr}" fill="none" stroke="#334155" stroke-width="${(unit * 1.1).toFixed(2)}" stroke-dasharray="${(unit * 2.4).toFixed(1)} ${(unit * 1.6).toFixed(1)}"/>` +
          segPaths(route.baseEst, 55, "#e4202c", (unit * 0.95).toFixed(2)) +
          segPaths(route.oursEst, 55, "#0f5bff", (unit * 1.35).toFixed(2)) +
          `<circle cx="${start[0]}" cy="${start[1]}" r="${(unit * 2.1).toFixed(2)}" fill="#1d7f36" stroke="#fff" stroke-width="${(unit * 0.7).toFixed(2)}"/>` +
          `<rect x="${(end[0] - unit * 1.8).toFixed(1)}" y="${(end[1] - unit * 1.8).toFixed(1)}" width="${(unit * 3.6).toFixed(1)}" height="${(unit * 3.6).toFixed(1)}" fill="#0b2f4a" stroke="#fff" stroke-width="${(unit * 0.65).toFixed(2)}"/>`;
      }

      // 500 m metric scale bar (bottom-left)
      const scLen = isGraph ? 500 : 250;
      const sx = vx0 + vw * 0.05, sy = vy0 + vh * 0.93;
      const scaleBar =
        `<line x1="${sx.toFixed(1)}" y1="${sy.toFixed(1)}" x2="${(sx + scLen).toFixed(1)}" y2="${sy.toFixed(1)}" stroke="#004776" stroke-width="${(unit * 1.1).toFixed(2)}"/>` +
        `<text x="${(sx + scLen / 2).toFixed(1)}" y="${(sy - unit * 2.2).toFixed(1)}" text-anchor="middle" style="fill:#004776;font-size:${(unit * 3.8).toFixed(1)}px;font-weight:700">${scLen} m</text>`;

      svg.innerHTML = bgClips + bgBridges + overlay + scaleBar;
      $("town12-says").textContent = isGraph ? t(t12.graphSummary) : t(route.summary);
      $("town12-legend").innerHTML = isGraph
        ? `<span><i style="background:#5b89b8"></i>${LANG === "vi" ? "45 lượt dạy (12.203 nút)" : "45 teach passes (12,203 nodes)"}</span>` +
          `<span><i style="background:#0f5bff"></i>${LANG === "vi" ? "1.667 cầu nối & 852 vòng PGO (0.55 m)" : "1,667 bridges & 852 PGO loops (0.55 m)"}</span>`
        : `<span><i style="background:#334155"></i>${LANG === "vi" ? "Quỹ đạo thật" : "Ground truth"}</span>` +
          `<span><i style="background:#e4202c"></i>${LANG === "vi" ? `Student đơn lẻ (${route.baseTeleports} lần nhảy)` : `Student alone (${route.baseTeleports} ${route.baseTeleports === 1 ? "jump" : "jumps"})`}</span>` +
          `<span><i style="background:#0f5bff"></i>${LANG === "vi" ? `MilliTopo (${route.oursTeleports} lần nhảy)` : `MilliTopo (${route.oursTeleports} ${route.oursTeleports === 1 ? "jump" : "jumps"})`}</span>`;
    }

    function renderTown12Tabs() {
      const items = [
        LANG === "vi" ? "Đồ thị 20.8 km (12.2k)" : "20.8 km graph (12.2k)",
        LANG === "vi" ? "Mưa ngoại ô: 15 vs 1" : "Rain suburb: 15 vs 1",
        LANG === "vi" ? "Nội đô: 6 vs 0" : "Downtown: 6 vs 0",
      ];
      choose($("town12-tabs"), items, (k) => { vIdx = k; renderTown12View(); }, vIdx);
    }
    renderTown12Tabs();
    onLang(renderTown12Tabs);
  }

  let view = "map";
  function renderDuel() {
    const rows = view === "map" ? D.size.map20km : view === "cpu" ? D.size.cpuMs : D.size.gpuMs;
    const mx = Math.max(...rows.map((r) => r.val));
    $("duel").innerHTML = rows.map((r) => {
      const k = view === "map"
        ? Math.max(0.02, Math.log10(1 + r.val) / Math.log10(1 + mx))
        : Math.max(0.025, r.val / mx);
      return `<span class="${r.us ? "us" : ""}">${r.name}</span><p class="${r.us ? "us" : ""}"><i style="--k:${k}"></i>${r.txt} <small>${r.sub}</small></p>`;
    }).join("");
    $("size-note").textContent = tr(`size.note_${view}`);
  }
  function renderSizeTabs() {
    const views = ["map", "cpu", "gpu"];
    choose($("size-tabs"), views.map((v) => tr(`size.tab_${v}`)), (k) => {
      view = views[k]; renderDuel();
    }, views.indexOf(view));
  }
  renderSizeTabs();
  onLang(renderSizeTabs);
}

/* 6. Pure 3-panel occlusion canvas player */
{
  const film = $("occ-film"), go = $("occ-go");
  const cs = [$("occ-1"), $("occ-2"), $("occ-3")];
  const posters = ["media/occ_p1.webp", "media/occ_p2.webp", "media/occ_p3.webp"].map((s) => { const i = new Image(); i.src = s; i.onload = drawPosters; return i; });
  function drawPosters() {
    if (film.readyState >= 2) return;
    cs.forEach((c, k) => { if (posters[k].naturalWidth) c.getContext("2d").drawImage(posters[k], 0, 0, c.width, c.height); });
  }
  function drawVid() {
    if (film.readyState < 2) return;
    const pw = film.videoWidth / 3, vh = film.videoHeight;
    cs.forEach((c, k) => c.getContext("2d").drawImage(film, k * pw, 0, pw, vh, 0, 0, c.width, c.height));
  }
  const tick = () => { drawVid(); if (!film.paused) requestAnimationFrame(tick); };
  let held = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const start = () => { if (!film.src) film.src = "media/occlusion.mp4"; film.play().catch(() => {}); };
  film.onplay = () => { go.textContent = tr("occ.pause"); tick(); };
  film.onpause = () => { go.textContent = tr("occ.play"); };
  film.onloadeddata = film.onseeked = drawVid;
  go.onclick = () => { held = !film.paused; if (held) film.pause(); else start(); };
  new IntersectionObserver(([e]) => { if (e.isIntersecting && !held) start(); else if (!e.isIntersecting) film.pause(); }, { threshold: 0.25 }).observe(document.querySelector(".occ"));
  onLang(() => { go.textContent = film.paused ? tr("occ.play") : tr("occ.pause"); });
}

/* 7. Populate real Day-Anchored Dual-Teacher Distillation section (#distill) */
{
  const ds = D.distill;
  if (ds) {
    /* 7A. Real 8x8 cross-weather relational Gram heatmaps */
    const gramColor = (v) => {
      const t = Math.max(0, Math.min(1, v));
      // Smooth white-ice -> sky -> cobalt ramp matching MilliTopo palette
      const r = Math.round(238 + (10 - 238) * Math.pow(t, 0.85));
      const g = Math.round(244 + (62 - 244) * Math.pow(t, 0.9));
      const b = Math.round(252 + (201 - 252) * Math.pow(t, 0.55));
      return `rgb(${r},${g},${b})`;
    };
    const renderGram = (id, mat) => {
      const sz = 13;
      const parts = [];
      for (let r = 0; r < mat.length; r++) {
        for (let c = 0; c < mat[r].length; c++) {
          parts.push(`<rect x="${c * sz}" y="${r * sz}" width="${sz}" height="${sz}" fill="${gramColor(mat[r][c])}"/>`);
        }
      }
      $(id).innerHTML = parts.join("");
    };
    renderGram("gram-teach", ds.gramTeach);
    renderGram("gram-distill", ds.gramDistill);
    renderGram("gram-noteach", ds.gramNoTeach);

    const fmtMargin = (m) => {
      const sign = m >= 0 ? "+" : "−";
      const lbl = LANG === "vi" ? "biên" : "margin";
      return `${lbl} ${sign}${Math.abs(m).toFixed(2)}`;
    };
    const updateMargins = () => {
      $("gram-m-teach").textContent = fmtMargin(ds.marginTeach);
      $("gram-m-dist").textContent = fmtMargin(ds.marginDistill);
      $("gram-m-not").textContent = fmtMargin(ds.marginNoTeach);
    };

    /* 7B. Interactive 3-tab Photo + 7x12 PCA duel */
    const go = $("distill-go"), at = $("distill-at");
    let tabIdx = 0, fIdx = 0, timer = 0;

    const renderPca = (id, cells) => {
      const cw = 10, ch = 10;
      $(id).innerHTML = cells.map((c, k) =>
        `<rect x="${(k % ds.gridW) * cw}" y="${Math.floor(k / ds.gridW) * ch}" width="${cw + 0.3}" height="${ch + 0.3}" fill="${c}"/>`
      ).join("");
    };
    const fmtErr = (m) => (m < 1000
      ? `${m.toFixed(1)} m ${LANG === "vi" ? "lệch" : "away"}`
      : `${(m / 1000).toFixed(1)} km ${LANG === "vi" ? "lệch" : "away"}`);

    function showDistFrame() {
      const tab = ds.tabs[tabIdx];
      fIdx = Math.max(0, Math.min(tab.frames.length - 1, fIdx));
      at.value = fIdx;
      const fr = tab.frames[fIdx];
      $("dist-q-img").src = fr.qImg;
      $("dist-not-img").src = fr.noTeachImg;
      $("dist-dist-img").src = fr.distImg;
      $("dist-q-tag").textContent = `${fIdx + 1} / ${tab.frames.length}`;
      $("dist-not-err").textContent = fmtErr(fr.errNoTeach);
      $("dist-dist-err").textContent = fmtErr(fr.errDistill);
      $("dist-not-card").className = fr.errNoTeach <= tab.nearM ? "dcard" : "dcard no";
      $("dist-dist-card").className = fr.errDistill <= tab.nearM ? "dcard ours" : "dcard ours no";
      renderPca("dist-pca-q", fr.gridQ);
      renderPca("dist-pca-not", fr.gridNoTeach);
      renderPca("dist-pca-dist", fr.gridDistill);
    }

    function stopDist() { clearInterval(timer); timer = 0; go.textContent = tr("vs.play"); }
    function runDist() {
      stopDist();
      timer = setInterval(() => { fIdx = (fIdx + 1) % ds.tabs[tabIdx].frames.length; showDistFrame(); }, 2500);
      go.textContent = tr("vs.pause");
    }
    go.onclick = () => (timer ? stopDist() : runDist());
    at.oninput = () => { stopDist(); fIdx = +at.value; showDistFrame(); };

    /* 7C. Controlled ablation frameless paired bars */
    function renderAblations() {
      $("distill-bars").innerHTML = ds.ablations.map((row) => {
        const kNo = Math.max(0.015, row.noTeach / row.max);
        const kUs = Math.max(0.025, row.distill / row.max);
        const fmt = (v) => `${v.toFixed(1)}${row.unit}`;
        return `<div class="drow">` +
          `<div class="drow-head"><span>${t(row.label)}</span><span class="delta">${t(row.delta)}</span></div>` +
          `<div class="dtrack">` +
          `<div class="dbar" style="--k:${kNo.toFixed(4)}"><b>${fmt(row.noTeach)}</b></div>` +
          `<div class="dbar us" style="--k:${kUs.toFixed(4)}"><b>${fmt(row.distill)}</b></div>` +
          `</div></div>`;
      }).join("");
    }

    function renderDistill() {
      updateMargins();
      choose($("distill-tabs"), ds.tabs.map((x) => t(x.title)), (k) => {
        if (k !== tabIdx) fIdx = 0;
        tabIdx = k;
        at.max = ds.tabs[tabIdx].frames.length - 1;
        showDistFrame();
      }, tabIdx);
      go.textContent = timer ? tr("vs.pause") : tr("vs.play");
      renderAblations();
    }
    renderDistill();
    onLang(renderDistill);
  }
}

/* 8. Populate real 7x12 PCA feature grids & 5 real candidate bars in #method */
{
  const md = D.methodDiagram;
  const CELL = 10;
  for (const [id, cells] of [["grid-map", md.gridMap], ["grid-live", md.gridLive]]) {
    $(id).innerHTML = cells.map((c, k) =>
      `<rect x="${(k % md.gridW) * CELL}" y="${Math.floor(k / md.gridW) * CELL}" width="${CELL + 0.3}" height="${CELL + 0.3}" fill="${c}"/>`
    ).join("");
  }
  const best = md.candSims.indexOf(Math.max(...md.candSims));
  const WIDE = 128;
  $("rows").innerHTML = md.candSims.map((s, k) => {
    const y = 224 + k * 37, on = k === best;
    return `<svg x="531" y="${y}" width="58" height="33" viewBox="0 0 320 192" preserveAspectRatio="xMidYMid slice"><image href="media/method/cand${k}.webp" width="320" height="192"/></svg>` +
      (on ? `<rect class="ring" x="531" y="${y}" width="58" height="33"/>` : "") +
      `<rect class="${on ? "best" : "rest"}" x="602" y="${y + 8}" width="${Math.max(12, s * WIDE).toFixed(1)}" height="16" rx="2"/>`;
  }).join("");
}

/* 8. BibTeX copy */
$("copy-bib").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("bib-text").textContent);
    $("copy-bib").textContent = tr("res.copied");
    setTimeout(() => { $("copy-bib").textContent = tr("res.copy"); }, 1800);
  } catch { /* ignore */ }
};

applyI18n();
