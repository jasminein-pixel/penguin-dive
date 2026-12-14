import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FREEZE_MS,
  MAX_DEPTH,
  RAIL_MARKS,
  ROUND_MS,
  ROUNDS,
  ZONES,
  type DiveAnswer,
  type Tier,
} from "./game";
import {
  dailyPrompts,
  depthOf,
  diveNumber,
  formatDate,
  gamesPlayed,
  gradeAnswer,
  loadDive,
  saveDive,
  shareText,
  skipAnswer,
  timeoutAnswer,
  todayKey,
  zoneFor,
  type Graded,
  type SavedDive,
} from "./engine";

type Screen = "intro" | "play" | "result";
type Feedback = Graded & { answer: string; timedOut: boolean; skipped: boolean };

type SubmitMode = "answer" | "timeout" | "skip";

const ITMEET_URL = "https://itmeet.kucc.ku.edu.np/";

const KIND: Record<Tier | "unlogged" | "trap", string> = {
  3: "said by the whole school",
  2: "clever",
  1: "rare",
  unlogged: "unlogged answer",
  trap: "the mascot disagrees",
};

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

function useTween(target: number, ms = 900) {
  const reduced = useReducedMotion();
  const [value, setValue] = useState(target);
  const fromRef = useRef(target);
  const shownRef = useRef(target);

  useEffect(() => {
    if (reduced) {
      fromRef.current = target;
      shownRef.current = target;
      setValue(target);
      return;
    }
    const from = fromRef.current;
    if (from === target) return;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, Math.max(0, (now - start) / ms));
      const eased = 1 - Math.pow(1 - p, 3);
      const next = from + (target - from) * eased;
      shownRef.current = next;
      setValue(next);
      if (p < 1) raf = requestAnimationFrame(tick);
      else fromRef.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms, reduced]);

  return Math.round(value);
}

function Snow() {
  const flakes = useMemo(
    () =>
      Array.from({ length: 32 }, (_, i) => {
        const seed = (i * 9301 + 49297) % 233280;
        const r = seed / 233280;
        return {
          left: `${(r * 103 + i * 3.1) % 100}%`,
          size: 1.5 + ((i * 7) % 4),
          duration: 14 + ((i * 13) % 18),
          delay: -((i * 17) % 30),
          opacity: 0.12 + ((i * 11) % 30) / 100,
          drift: `${((i % 5) - 2) * 22}px`,
        };
      }),
    [],
  );
  return (
    <div className="snow" aria-hidden="true">
      {flakes.map((f, i) => (
        <span
          key={i}
          style={{
            left: f.left,
            width: f.size,
            height: f.size,
            opacity: f.opacity,
            animationDuration: `${f.duration}s`,
            animationDelay: `${f.delay}s`,
            ["--drift" as string]: f.drift,
          }}
        />
      ))}
    </div>
  );
}

function Rail({ depth, compact = false }: { depth: number; compact?: boolean }) {
  const pct = Math.min(100, (depth / MAX_DEPTH) * 100);
  const zone = zoneFor(depth);
  return (
    <aside className={`rail${compact ? " rail--compact" : ""}`} aria-hidden={compact}>
      <div className="rail-head">
        <span className="rail-label">DEPTH</span>
        <span className="rail-value">
          {depth}
          <small>m</small>
        </span>
        <span className="rail-zone">{zone.name}</span>
      </div>
      <div className="rail-track">
        <div className="rail-ticks" />
        <div className="rail-fill" style={{ height: `${pct}%` }} />
        <div className="rail-knob" style={{ top: `${pct}%` }}>
          ❄
        </div>
        {RAIL_MARKS.map((mark) => (
          <span
            key={mark.at}
            className={`rail-mark rail-mark--${mark.side}`}
            style={{ top: `${mark.at}%` }}
          >
            {mark.text}
          </span>
        ))}
      </div>
      <div className="rail-foot">
        <span>SURFACE 0 m</span>
        <span>TRENCH 700 m</span>
      </div>
    </aside>
  );
}

