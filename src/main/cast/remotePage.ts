const svg = (body: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const ICONS = {
  play: svg('<path d="M7 4.5v15L20 12z" fill="currentColor"/>'),
  pause: svg('<rect x="6" y="4.5" width="4" height="15" rx="1.2" fill="currentColor"/><rect x="14" y="4.5" width="4" height="15" rx="1.2" fill="currentColor"/>'),
  prev: svg('<path d="M19 19.5 9 12l10-7.5z" fill="currentColor"/><path d="M5 19V5"/>'),
  next: svg('<path d="m5 4.5 10 7.5-10 7.5z" fill="currentColor"/><path d="M19 5v14"/>'),
  shuffle: svg('<path d="m18 14 4 4-4 4"/><path d="m18 2 4 4-4 4"/><path d="M2 18h2a4 4 0 0 0 3.3-1.7l5.4-8.6A4 4 0 0 1 16 6h6"/><path d="M2 6h2a4 4 0 0 1 3.6 2.2"/><path d="M22 18h-6a4 4 0 0 1-3.3-1.8l-.4-.4"/>'),
  repeat: svg('<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>'),
  repeatOne: svg('<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/><path d="M11 10h1v4"/>'),
  heart: svg('<path d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.500 3c-1.8 0-3 .5-4.5 2-1.500-1.500-2.700-2-4.500-2A5.500 5.500 0 0 0 2 8.500c0 2.3 1.500 4 3 5.500l7 7z"/>'),
  volume: svg('<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.500 8.500a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/>'),
  muted: svg('<path d="M11 5 6 9H2v6h4l5 4z"/><path d="m22 9-6 6"/><path d="m16 9 6 6"/>'),
  now: svg('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.500"/>'),
  queue: svg('<path d="M21 15V6"/><circle cx="18.500" cy="15.500" r="2.500"/><path d="M12 12H3"/><path d="M16 6H3"/><path d="M12 18H3"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>'),
  add: svg('<path d="M5 12h14"/><path d="M12 5v14"/>'),
  check: svg('<path d="M20 6 9 17l-5-5"/>'),
  note: svg('<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>'),
  speaker: svg('<rect x="5" y="2" width="14" height="20" rx="3"/><circle cx="12" cy="14" r="4"/><path d="M12 6h.01"/>'),
};

const CSS = `
:root { --accent: #a58dff; --text: #fcfbff; --dim: rgba(252,251,255,.62); --line: rgba(255,255,255,.12); --fill: rgba(255,255,255,.09); }
* { box-sizing: border-box; margin: 0; -webkit-tap-highlight-color: transparent; }
html { background: #0a0813; }
html, body { height: 100%; overflow: hidden; color: var(--text); }
body { font: 400 16px/1.35 Outfit, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; touch-action: manipulation; -webkit-user-select: none; user-select: none; }
button, input { font: inherit; color: inherit; background: none; border: 0; }
button { cursor: pointer; display: grid; place-items: center; padding: 0; }
svg { width: 24px; height: 24px; display: block; }
[hidden] { display: none !important; }

.sky { position: fixed; inset: -20%; z-index: -1; }
.sky i { position: absolute; inset: 37.5%; transform: scale(4); background-size: cover; background-position: center; filter: blur(14px) saturate(1.7); opacity: 0; transition: opacity 1.2s; }
.sky i.on { opacity: .55; }
.sky::before { content: ""; position: absolute; inset: 0; background: radial-gradient(50% 36% at 28% 20%, color-mix(in srgb, var(--accent) 55%, transparent), transparent 70%), radial-gradient(44% 32% at 78% 66%, rgba(64,120,255,.28), transparent 70%); }
.sky::after { content: ""; position: absolute; inset: 0; background: linear-gradient(rgba(10,8,19,.45), rgba(10,8,19,.86)); }

.app { display: flex; flex-direction: column; height: 100vh; height: 100dvh; max-width: 520px; margin: 0 auto; padding: max(12px, env(safe-area-inset-top)) 22px max(10px, env(safe-area-inset-bottom)); }
header { display: flex; align-items: center; justify-content: space-between; min-height: 34px; }
.brand { font-weight: 650; letter-spacing: .18em; font-size: 11px; text-transform: uppercase; color: var(--dim); }
.chip { display: flex; align-items: center; gap: 6px; max-width: 60%; padding: 5px 12px; border-radius: 99px; background: var(--fill); font-size: 13px; }
.chip svg { width: 14px; height: 14px; color: var(--accent); flex: none; }
.chip span, .title, .artist, .row b, .row small { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.notice { margin-top: 8px; padding: 9px 14px; border-radius: 14px; background: rgba(255,115,133,.2); border: 1px solid rgba(255,115,133,.45); text-align: center; font-size: 14px; }
.view { flex: 1; min-height: 0; display: flex; flex-direction: column; animation: rise .28s ease; }
@keyframes rise { from { opacity: 0; transform: translateY(10px); } }

.stage { flex: 1; min-height: 0; display: grid; place-items: center; padding: 14px 0; container-type: size; }
.cover { width: min(100cqw, 100cqh); aspect-ratio: 1; border-radius: 26px; overflow: hidden; display: grid; place-items: center; background: linear-gradient(140deg, #3a2a72, #15102b); box-shadow: 0 30px 70px -18px rgba(0,0,0,.75), inset 0 0 0 1px var(--line); transform: scale(.9); transition: transform .45s cubic-bezier(.3,1.4,.5,1); }
.playing .cover { transform: scale(1); }
.cover img { width: 100%; height: 100%; object-fit: cover; grid-area: 1 / 1; }
.cover svg { width: 34%; height: 34%; opacity: .4; grid-area: 1 / 1; stroke-width: 1.2; }
.meta { display: flex; align-items: center; gap: 10px; }
.names { flex: 1; min-width: 0; }
.title { font-size: 23px; font-weight: 650; letter-spacing: -.02em; }
.artist { color: var(--dim); }
.round { width: 44px; height: 44px; border-radius: 50%; color: var(--dim); flex: none; transition: transform .15s, background-color .15s, color .2s; }
.round:active { transform: scale(.88); background: var(--fill); }
.round.on { color: var(--accent); }
.like.on svg { fill: currentColor; }

input[type=range] { -webkit-appearance: none; appearance: none; width: 100%; height: 30px; touch-action: none; }
input[type=range]::-webkit-slider-runnable-track { height: 6px; border-radius: 6px; background: linear-gradient(to right, var(--text) var(--at, 0%), rgba(255,255,255,.18) var(--at, 0%)); }
input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 16px; height: 16px; margin-top: -5px; border-radius: 50%; background: #fff; box-shadow: 0 2px 8px rgba(0,0,0,.4); }
input[type=range]::-moz-range-track { height: 6px; border-radius: 6px; background: rgba(255,255,255,.18); }
input[type=range]::-moz-range-progress { height: 6px; border-radius: 6px; background: var(--text); }
input[type=range]::-moz-range-thumb { width: 16px; height: 16px; border: 0; border-radius: 50%; background: #fff; }
.seek { margin-top: 10px; }
.times { display: flex; justify-content: space-between; margin-top: -4px; font-size: 12px; color: var(--dim); font-variant-numeric: tabular-nums; }
.controls { display: flex; align-items: center; justify-content: space-between; margin: 8px -6px; }
.controls .skip { width: 60px; height: 60px; color: var(--text); }
.controls .skip svg { width: 32px; height: 32px; }
.orb { width: 82px; height: 82px; border-radius: 50%; background: #fff; color: #110d1f; box-shadow: 0 0 0 8px color-mix(in srgb, var(--accent) 24%, transparent), 0 14px 34px rgba(0,0,0,.45); transition: transform .18s cubic-bezier(.3,1.5,.5,1); }
.orb:active { transform: scale(.92); }
.orb svg { width: 34px; height: 34px; }
.volume { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }

.mini { display: flex; align-items: center; gap: 12px; margin-top: 10px; padding: 8px; border-radius: 20px; background: var(--fill); border: 1px solid var(--line); }
.mini .thumb { width: 46px; height: 46px; }
.mini .orb { width: 44px; height: 44px; box-shadow: none; flex: none; }
.mini .orb svg { width: 20px; height: 20px; }
.thumb { position: relative; flex: none; width: 50px; height: 50px; border-radius: 12px; overflow: hidden; display: grid; place-items: center; background: linear-gradient(140deg, #3a2a72, #19132f); }
.thumb img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.thumb svg { width: 20px; height: 20px; opacity: .5; }
.list { flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; margin: 10px -10px 0; padding-bottom: 12px; }
.row { display: flex; align-items: center; gap: 12px; width: 100%; padding: 7px 10px; border-radius: 16px; }
.row .pick { flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; text-align: left; }
.row .text { display: flex; flex-direction: column; min-width: 0; }
.row b { font-weight: 550; }
.row small { color: var(--dim); font-size: 13px; }
.row.on { background: var(--fill); }
.row.on b { color: var(--accent); }
.row:active { background: var(--fill); }
.row time { color: var(--dim); font-size: 12px; font-variant-numeric: tabular-nums; }
.bars { position: absolute; inset: 0; display: flex; align-items: flex-end; justify-content: center; gap: 3px; padding-bottom: 15px; background: rgba(10,8,19,.55); }
.bars i { width: 3px; height: 16px; border-radius: 2px; background: var(--text); transform-origin: bottom; animation: bar .9s ease-in-out infinite; }
.bars i:nth-child(2) { animation-delay: -.3s; }
.bars i:nth-child(3) { animation-delay: -.6s; }
.paused .bars i { animation-play-state: paused; }
@keyframes bar { 50% { transform: scaleY(.3); } }
.field { display: flex; align-items: center; gap: 10px; margin-top: 12px; padding: 0 16px; height: 50px; border-radius: 17px; background: var(--fill); border: 1px solid var(--line); }
.field:focus-within { border-color: var(--accent); }
.field svg { width: 19px; height: 19px; color: var(--dim); flex: none; }
.field input { flex: 1; min-width: 0; height: 100%; outline: 0; font-size: 16px; -webkit-user-select: text; user-select: text; }
.empty { display: grid; place-items: center; padding: 56px 0; color: var(--dim); }
.empty svg { width: 54px; height: 54px; opacity: .5; stroke-width: 1.3; }

nav { display: flex; justify-content: space-around; margin-top: 6px; padding: 5px; border-radius: 99px; background: var(--fill); }
nav button { flex: 1; height: 42px; border-radius: 99px; color: var(--dim); transition: background-color .2s, color .2s; }
nav button.on { background: #fff; color: #110d1f; }
@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
@media (max-height: 560px) { .stage { padding: 4px 0; } .title { font-size: 19px; } .orb { width: 64px; height: 64px; } .controls { margin: 0; } }
`;

const SCRIPT = `
"use strict";
var $ = function (id) { return document.getElementById(id); };
var state = null, stamp = 0, view = "now", dragging = false, volumeHeld = 0, artShown = null, sky = 0, results = [], searchSeq = 0, queueKey = "";

function el(tag, cls, text) {
  var node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
function icon(node, name) {
  if (node.dataset.icon === name) return;
  node.dataset.icon = name;
  node.innerHTML = ICONS[name];
}
function clock(seconds) {
  var s = Math.max(0, Math.floor(seconds || 0));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
function send(command) {
  return fetch("command", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command) })
    .then(function (r) { if (!r.ok) throw new Error(); })
    .catch(function () { notice("That did not reach the computer"); setTimeout(function () { notice(""); }, 2500); });
}
function notice(message) {
  $("notice").textContent = message;
  $("notice").hidden = !message;
}
function fill(input, ratio) { input.style.setProperty("--at", (Math.min(1, Math.max(0, ratio)) * 100) + "%"); }
function thumb(artId) {
  var box = el("span", "thumb");
  box.innerHTML = ICONS.note;
  if (artId) {
    var img = el("img");
    img.alt = "";
    img.loading = "lazy";
    img.src = "art/" + encodeURIComponent(artId);
    img.onerror = function () { img.remove(); };
    box.appendChild(img);
  }
  return box;
}

function tint(img) {
  try {
    var c = document.createElement("canvas");
    c.width = c.height = 24;
    var g = c.getContext("2d");
    g.drawImage(img, 0, 0, 24, 24);
    var d = g.getImageData(0, 0, 24, 24).data, best = null, score = 0;
    for (var i = 0; i < d.length; i += 4) {
      var r = d[i], gr = d[i + 1], b = d[i + 2], max = Math.max(r, gr, b), min = Math.min(r, gr, b);
      var s = (max - min) * (max / 255);
      if (s > score) { score = s; best = [r, gr, b]; }
    }
    if (!best || score < 30) return;
    var top = Math.max(best[0], best[1], best[2]);
    var rgb = best.map(function (v) { return Math.round(v / top * 235 * .72 + 255 * .28); });
    document.documentElement.style.setProperty("--accent", "rgb(" + rgb.join(",") + ")");
  } catch (e) { }
}

function setArt(artId) {
  if (artShown === artId) return;
  artShown = artId;
  var cover = $("cover");
  cover.textContent = "";
  cover.innerHTML = ICONS.note;
  var layers = document.querySelectorAll(".sky i");
  layers[sky].classList.remove("on");
  if (!artId) { document.documentElement.style.removeProperty("--accent"); return; }
  var img = el("img");
  img.alt = "";
  img.onload = function () {
    if (artShown !== artId) return;
    cover.textContent = "";
    cover.appendChild(img);
    sky = 1 - sky;
    layers[sky].style.backgroundImage = "url(\\"art/" + encodeURIComponent(artId) + "\\")";
    layers[sky].classList.add("on");
    tint(img);
  };
  img.src = "art/" + encodeURIComponent(artId);
}

function position() {
  if (!state) return 0;
  var at = state.position + (state.playing ? (Date.now() - stamp) / 1000 : 0);
  return state.duration ? Math.min(at, state.duration) : at;
}
function drawTime() {
  if (!state || dragging) return;
  var at = position();
  $("seek").max = state.duration || 1;
  $("seek").value = at;
  fill($("seek"), state.duration ? at / state.duration : 0);
  $("at").textContent = clock(at);
  $("left").textContent = state.duration ? "-" + clock(state.duration - at) : "0:00";
}

function drawQueue() {
  var list = $("queue");
  var key = JSON.stringify([state.current, state.queue.map(function (q) { return q.uid + q.title; })]);
  list.classList.toggle("paused", !state.playing);
  if (key === queueKey) return;
  queueKey = key;
  list.textContent = "";
  if (!state.queue.length) {
    var empty = el("div", "empty");
    empty.innerHTML = ICONS.queue;
    list.appendChild(empty);
    return;
  }
  var current = null;
  state.queue.forEach(function (q) {
    var row = el("div", "row" + (q.uid === state.current ? " on" : ""));
    var pick = el("button", "pick");
    var art = thumb(q.artId);
    if (q.uid === state.current) {
      var bars = el("span", "bars");
      bars.innerHTML = "<i></i><i></i><i></i>";
      art.appendChild(bars);
      current = row;
    }
    var text = el("span", "text");
    text.appendChild(el("b", "", q.title));
    text.appendChild(el("small", "", q.artist));
    pick.appendChild(art);
    pick.appendChild(text);
    pick.onclick = function () { send(q.uid === state.current ? { type: "toggle" } : { type: "jump", uid: q.uid }); };
    row.appendChild(pick);
    row.appendChild(el("time", "", clock(q.duration)));
    list.appendChild(row);
  });
  if (current && view === "queue") current.scrollIntoView({ block: "center" });
}

function render() {
  if (!state) return;
  var t = state.track;
  document.body.classList.toggle("playing", state.playing);
  $("title").textContent = t ? t.title : "Nothing playing";
  $("artist").textContent = t ? t.artist : "Pick something from Search";
  $("miniTitle").textContent = t ? t.title : "Nothing playing";
  $("miniArtist").textContent = t ? t.artist : "";
  document.title = t ? t.title + " \\u00b7 Nocturne" : "Nocturne";
  var artId = t ? t.artId : null;
  if ($("miniArt").dataset.art !== String(artId)) {
    $("miniArt").dataset.art = String(artId);
    $("miniArt").textContent = "";
    $("miniArt").appendChild(thumb(artId));
  }
  setArt(artId);
  icon($("play"), state.playing ? "pause" : "play");
  icon($("miniPlay"), state.playing ? "pause" : "play");
  $("play").setAttribute("aria-label", state.playing ? "Pause" : "Play");
  $("shuffle").classList.toggle("on", state.shuffle);
  $("repeat").classList.toggle("on", state.repeat !== "off");
  icon($("repeat"), state.repeat === "one" ? "repeatOne" : "repeat");
  $("like").classList.toggle("on", state.liked);
  $("like").hidden = !t;
  var shown = state.muted ? 0 : state.volume;
  icon($("mute"), shown === 0 ? "muted" : "volume");
  if (Date.now() > volumeHeld) { $("vol").value = shown; fill($("vol"), shown); }
  $("output").hidden = !state.output;
  $("outputName").textContent = state.output || "";
  drawTime();
  drawQueue();
}

function show(name) {
  view = name;
  ["now", "queue", "search"].forEach(function (v) {
    $("view-" + v).hidden = v !== name;
    $("tab-" + v).classList.toggle("on", v === name);
  });
  $("mini").hidden = name === "now";
  if (name === "queue") { queueKey = ""; if (state) drawQueue(); }
  if (name === "search" && !results.length) search();
}

function drawResults() {
  var list = $("results");
  list.textContent = "";
  if (!results.length) {
    var empty = el("div", "empty");
    empty.innerHTML = ICONS.search;
    list.appendChild(empty);
    return;
  }
  results.forEach(function (track, index) {
    var row = el("div", "row");
    var pick = el("button", "pick");
    var text = el("span", "text");
    text.appendChild(el("b", "", track.title));
    text.appendChild(el("small", "", track.artist + (track.album ? " \\u00b7 " + track.album : "")));
    pick.appendChild(thumb(track.artId));
    pick.appendChild(text);
    pick.onclick = function () {
      send({ type: "play", ids: results.map(function (r) { return r.id; }), index: index });
      show("now");
    };
    var add = el("button", "round");
    add.innerHTML = ICONS.add;
    add.setAttribute("aria-label", "Add to queue");
    add.onclick = function () {
      send({ type: "queue", id: track.id, next: false });
      add.innerHTML = ICONS.check;
      add.classList.add("on");
      setTimeout(function () { add.innerHTML = ICONS.add; add.classList.remove("on"); }, 1400);
    };
    row.appendChild(pick);
    row.appendChild(add);
    list.appendChild(row);
  });
}
function search() {
  var seq = ++searchSeq;
  fetch("search?q=" + encodeURIComponent($("query").value))
    .then(function (r) { return r.json(); })
    .then(function (data) { if (seq === searchSeq) { results = data.results || []; drawResults(); } })
    .catch(function () {});
}

function update(next) {
  if (!next || next.playing === undefined) return;
  state = next;
  stamp = Date.now();
  render();
}

var source = null;
function connect() {
  source = new EventSource("events");
  source.onopen = function () { notice(""); };
  source.onmessage = function (e) { update(JSON.parse(e.data)); };
  source.addEventListener("bye", function () { source.close(); notice("The remote was turned off on the computer"); });
  source.onerror = function () {
    if (source.readyState === 2) notice("Scan the code on your computer again");
    else notice("Reconnecting\\u2026");
  };
}

["play", "miniPlay"].forEach(function (id) {
  $(id).onclick = function () {
    if (state) { state.position = position(); stamp = Date.now(); state.playing = !state.playing; render(); }
    send({ type: "toggle" });
  };
});
["prev", "next", "shuffle", "repeat", "like", "mute"].forEach(function (id) {
  $(id).onclick = function () { send({ type: id }); };
});
$("seek").oninput = function () {
  dragging = true;
  var value = Number(this.value);
  fill(this, state && state.duration ? value / state.duration : 0);
  $("at").textContent = clock(value);
};
$("seek").onchange = function () {
  var value = Number(this.value);
  if (state) { state.position = value; stamp = Date.now(); }
  dragging = false;
  drawTime();
  send({ type: "seek", position: value });
};
var volumeTimer = null;
$("vol").oninput = function () {
  volumeHeld = Date.now() + 1500;
  fill(this, Number(this.value));
  if (volumeTimer) return;
  volumeTimer = setTimeout(function () { volumeTimer = null; send({ type: "volume", volume: Number($("vol").value) }); }, 120);
};
var typing = null;
$("query").oninput = function () { clearTimeout(typing); typing = setTimeout(search, 220); };
$("query").onkeydown = function (e) { if (e.key === "Enter") this.blur(); };
["now", "queue", "search"].forEach(function (v) { $("tab-" + v).onclick = function () { show(v); }; });
$("mini").onclick = function (e) { if (!e.target.closest("button")) show("now"); };
document.addEventListener("visibilitychange", function () {
  if (!document.hidden && source && source.readyState === 2) connect();
});
setInterval(drawTime, 250);
show("now");
connect();
`;

export function remotePage(nonce: string): string {
  const button = (id: string, cls: string, label: string, icon: keyof typeof ICONS) =>
    `<button id="${id}" class="${cls}" type="button" aria-label="${label}" data-icon="${icon}">${ICONS[icon]}</button>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0a0813">
<meta name="color-scheme" content="dark">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<title>Nocturne</title>
<link rel="icon" href="data:,">
<style nonce="${nonce}">${CSS}</style>
</head>
<body>
<div class="sky" aria-hidden="true"><i></i><i></i></div>
<div class="app">
  <header>
    <span class="brand">Nocturne</span>
    <span class="chip" id="output" hidden>${ICONS.speaker}<span id="outputName"></span></span>
  </header>
  <div class="notice" id="notice" role="status" hidden></div>

  <main class="view" id="view-now">
    <div class="stage"><div class="cover" id="cover">${ICONS.note}</div></div>
    <div class="meta">
      <div class="names"><div class="title" id="title">Connecting…</div><div class="artist" id="artist"></div></div>
      ${button('like', 'round like', 'Like', 'heart')}
    </div>
    <div class="seek">
      <input type="range" id="seek" min="0" max="1" step="0.1" value="0" aria-label="Seek">
      <div class="times"><span id="at">0:00</span><span id="left">0:00</span></div>
    </div>
    <div class="controls">
      ${button('shuffle', 'round', 'Shuffle', 'shuffle')}
      ${button('prev', 'round skip', 'Previous', 'prev')}
      ${button('play', 'orb', 'Play', 'play')}
      ${button('next', 'round skip', 'Next', 'next')}
      ${button('repeat', 'round', 'Repeat', 'repeat')}
    </div>
    <div class="volume">
      ${button('mute', 'round', 'Mute', 'volume')}
      <input type="range" id="vol" min="0" max="1" step="0.01" value="0" aria-label="Volume">
    </div>
  </main>

  <main class="view" id="view-queue" hidden><div class="list" id="queue"></div></main>

  <main class="view" id="view-search" hidden>
    <label class="field">${ICONS.search}<input id="query" type="search" placeholder="Search your music" autocomplete="off" autocorrect="off" enterkeyhint="search" aria-label="Search your music"></label>
    <div class="list" id="results"></div>
  </main>

  <div class="mini" id="mini" hidden>
    <span id="miniArt"></span>
    <div class="names"><div class="artist" id="miniTitle"></div><div class="artist" id="miniArtist"></div></div>
    ${button('miniPlay', 'orb', 'Play or pause', 'play')}
  </div>
  <nav>
    ${button('tab-now', '', 'Now playing', 'now')}
    ${button('tab-queue', '', 'Queue', 'queue')}
    ${button('tab-search', '', 'Search', 'search')}
  </nav>
</div>
<script nonce="${nonce}">var ICONS = ${JSON.stringify(ICONS).replace(/</g, '\\u003c')};
${SCRIPT}</script>
</body>
</html>`;
}
