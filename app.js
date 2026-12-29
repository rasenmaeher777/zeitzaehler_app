"use strict";

const EXPIRE_MS = 1500;        // Dauer der Animation bei 0 (passend zu style.css)
const MIN_SEC = 3;
const MAX_SEC = 999;
const DEFAULT_SEC = 20;
const KEY_SECONDS = "zugtimer.seconds";
const KEY_ROUND = "zugtimer.round";
const MAX_ROUND_AGE = 12 * 60 * 60 * 1000; // ältere Runden nicht wiederherstellen

const $ = (id) => document.getElementById(id);
const body = document.body;
const display = $("display");
const buzzer = $("buzzer");
const dialog = $("settings");
const input = $("seconds");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

/* ---------- Speicher (nur lokal auf dem Gerät) ---------- */
function load(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
function store(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* privater Modus */ }
}

const clamp = (n) => Math.min(MAX_SEC, Math.max(MIN_SEC, n));

let seconds = clamp(Math.round(Number(load(KEY_SECONDS))) || DEFAULT_SEC);

/* phase: idle | running | paused | expired
   Alle Zeiten sind Zeitstempel, damit nichts nachgeht, wenn iOS die Seite bremst. */
let round = {
  phase: "idle",
  startedAt: 0,    // Beginn der Runde
  total: 0,        // Endzeit der letzten Runde in ms
  turns: 0,
  turnSec: seconds, // Länge des laufenden Countdowns
  endsAt: 0,       // Ende des Countdowns bzw. der Animation
  left: 0          // Restzeit während der Pause
};

const saved = load(KEY_ROUND);
if (saved && (saved.phase === "idle" || Date.now() - saved.startedAt < MAX_ROUND_AGE)) {
  round = { ...round, ...saved };
}
const saveRound = () => store(KEY_ROUND, round);

/* ---------- Siebensegment-Anzeige ---------- */
const horizontal = (y) => `16,${y} 25,${y - 9} 75,${y - 9} 84,${y} 75,${y + 9} 25,${y + 9}`;
const vertical = (x, y) => `${x},${y} ${x + 9},${y + 9} ${x + 9},${y + 64} ${x},${y + 73} ${x - 9},${y + 64} ${x - 9},${y + 9}`;
const SEGMENTS = [
  horizontal(11), vertical(87, 14), vertical(87, 93), horizontal(169),
  vertical(13, 93), vertical(13, 14), horizontal(90)
];
const DIGITS = ["abcdef", "bc", "abdeg", "abcdg", "bcfg", "acdfg", "acdefg", "abc", "abcdefg", "abcdfg"];
const GAP = 24;

// Jede Zahl wird nach ihrer sichtbaren Breite gesetzt, damit sie immer mittig steht.
function showNumber(value, maxValue) {
  const text = String(value);
  let x = 0;
  const digits = [...text].map((d) => {
    // Leerraum links: die 1 besteht nur aus der rechten Seite, 3 und 7 sind links offen
    const trim = d === "1" ? 74 : text.length === 1 && (d === "3" || d === "7") ? 12 : 0;
    const segments = [...DIGITS[d]].map((s) => `<polygon points="${SEGMENTS["abcdefg".indexOf(s)]}"/>`).join("");
    const group = `<g transform="translate(${x - trim} 0)">${segments}</g>`;
    x += 100 - trim + GAP;
    return group;
  }).join("");
  display.innerHTML = `<svg viewBox="0 0 ${x - GAP} 180" aria-hidden="true">${digits}</svg>`;
  display.classList.toggle("wide", maxValue > 99);
  display.setAttribute("aria-label", `${value} Sekunden`);
}

function animateDisplay(frames, duration) {
  if (!reducedMotion.matches) display.animate(frames, { duration, easing: "ease-out" });
}

/* ---------- Ablauf ---------- */
function startTurn() {
  round.phase = "running";
  round.turnSec = seconds;
  round.endsAt = Date.now() + seconds * 1000;
}

function nextTurn() {
  round.turns++;
  startTurn();
  animateDisplay([{ transform: "translateY(-14px) scale(.94)", opacity: 0.2 }, { transform: "none", opacity: 1 }], 220);
}

let lastPress = 0;
buzzer.addEventListener("click", () => {
  const now = Date.now();
  if (now - lastPress < 300) return; // versehentlicher Doppeltipp
  lastPress = now;
  if (round.phase === "idle") {
    round.startedAt = now;
    round.turns = 0;
    startTurn();
  } else if (round.phase !== "paused") {
    nextTurn();
  }
  changed();
});