export default function App() {
  const today = todayKey();
  const prompts = useMemo(() => dailyPrompts(today), [today]);
  const dive = useMemo(() => diveNumber(), []);
  const [saved, setSaved] = useState<SavedDive | null>(() => loadDive(today));
  const [screen, setScreen] = useState<Screen>(() => (loadDive(today) ? "result" : "intro"));
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<DiveAnswer[]>([]);
  const [score, setScore] = useState(0);
  const [entry, setEntry] = useState("");
  const [timeLeft, setTimeLeft] = useState(ROUND_MS);
  const [frozen, setFrozen] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [practice, setPractice] = useState(false);
  const [practiceResult, setPracticeResult] = useState<SavedDive | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [hidden, setHidden] = useState(false);
  const lockRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const shownDepth = useTween(score);

  const submit = useCallback(
    (raw: string, mode: SubmitMode = "answer") => {
      if (lockRef.current) return;
      lockRef.current = true;
      const prompt = prompts[index];
      const graded =
        mode === "timeout"
          ? timeoutAnswer(index)
          : mode === "skip"
            ? skipAnswer(index)
            : gradeAnswer(prompt, raw, index);
      const timedOut = mode === "timeout";
      const skipped = mode === "skip";
      const record: DiveAnswer = {
        prompt: prompt.text,
        answer: timedOut || skipped ? "" : raw.trim(),
        points: graded.points,
        verdict: KIND[graded.tier],
        line: graded.line,
        timedOut,
        skipped,
      };
      setAnswers((prev) => [...prev, record]);
      setScore((prev) => prev + record.points);
      setFeedback({ ...graded, answer: record.answer, timedOut, skipped });
      setEntry("");
    },
    [index, prompts],
  );

  useEffect(() => {
    const onVisibility = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(() => {
    if (screen !== "play" || feedback || hidden) return;
    const id = window.setInterval(() => setTimeLeft((t) => Math.max(0, t - 100)), 100);
    return () => window.clearInterval(id);
  }, [screen, feedback, index, hidden]);

  useEffect(() => {
    if (screen === "play" && !feedback && timeLeft <= 0) submit("", "timeout");
  }, [screen, feedback, timeLeft, submit]);

  useEffect(() => {
    if (screen === "play" && !feedback) inputRef.current?.focus();
  }, [screen, feedback, index]);

  useEffect(() => {
    if (!rulesOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setRulesOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rulesOpen]);

  const shownResult = practiceResult ?? saved;
  const depth =
    screen === "result" && shownResult ? shownResult.score : depthOf(answers);
  const zone = zoneFor(shownDepth);

  function begin(again = false) {
    setPractice(again);
    setPracticeResult(null);
    setScreen("play");
    setIndex(0);
    setAnswers([]);
    setScore(0);
    setEntry("");
    setTimeLeft(ROUND_MS);
    setFrozen(false);
    setFeedback(null);
    setCopied(false);
    lockRef.current = false;
  }

  function next() {
    if (!feedback) return;
    if (index + 1 >= ROUNDS) {
      const finalAnswers = answers;
      const total = depthOf(finalAnswers);
      const record: SavedDive = {
        date: today,
        dive,
        score: total,
        answers: finalAnswers,
      };
      if (practice) {
        setPracticeResult(record);
      } else {
        saveDive(record);
        setSaved(record);
      }
      setFeedback(null);
      setScreen("result");
      return;
    }
    lockRef.current = false;
    setFeedback(null);
    setIndex((i) => i + 1);
    setTimeLeft(ROUND_MS);
    setEntry("");
  }

  function backToReal() {
    setPractice(false);
    setPracticeResult(null);
    setSaved(loadDive(today));
    setScreen("result");
  }

  function freeze() {
    if (frozen || feedback) return;
    setFrozen(true);
    setTimeLeft((t) => Math.min(ROUND_MS + FREEZE_MS, t + FREEZE_MS));
  }

  async function copy() {
    if (!shownResult) return;
    try {
      await navigator.clipboard.writeText(shareText(shownResult));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  }

  const prompt = prompts[index];
  const seconds = Math.ceil(timeLeft / 1000);
  const low = timeLeft <= 7000;

  return (
    <div
      className="app"
      style={{ ["--depth" as string]: Math.min(1, depth / MAX_DEPTH) }}
    >
      <div className="backdrop" />
      <div className="backdrop-deep" />
      <div className="sun-glow" />
      <Snow />

      <header className="topbar">
        <div className="brand">
          <img className="brand-mark" src="/penguin.webp" alt="" />
          <span className="brand-name">PENGUIN DIVE</span>
        </div>
        <span className="brand-sub">the daily snowy dive</span>
        <div className="topbar-right">
          <span className="dive-no">dive #{dive}</span>
          <button className="link-btn" onClick={() => setRulesOpen(true)}>
            how to play
          </button>
        </div>
      </header>

      {screen === "intro" && (
        <main className="stage">
          <section className="hero">
            <div className="hero-copy">
              <p className="eyebrow">
                {formatDate(today)} · same seven prompts for everyone
              </p>
              <h1 className="hero-title">
                <span>Penguin</span>
                <span className="outline">Dive</span>
              </h1>
              <p className="tagline">the daily snowy dive</p>
              <p className="hero-lede">
                Seven prompts. Twenty-five seconds each.{" "}
                <span className="hl">Rare answers dive deeper.</span> The
                obvious ones float.
              </p>
              <div className="hero-actions">
                <button className="cta" onClick={() => begin()}>
                  <span aria-hidden="true">▼</span> Begin the dive
                  <span aria-hidden="true">▼</span>
                </button>
              </div>
              <p className="hero-meta">
                7 prompts · 25 s each · 700 m to the trench floor
              </p>
              <p className="hero-meta dim">
                One dive a day. The ice resets at midnight.
              </p>
            </div>

            <div className="hero-art">
              <div className="halo" />
              <img
                className="mascot"
                src="/penguin.webp"
                alt="The Penguin Dive mascot: a blue penguin in sunglasses, holding a teal snowflake"
              />
              <span className="flake flake-a" aria-hidden="true">
                ❄
              </span>
              <span className="flake flake-b" aria-hidden="true">
                ❄
              </span>
              <span className="flake flake-c" aria-hidden="true">
                ❄
              </span>
              <p className="art-caption">
                one snowflake per dive · it buys you ten more seconds
              </p>
            </div>
          </section>
        </main>
      )}

      {screen === "play" && (
        <main className="stage stage--play">
          <div className="play-head">
            <p className="eyebrow">
              prompt {String(index + 1).padStart(2, "0")} / {ROUNDS} ·{" "}
              {depth} m down
            </p>
            <div className="dots" aria-hidden="true">
              {Array.from({ length: ROUNDS }, (_, i) => (
                <span
                  key={i}
                  className={`dot${i < index ? " dot--done" : ""}${
                    i === index ? " dot--now" : ""
                  }`}
                />
              ))}
            </div>
          </div>

          <div className="play-grid">
            <Rail depth={shownDepth} />

            <section className="panel">
              <div className="panel-top">
                <span className="chip">❄ {zone.name}</span>
                <span className={`clock${low && !feedback ? " clock--low" : ""}`}>
                  {feedback ? "—" : hidden ? "paused" : `${seconds}s`}
                </span>
              </div>

              <div className="timer" aria-hidden="true">
                <span
                  className={`timer-fill${low ? " timer-fill--low" : ""}`}
                  style={{ width: feedback ? "0%" : `${(timeLeft / ROUND_MS) * 100}%` }}
                />
              </div>

              <div className="panel-mid">
                <h2 className="question">{prompt.text}</h2>

                {!feedback ? (
                <form
                  className="answer-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    submit(entry);
                  }}
                >
                  <label className="sr-only" htmlFor="answer">
                    {prompt.text}
                  </label>
                  <input
                    id="answer"
                    ref={inputRef}
                    className="answer-input"
                    value={entry}
                    onChange={(e) => setEntry(e.target.value)}
                    placeholder="type your answer…"
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    maxLength={48}
                  />
                  <button className="dive-btn" type="submit" disabled={!entry.trim()}>
                    dive ↓
                  </button>
                </form>
              ) : (
                <div className={`verdict verdict--${feedback.tier}`} role="status">
                  <p className="verdict-answer">
                    {feedback.timedOut
                      ? "no answer"
                      : feedback.skipped
                        ? "skipped"
                        : `“${feedback.answer}”`}
                  </p>
                  <p className="verdict-points">
                    +{feedback.points}
                    <small>m</small>
                  </p>
                  <p className="verdict-kind">
                    {feedback.timedOut
                      ? "the clock ran out"
                      : feedback.skipped
                        ? "you skipped it"
                        : KIND[feedback.tier]}
                  </p>
                  <p className="verdict-line">{feedback.line}</p>
                  <button className="next-btn" onClick={next}>
                    {index + 1 >= ROUNDS ? "see how deep you got →" : "next prompt →"}
                  </button>
                </div>
              )}
              </div>
              {!feedback && (
                <p className="hint">one snowflake per dive · no second chances</p>
              )}

              <div className="panel-foot">
                <button
                  className={`freeze${frozen ? " freeze--spent" : ""}`}
                  onClick={freeze}
                  disabled={frozen || !!feedback}
                  title="The mascot's snowflake buys 10 seconds, once per dive"
                >
                  <span aria-hidden="true">❄</span>
                  {frozen ? "snowflake spent" : "freeze time +10s"}
                </button>
                {!feedback && (
                  <button className="skip" onClick={() => submit("", "skip")}>
                    skip
                  </button>
                )}
                <span className="mini-mascot" aria-hidden="true">
                  <img src="/penguin.webp" alt="" />
                </span>
              </div>
            </section>
          </div>
        </main>
      )}

      {screen === "result" && shownResult && (
        <main className="stage stage--result">
          <section className="result">
            <p className="eyebrow">
              dive #{shownResult.dive} · {formatDate(shownResult.date)}
              {practice && <span className="practice-tag">practice · not saved</span>}
            </p>
            <p className="result-lead">you reached</p>
            <p className="result-depth">
              <span>{shownResult.score}</span>
              <small>m</small>
            </p>
            <h2 className="result-zone">{zoneFor(shownResult.score).name}</h2>
            <p className="result-copy">{zoneFor(shownResult.score).copy}</p>
            <p className="result-stats">
              <span className="stat-rare">
                {shownResult.answers.filter((a) => a.points >= 100).length} rare
              </span>
              <span>
                {shownResult.answers.filter((a) => a.points === 70).length} clever
              </span>
              <span>
                {shownResult.answers.filter((a) => a.points === 40).length} obvious
              </span>
              <span>
                {shownResult.answers.filter((a) => a.points === 0).length} misfires
              </span>
            </p>

            <ol className="recap">
              {shownResult.answers.map((a, i) => (
                <li key={i} className="recap-row">
                  <span className="recap-no">{String(i + 1).padStart(2, "0")}</span>
                  <span className="recap-q">{a.prompt}</span>
                  <span className={`recap-a${a.points === 0 ? " recap-a--zero" : ""}`}>
                    {a.timedOut || a.skipped ? "—" : a.answer}
                  </span>
                  <span className={`recap-p${a.points >= 100 ? " recap-p--rare" : ""}`}>
                    {a.points} m
                  </span>
                </li>
              ))}
            </ol>

            <div className="result-actions">
              <button className="cta cta--small" onClick={copy}>
                {copied ? "copied ✓" : "copy your result"}
              </button>
              {practice ? (
                <button className="link-btn" onClick={backToReal}>
                  back to your real result
                </button>
              ) : (
                <button className="link-btn" onClick={() => begin(true)}>
                  dive today again (practice)
                </button>
              )}
              <button className="link-btn" onClick={() => setRulesOpen(true)}>
                how to play
              </button>
            </div>

            <a
              className="itmeet"
              href={ITMEET_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span className="itmeet-eyebrow">you did great today</span>
              <span className="itmeet-title">
                See if your rarest answer holds up at IT Meet ↗
              </span>
              <span className="itmeet-copy">
                IT Meet is the national tech festival of Kathmandu University
                Computer Club: hackfest, gaming, project expo. Copy your result,
                compare depth with the crowd, and see what is on this year.
              </span>
              <span className="itmeet-url">itmeet.kucc.ku.edu.np</span>
            </a>

            <p className="hero-meta dim">
              {practice
                ? "practice does not count · the daily dive stays one a day"
                : `one dive a day · come back tomorrow for dive #${shownResult.dive + 1} · ${
                    gamesPlayed() > 1
                      ? `${gamesPlayed()} dives logged on this device`
                      : "first dive logged"
                  }`}
            </p>
          </section>

          <aside className="result-art" aria-hidden="true">
            <div className="halo halo--small" />
            <img className="mascot mascot--small" src="/penguin.webp" alt="" />
          </aside>
        </main>
      )}

      <footer className="foot">
        <span>❄ penguin dive · a daily game</span>
        <span className="foot-dim">700 m is the trench floor. Nobody has touched it.</span>
        <a
          className="foot-dim foot-link"
          href={ITMEET_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          presented for IT Meet ↗
        </a>
      </footer>

      {rulesOpen && (
        <div className="modal" role="dialog" aria-modal="true" aria-label="How to play">
          <div className="modal-card">
            <div className="modal-head">
              <h2>how to play</h2>
              <button className="close" onClick={() => setRulesOpen(false)} aria-label="Close">
                ✕
              </button>
            </div>
            <ul className="rules">
              <li>7 prompts a day. Same for everyone.</li>
              <li>25 seconds to name one thing.</li>
              <li>Rare answers score big. Obvious ones float.</li>
              <li>
                The school checks what kind of thing you named. A wrong one (red for a
                blue prompt, a whale for a fish) scores 0 m.
              </li>
              <li>The pick that feels clever? The school thought of it too.</li>
              <li>Every point is one metre down. 700 m is the trench floor.</li>
              <li>The snowflake freezes the clock once: +10 seconds.</li>
              <li>One dive a day. No second chances.</li>
            </ul>
            {ZONES.length > 0 && (
              <div className="zones">
                {ZONES.map((z) => (
                  <span key={z.name} className="zone-pill">
                    {z.name} · {z.max} m
                  </span>
                ))}
              </div>
            )}
            <button className="cta cta--small" onClick={() => setRulesOpen(false)}>
              back to the ice
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
