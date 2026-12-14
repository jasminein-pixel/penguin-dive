import {
  LINES,
  MAX_DEPTH,
  POINTS,
  PROMPT_POOL,
  ROUNDS,
  UNLOGGED_POINTS,
  ZONES,
  type DiveAnswer,
  type Prompt,
  type Tier,
} from "./game";

/* ---------- daily seed ---------- */

const EPOCH = Date.UTC(2026, 0, 1);

export function todayKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function diveNumber(now = new Date()): number {
  const start = new Date(EPOCH);
  const day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.floor((day - start.getTime()) / 86_400_000);
  return 148 + Math.max(0, diff);
}

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAY_MS = 86_400_000;

function dayIndex(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - EPOCH) / DAY_MS);
}

function shuffle<T>(list: T[], random: () => number): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/** Prompts already used in the last two dives. Today never repeats them. */
const RECENT_DIVES = 2;

/**
 * One dive per day, built in order from day 0, so each day can look back at the
 * two dives before it. A prompt that appeared in the last two dives is taken out
 * of today's pool, so no prompt comes back within three dives.
 */
const SERIES: Prompt[][] = [];

function seriesFor(day: number): Prompt[] {
  if (day < 0) {
    const random = rng(hash(`penguin-dive:day:${day}`));
    return shuffle([...PROMPT_POOL], random).slice(0, ROUNDS);
  }
  while (SERIES.length <= day) {
    const d = SERIES.length;
    const random = rng(hash(`penguin-dive:day:${d}`));
    const recent = new Set(SERIES.slice(-RECENT_DIVES).flat().map((p) => p.id));
    let pool = PROMPT_POOL.filter((p) => !recent.has(p.id));
    if (pool.length < ROUNDS) pool = [...PROMPT_POOL];
    SERIES.push(shuffle(pool, random).slice(0, ROUNDS));
  }
  return SERIES[day];
}

/** Same seven prompts for everyone, every dive of the day. */
export function dailyPrompts(key = todayKey()): Prompt[] {
  return seriesFor(dayIndex(key));
}

/* ---------- answer matching ---------- */

const STOPWORDS = /\b(the|a|an|some|of|in|on|at|my|your)\b/g;

/** Crude English singular, so "blueberries" and "blueberry" meet. */
function singular(word: string): string {
  if (word.length <= 3) return word;
  if (/ies$/.test(word)) return `${word.slice(0, -3)}y`;
  if (/(ches|shes|sses|xes|zes|oes)$/.test(word)) return word.slice(0, -2);
  if (/[^su]s$/.test(word)) return word.slice(0, -1);
  return word;
}

export function normalize(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(STOPWORDS, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map(singular)
    .join(" ");
}

/**
 * Find the best accepted form in the answer. An exact match wins. Otherwise a
 * whole phrase inside a longer answer counts, so "a big blue whale" still hits
 * "blue whale". Longer forms win, so "whale shark" beats "whale".
 */
function findForm(input: string, candidates: string[]): string | null {
  let best: string | null = null;
  for (const candidate of candidates) {
    const form = normalize(candidate);
    if (!form) continue;
    if (input === form) return form;
    if (form.length >= 3 && ` ${input} `.includes(` ${form} `)) {
      if (!best || form.length > best.length) best = form;
    }
  }
  return best;
}

const NON_ANSWERS = new Set([
  "idk",
  "dunno",
  "dont know",
  "do not know",
  "no idea",
  "nothing",
  "none",
  "n a",
  "na",
  "anything",
  "something",
  "stuff",
  "thing",
  "test",
  "help",
]);

/** Every colour word, grouped. Only the prompts that ask for a colour use it. */
const COLORS: Record<string, string> = {
  red: "red",
  scarlet: "red",
  crimson: "red",
  ruby: "red",
  maroon: "red",
  orange: "orange",
  tangerine: "orange",
  yellow: "yellow",
  gold: "yellow",
  golden: "yellow",
  mustard: "yellow",
  green: "green",
  emerald: "green",
  lime: "green",
  olive: "green",
  jade: "green",
  blue: "blue",
  navy: "blue",
  azure: "blue",
  cobalt: "blue",
  cerulean: "blue",
  indigo: "blue",
  teal: "blue",
  cyan: "blue",
  turquoise: "blue",
  sapphire: "blue",
  aqua: "blue",
  ultramarine: "blue",
  purple: "purple",
  violet: "purple",
  lavender: "purple",
  magenta: "purple",
  lilac: "purple",
  pink: "pink",
  fuchsia: "pink",
  brown: "brown",
  tan: "brown",
  beige: "brown",
  black: "black",
  ebony: "black",
  onyx: "black",
  charcoal: "black",
  white: "white",
  ivory: "white",
  pearl: "white",
  cream: "white",
  porcelain: "white",
  grey: "grey",
  gray: "grey",
  silver: "grey",
  slate: "grey",
};

/* ---------- gibberish ---------- */

/** "qwertyuiop", "asdfghjkl", "zxcvbnm": four keys in a row on a keyboard. */
const KEYBOARD_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];

/** Real words that do have long consonant runs. */
const ROUGH_WORDS = new Set(["strengths", "lengths", "angsts", "twelfths", "hundredths"]);

function onKeyboardRun(word: string): boolean {
  return KEYBOARD_ROWS.some((row) => {
    for (let i = 0; i + 4 <= word.length; i++) {
      if (row.includes(word.slice(i, i + 4))) return true;
    }
    return false;
  });
}