$("pause").addEventListener("click", () => {
  if (round.phase === "paused") {
    round.phase = "running";
    round.endsAt = Date.now() + round.left;
  } else {
    if (round.phase === "expired") nextTurn();
    round.left = Math.max(1, round.endsAt - Date.now());
    round.phase = "paused";
  }
  changed();
});

$("stop").addEventListener("click", () => {
  round.total = Date.now() - round.startedAt;
  round.phase = "idle";
  changed();
});

function changed() {
  saveRound();
  updateWakeLock();
  render();
}

function tick() {
  const now = Date.now();
  if (round.phase === "running" && now >= round.endsAt) {
    round.phase = "expired";
    round.endsAt = now + EXPIRE_MS;
    changed();
  } else if (round.phase === "expired" && now >= round.endsAt) {
    nextTurn();
    changed();
  } else {
    render();
  }
}

/* ---------- Darstellung ---------- */
let shown = "";

function formatTime(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

function render() {
  const { phase } = round;
  const idle = phase === "idle";
  const max = idle ? seconds : round.turnSec;
  const ms = phase === "running" ? round.endsAt - Date.now() : phase === "paused" ? round.left : 0;
  const value = idle ? seconds : phase === "expired" ? 0 : Math.min(max, Math.max(0, Math.ceil(ms / 1000)));

  const key = `${phase}|${value}|${max}`;
  if (key !== shown) {
    shown = key;
    showNumber(value, max);
    body.classList.toggle("warn", !idle && value <= 5 && value > 2);
    body.classList.toggle("danger", !idle && value <= 2);
    body.classList.toggle("paused", phase === "paused");
    body.classList.toggle("expired", phase === "expired");
    setText($("buzzerText"), idle ? "Los" : "Weiter");
    buzzer.disabled = phase === "paused";
    $("pause").disabled = idle;
    $("pause").setAttribute("aria-label", phase === "paused" ? "Fortsetzen" : "Pause");
    $("stop").disabled = idle;
    if (phase === "running" && value <= 5 && value < max) {
      animateDisplay([{ transform: "scale(1.09)" }, { transform: "none" }], 320);
    }
  }

  if (dialog.open) {
    setText($("total"), formatTime(idle ? round.total : Date.now() - round.startedAt));
    setText($("turns"), String(round.turns));
    setText($("hint"), !idle && seconds !== round.turnSec ? "Gilt ab dem nächsten Zug." : "");
  }
}

/* ---------- Einstellungen ---------- */
function setSeconds(n) {
  seconds = clamp(n);
  store(KEY_SECONDS, seconds);
  render();
}

$("openSettings").addEventListener("click", () => {
  input.value = seconds;
  dialog.showModal();
  render();
});
$("closeSettings").addEventListener("click", () => dialog.close());
dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
dialog.addEventListener("close", () => { input.value = seconds; input.blur(); });

input.addEventListener("input", () => {
  input.value = input.value.replace(/\D/g, "");
  const n = Number(input.value);
  if (n >= MIN_SEC && n <= MAX_SEC) setSeconds(n);
});
input.addEventListener("change", () => {
  if (input.value) setSeconds(Number(input.value));
  input.value = seconds;
});
input.addEventListener("keydown", (e) => { if (e.key === "Enter") input.blur(); });

function step(delta) {
  setSeconds(delta > 0 ? (Math.floor(seconds / 5) + 1) * 5 : (Math.ceil(seconds / 5) - 1) * 5);
  input.value = seconds;
}
$("minus").addEventListener("click", () => step(-5));
$("plus").addEventListener("click", () => step(5));

/* ---------- Display anlassen ---------- */
let wakeLock = null;
let wakePending = false;

async function updateWakeLock() {
  if (!("wakeLock" in navigator)) return;
  if (round.phase === "idle") {
    wakeLock?.release().catch(() => {});
    wakeLock = null;
    return;
  }
  if (wakePending || (wakeLock && !wakeLock.released) || document.visibilityState !== "visible") return;
  wakePending = true;
  try {
    wakeLock = await navigator.wakeLock.request("screen");
  } catch {
    /* z. B. Stromsparmodus: nächster Versuch beim nächsten Tippen */
  }
  wakePending = false;
  if (round.phase === "idle") updateWakeLock();
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") { tick(); updateWakeLock(); }
});

/* ---------- Start ---------- */
document.addEventListener("touchstart", () => {}, { passive: true }); // aktiviert :active in iOS-Safari
render();
updateWakeLock();
setInterval(tick, 50);

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