/**
 * True when a word is typing, not an answer: no vowel, the same letter three
 * times, five consonants in a row, or four keys in a row on the keyboard.
 */
function gibberish(input: string): boolean {
  const words = input.split(" ").filter(Boolean);
  if (!words.length) return true;
  return words.some((word) => {
    const letters = word.replace(/[^a-z]/g, "");
    if (letters.length < 3) return false;
    if (!/[aeiouy]/.test(letters)) return true;
    if (/(.)\1\1/.test(letters)) return true;
    if (!ROUGH_WORDS.has(letters) && /[^aeiouy]{5,}/.test(letters)) return true;
    return onKeyboardRun(letters);
  });
}

function colorOf(input: string): { word: string; color: string } | null {
  for (const word of input.split(" ")) {
    const color = COLORS[word];
    if (color) return { word, color };
  }
  return null;
}

export type Graded = {
  label: string;
  points: number;
  tier: Tier | "unlogged" | "trap";
  line: string;
};

function pickLine(kind: Tier | "unlogged" | "trap" | "timeout" | "skip", seed: number) {
  const list = LINES[kind];
  return list[seed % list.length];
}

function wrong(line: string): Graded {
  return { label: "", points: 0, tier: "trap", line };
}

export function gradeAnswer(prompt: Prompt, raw: string, seed: number): Graded {
  const input = normalize(raw);
  const shown = raw.trim();

  /* 1. the school's ledger: a known answer, wrong or right */
  let hit: { answer: Prompt["answers"][number]; form: string } | null = null;
  for (const answer of prompt.answers) {
    const form = findForm(input, [answer.label, ...(answer.aliases ?? [])]);
    if (!form) continue;
    if (!hit || form.length > hit.form.length) hit = { answer, form };
  }

  if (hit) {
    if (hit.answer.points === 0) {
      return {
        label: hit.answer.label,
        points: 0,
        tier: "trap",
        line: hit.answer.note ?? pickLine("trap", seed),
      };
    }
    const tier = hit.answer.tier ?? 2;
    return {
      label: hit.answer.label,
      points: hit.answer.points ?? POINTS[tier],
      tier,
      line: pickLine(tier, seed),
    };
  }

  /* 2. the right shape, the wrong thing: "red" for a blue prompt, "whale" for a fish */
  for (const rule of prompt.rejects ?? []) {
    if (rule.match.some((m) => normalize(m) === input)) {
      return wrong(rule.note.replace(/\{answer\}/g, shown));
    }
  }

  if (prompt.color) {
    const found = colorOf(input);
    if (found && found.color !== prompt.color) {
      return wrong(
        `That is ${found.word}, not ${prompt.color}. The school does not look up.`,
      );
    }
  }

  /* 3. no answer at all, or a word that is only typing */
  if (input.length < 2 || NON_ANSWERS.has(input) || /^\d+$/.test(input)) {
    return wrong("That is not an answer. The water takes the metre back.");
  }

  if (gibberish(input)) {
    return wrong(`“${shown}” is not a word. The school does not write it down.`);
  }

  /* 4. valid words the ledger does not hold yet */
  return {
    label: shown,
    points: UNLOGGED_POINTS,
    tier: "unlogged",
    line: pickLine("unlogged", seed),
  };
}

export function timeoutAnswer(seed: number): Graded {
  return { label: "", points: 0, tier: "trap", line: pickLine("timeout", seed) };
}

export function skipAnswer(seed: number): Graded {
  return { label: "", points: 0, tier: "trap", line: pickLine("skip", seed) };
}

/* ---------- depth ---------- */

export function zoneFor(depth: number) {
  return ZONES.find((z) => depth <= z.max) ?? ZONES[ZONES.length - 1];
}

export function depthOf(answers: DiveAnswer[]): number {
  return Math.min(MAX_DEPTH, answers.reduce((sum, a) => sum + a.points, 0));
}

/* ---------- storage ---------- */

const KEY = "penguin-dive:v1";
const GAMES_KEY = "penguin-dive:games";
const FIRST_DAY_KEY = "penguin-dive:first-day";

export type SavedDive = {
  date: string;
  dive: number;
  score: number;
  answers: DiveAnswer[];
};

export function loadDive(key = todayKey()): SavedDive | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as SavedDive;
    return saved.date === key ? saved : null;
  } catch {
    return null;
  }
}

export function saveDive(dive: SavedDive) {
  try {
    localStorage.setItem(KEY, JSON.stringify(dive));
    const count = Number(localStorage.getItem(GAMES_KEY) ?? "0") + 1;
    localStorage.setItem(GAMES_KEY, String(count));
    if (!localStorage.getItem(FIRST_DAY_KEY)) {
      localStorage.setItem(FIRST_DAY_KEY, dive.date);
    }
  } catch {
    /* private mode, no problem */
  }
}

export function gamesPlayed(): number {
  try {
    return Number(localStorage.getItem(GAMES_KEY) ?? "0");
  } catch {
    return 0;
  }
}

export function shareText(dive: SavedDive): string {
  const zone = zoneFor(dive.score);
  return [
    `Penguin Dive #${dive.dive} — ${dive.score} m`,
    `${zone.name} · ${dive.answers.filter((a) => a.points >= 100).length}/7 rare answers`,
    "The daily snowy dive.",
  ].join("\n");
}

export function formatDate(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}
