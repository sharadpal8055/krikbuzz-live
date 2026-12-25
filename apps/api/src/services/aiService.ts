import { Ball, Match, type IBall } from "../models";
import { getClientCount, broadcastEvent } from "../ws/hub";
import {
  registerBallCreatedHook,
  registerInningsEndedHook,
  type BallCreatedMeta,
  type InningsEndedEvent,
} from "./simulator";
import {
  buildInningsSnapshot,
  buildMatchData,
  verifyAnswerNumbers,
  verifyTextAgainstAllowedNumbers,
  type MatchData,
} from "./statsEngine";

export const REFUSAL_MESSAGE =
  "I can only answer using the current live match data, and there isn't information to answer that question.";

const CANNOT_ANSWER_TOKEN = "CANNOT_ANSWER";

const modelCooldownUntil = new Map<string, number>();
const lastCommentaryLlmAt = new Map<string, number>();

interface GeminiConfig {
  apiKey: string;
  models: string[];
  timeoutMs: number;
}

interface GeminiErrorPayload {
  error?: {
    status?: string;
    message?: string;
    details?: Array<{ retryDelay?: string }>;
  };
}

function getGeminiConfig(): GeminiConfig {
  const apiKey = (process.env.GEMINI_API_KEY ?? "").trim();
  const primary = (process.env.GEMINI_MODEL ?? "").trim().replace(/^models\//, "");
  const fallbacks = (process.env.GEMINI_FALLBACK_MODELS ?? "")
    .split(",")
    .map((s) => s.trim().replace(/^models\//, ""))
    .filter(Boolean);
  const models = [...new Set([primary, ...fallbacks].filter(Boolean))];
  const parsedTimeout = Number(process.env.GEMINI_TIMEOUT_MS);
  const timeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : 3000;

  return { apiKey, models, timeoutMs };
}

function getCommentaryMinIntervalMs(): number {
  const raw = process.env.AI_COMMENTARY_MIN_INTERVAL_MS;
  if (raw !== undefined && raw.trim() !== "") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return 60_000; // max 1 AI commentary call/min per match when watched
}

function hasUsableGeminiConfig(cfg: GeminiConfig): boolean {
  if (!cfg.apiKey || cfg.models.length === 0) return false;
  const lower = cfg.apiKey.toLowerCase();
  if (lower.startsWith("your_") || lower.startsWith("replace_") || lower.length < 15) {
    return false;
  }
  return true;
}

function parseRetryDelayMs(
  retryAfterHeader: string | null,
  body: GeminiErrorPayload | null
): number | null {
  if (retryAfterHeader) {
    const secs = Number(retryAfterHeader.trim());
    if (Number.isFinite(secs) && secs > 0) return secs * 1000;
  }
  for (const detail of body?.error?.details ?? []) {
    if (typeof detail.retryDelay === "string") {
      const m = detail.retryDelay.match(/^(\d+(?:\.\d+)?)s$/);
      if (m) return Number(m[1]) * 1000;
    }
  }
  return null;
}

function computeCooldownMs(
  status: number,
  retryAfterHeader: string | null,
  body: GeminiErrorPayload | null
): number {
  if (status === 404) return 60 * 60_000; // retired/missing model -> skip 1h
  if (status === 429) {
    const parsed = parseRetryDelayMs(retryAfterHeader, body);
    const raw = parsed ?? 5 * 60_000;
    return Math.min(Math.max(raw, 60_000), 15 * 60_000); // 1m..15m so recovery needs no redeploy
  }
  if (status === 400 || status === 401 || status === 403) return 15 * 60_000;
  if (status >= 500) return 60_000;
  return 60_000;
}

interface GeminiCallParams {
  systemInstruction: string;
  prompt: string;
  temperature?: number;
  maxOutputTokens?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
}

async function callGemini(params: GeminiCallParams): Promise<string | null> {
  const cfg = getGeminiConfig();
  if (!hasUsableGeminiConfig(cfg)) return null;

  const overallTimeout = params.timeoutMs ?? cfg.timeoutMs;
  const deadline = Date.now() + overallTimeout;

  for (const model of cfg.models) {
    const now = Date.now();
    const cooldownEnd = modelCooldownUntil.get(model) ?? 0;
    if (now < cooldownEnd) continue;

    const remaining = deadline - now;
    if (remaining <= 100) break;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), remaining);

    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent`;

      const generationConfig: Record<string, unknown> = {
        temperature: params.temperature ?? 0,
        maxOutputTokens: params.maxOutputTokens ?? 220,
      };
      if (params.jsonMode) {
        generationConfig.responseMimeType = "application/json";
      }

      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": cfg.apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: params.systemInstruction }] },
          contents: [{ role: "user", parts: [{ text: params.prompt }] }],
          generationConfig,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as GeminiErrorPayload | null;
        const cooldownMs = computeCooldownMs(
          res.status,
          res.headers.get("retry-after"),
          errBody
        );
        modelCooldownUntil.set(model, Date.now() + cooldownMs);

        const rawMsg = (errBody?.error?.message ?? "").replace(/\s+/g, " ").trim();
        const shortMsg = rawMsg ? ` (${rawMsg.slice(0, 120)})` : "";
        console.warn(
          `[ai] Gemini model '${model}' returned HTTP ${res.status}${shortMsg}; cooling down ${Math.round(
            cooldownMs / 1000
          )}s`
        );
        continue;
      }

      const json = (await res.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ text?: string; thought?: boolean }>;
          };
        }>;
      };
      const parts = json.candidates?.[0]?.content?.parts ?? [];
      const text = parts
        .filter((p) => p.thought !== true && typeof p.text === "string")
        .map((p) => p.text ?? "")
        .join("")
        .trim();

      if (text) return text;
    } catch (err) {
      const reason =
        err instanceof Error && err.name === "AbortError"
          ? `timeout after ${remaining}ms`
          : err instanceof Error
            ? err.message
            : "unknown error";
      console.warn(`[ai] Gemini call failed on '${model}': ${reason}`);
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// 1. Vivid Deterministic & Rate-Limited LLM Ball Commentary
// ---------------------------------------------------------------------------

export function buildVividFallbackCommentary(ball: IBall): string {
  const score = `${ball.scoreboardSnapshot.runs}/${ball.scoreboardSnapshot.wickets}`;
  if (ball.isWicket) {
    const how = (ball.wicketType ?? "OUT").toLowerCase().replace("_", " ");
    return `${ball.label}: HUGE WICKET! ${ball.bowler} sends ${ball.batter} packing (${how}). Score stands at ${score}.`;
  }
  if (ball.extraType === "WD") {
    return `${ball.label}: Too wide from ${ball.bowler} — umpire signals wide (${ball.extras} extra). Score moves to ${score}.`;
  }
  if (ball.extraType === "NB") {
    return `${ball.label}: Overstepped! No-ball from ${ball.bowler}, ${ball.totalRuns} total run(s) added. Score: ${score}.`;
  }
  if (ball.runsOffBat === 6) {
    return `${ball.label}: BOOM! ${ball.batter} smashes ${ball.bowler} for SIX! Total climbs to ${score}.`;
  }
  if (ball.runsOffBat === 4) {
    return `${ball.label}: CRACKING SHOT! ${ball.batter} races away for FOUR off ${ball.bowler}. Score: ${score}.`;
  }
  if (ball.runsOffBat === 0) {
    return `${ball.label}: Dot ball! Disciplined line from ${ball.bowler} keeps ${ball.batter} quiet at ${score}.`;
  }
  return `${ball.label}: Smart batting — ${ball.batter} collects ${ball.runsOffBat} run(s) off ${ball.bowler} (${score}).`;
}

function buildBallAllowedNumbers(ball: IBall): Set<string> {
  const allowed = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v === "number" && Number.isFinite(v)) {
      allowed.add(String(v));
      if (!Number.isInteger(v)) allowed.add(v.toFixed(2));
    } else if (typeof v === "string") {
      for (const m of v.match(/\d+(?:\.\d+)?/g) ?? []) {
        allowed.add(m);
        allowed.add(String(Number(m)));
      }
    }
  };
  add(ball.label);
  add(ball.over);
  add(ball.ballInOver);
  add(ball.runsOffBat);
  add(ball.extras);
  add(ball.totalRuns);
  add(ball.scoreboardSnapshot.runs);
  add(ball.scoreboardSnapshot.wickets);
  add(ball.scoreboardSnapshot.overs);
  add(ball.scoreboardSnapshot.runRate);
  add(ball.scoreboardSnapshot.innings);
  add(ball.scoreboardSnapshot.target);
  return allowed;
}

async function generateCommentaryForBall(
  matchId: string,
  ball: IBall,
  meta?: BallCreatedMeta
): Promise<void> {
  // Active-watcher guard: never spend LLM tokens if nobody is watching
  if (getClientCount(matchId) === 0) return;

  let text = buildVividFallbackCommentary(ball);
  let source: "llm" | "fallback" = "fallback";

  // Quota-protection cooldown: reserve Free Tier RPD for Ask Match & live summaries
  const now = Date.now();
  const minIntervalMs = getCommentaryMinIntervalMs();
  const shouldCallLlm = now - (lastCommentaryLlmAt.get(matchId) ?? 0) >= minIntervalMs;

  if (shouldCallLlm) {
    lastCommentaryLlmAt.set(matchId, now);

    const singleBallPayload = {
      ...(meta?.battingTeam ? { battingTeam: meta.battingTeam } : {}),
      ...(meta?.bowlingTeam ? { bowlingTeam: meta.bowlingTeam } : {}),
      label: ball.label,
      batter: ball.batter,
      bowler: ball.bowler,
      runsOffBat: ball.runsOffBat,
      extras: ball.extras,
      totalRuns: ball.totalRuns,
      extraType: ball.extraType,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType,
      score: `${ball.scoreboardSnapshot.runs}/${ball.scoreboardSnapshot.wickets}`,
      overs: ball.scoreboardSnapshot.overs,
      innings: ball.scoreboardSnapshot.innings,
      target: ball.scoreboardSnapshot.target,
    };

    const llmText = await callGemini({
      systemInstruction:
        "You are a crisp, energetic cricket broadcaster. Write ONE short commentary line (max 22 words) describing ONLY the single ball JSON provided. Use only the team names from BALL_DATA; never mention national teams or IPL franchises. Do not invent speeds, shot distances, player stats, or any numbers not present in the JSON.",
      prompt: `BALL_DATA=${JSON.stringify(singleBallPayload)}`,
      temperature: 0.4,
      maxOutputTokens: 70,
    });

    if (llmText) {
      const clean = llmText.replace(/^["']|["']$/g, "").replace(/\s+/g, " ").trim();
      const check = verifyTextAgainstAllowedNumbers(clean, buildBallAllowedNumbers(ball));
      const leakedRealTeam =
        /\b(india|pakistan|australia|england|mumbai indians|royal challengers|rcb|csk|mi)\b/i.test(
          clean
        );
      if (clean.length > 0 && clean.length <= 220 && check.ok && !leakedRealTeam) {
        text = clean;
        source = "llm";
      } else if (leakedRealTeam) {
        console.warn(`[ai] Blocked commentary mentioning external team: "${clean}"`);
      }
    }
  }

  await Ball.updateOne(
    { matchId, seq: ball.seq },
    { $set: { commentary: text, commentarySource: source } }
  ).catch((err) => console.error("[ai] Failed to update ball commentary:", err));

  broadcastEvent(matchId, "commentary", {
    matchId,
    seq: ball.seq,
    text,
    source,
  });
}

let commentaryHookRegistered = false;
export function initAiCommentaryHook(): void {
  if (commentaryHookRegistered) return;
  commentaryHookRegistered = true;
registerBallCreatedHook((matchId, ball, meta) => {
    void generateCommentaryForBall(matchId, ball, meta);
  });
  console.log("[ai] Non-blocking ball commentary hook registered");
}

// ---------------------------------------------------------------------------
// 2. Grounded Ask the Match Q&A (temperature: 0 + numeric verifier)
// ---------------------------------------------------------------------------

const OUT_OF_SCOPE_PATTERNS: RegExp[] = [
  /\b(weather|temperature|rain|humidity|forecast|climate|wind)\b/i,
  /\b(ticket|tickets|price|cost|salary|contract|net worth|age|wife|girlfriend|birthday)\b/i,
  /\b(umpire|referee|pitch report|toss|stadium|venue|city|country|crowd|attendance)\b/i,
  /\b(world cup|ipl\s+20\d{2}|yesterday|last year|next match|schedule|points table)\b/i,
  /\b(president|prime minister|stock|bitcoin|crypto|movie|recipe|joke|poem|code)\b/i,
];

export function answerFromMatchData(
  question: string,
  data: MatchData
): { answer: string; refused: boolean } {
  const q = question.trim().toLowerCase();

  for (const rx of OUT_OF_SCOPE_PATTERNS) {
    if (rx.test(q)) {
      return { answer: REFUSAL_MESSAGE, refused: true };
    }
  }

  if (/\b(top|highest|leading|best)\s+(scorer|batter|batsman|run)\b|\bmost runs\b/.test(q)) {
    if (!data.topScorer) {
      return { answer: "No batter has scored yet in this innings.", refused: false };
    }
    const b = data.topScorer;
    return {
      answer: `${b.name} is the top scorer with ${b.runs} runs off ${b.balls} balls (${b.fours} fours, ${b.sixes} sixes, SR ${b.strikeRate}).`,
      refused: false,
    };
  }

  if (/\b(top|highest|leading|best)\s+bowler\b|\bmost wickets\b|\bbest figures\b/.test(q)) {
    if (!data.topBowler) {
      return { answer: "No bowling figures have been recorded yet in this innings.", refused: false };
    }
    const bw = data.topBowler;
    return {
      answer: `${bw.name} leads the bowling with ${bw.wickets} wicket(s) for ${bw.runsConceded} runs in ${bw.overs} overs (economy ${bw.economy}).`,
      refused: false,
    };
  }

  if (/\b(required|rrr|need|runs needed|balls left|balls remaining)\b/.test(q)) {
    if (data.score.target === null || data.score.runsNeeded === null) {
      return {
        answer: `This is the 1st innings (${data.battingTeam} ${data.score.runs}/${data.score.wickets} in ${data.score.overs} overs), so no target has been set yet.`,
        refused: false,
      };
    }
    return {
      answer: `${data.battingTeam} need ${data.score.runsNeeded} runs off ${data.score.ballsRemaining} balls to chase ${data.score.target} (RRR ${data.score.requiredRunRate}).`,
      refused: false,
    };
  }

  if (/\b(run rate|crr)\b/.test(q)) {
    return {
      answer: `${data.battingTeam}'s current run rate is ${data.score.runRate} at ${data.score.runs}/${data.score.wickets} (${data.score.overs} overs).`,
      refused: false,
    };
  }

  if (/\b(extra|extras|wide|wides|no ball|no-ball)\b/.test(q)) {
    return {
      answer: `Total extras: ${data.extras.total} (${data.extras.wides} wides, ${data.extras.noBalls} no-balls).`,
      refused: false,
    };
  }

  if (/\b(boundary|boundaries|fours|sixes|4s|6s)\b/.test(q)) {
    return {
      answer: `${data.battingTeam} have hit ${data.boundaries.fours} fours and ${data.boundaries.sixes} sixes in this innings.`,
      refused: false,
    };
  }

  if (/\b(fall of wicket|fow|who got out|dismissal|dismissals)\b/.test(q)) {
    if (data.fallOfWickets.length === 0) {
      return {
        answer: `No wickets have fallen yet in innings ${data.innings}.`,
        refused: false,
      };
    }
    const list = data.fallOfWickets
      .map((w) => `${w.wicketNumber}-${w.score} (${w.batter}, ${w.label})`)
      .join(", ");
    return {
      answer: `Fall of wickets: ${list}.`,
      refused: false,
    };
  }

  if (/\b(first innings|1st innings)\b/.test(q)) {
    if (!data.firstInningsScore) {
      return {
        answer: `The 1st innings is currently underway: ${data.battingTeam} ${data.score.runs}/${data.score.wickets} (${data.score.overs} overs).`,
        refused: false,
      };
    }
    const fi = data.firstInningsScore;
    return {
      answer: `${fi.team} posted ${fi.runs}/${fi.wickets} in ${fi.overs} overs during the 1st innings.`,
      refused: false,
    };
  }

  if (/\b(last over|recent over|previous over|over summary)\b/.test(q)) {
    const ov = data.recentOvers[data.recentOvers.length - 1];
    if (!ov) {
      return { answer: "No over data is available yet for this innings.", refused: false };
    }
    return {
      answer: `Over ${ov.over}: ${ov.runs} run(s), ${ov.wickets} wicket(s) (${ov.balls.join(" ")}).`,
      refused: false,
    };
  }

  if (/\b(last ball|latest ball|previous ball)\b/.test(q)) {
    const lb = data.lastBall;
    if (!lb) {
      return { answer: "No delivery has been bowled yet in this innings.", refused: false };
    }
    const outcome = lb.isWicket ? "wicket" : `${lb.totalRuns} run(s)`;
    return {
      answer: `Last ball (${lb.label}): ${lb.bowler} to ${lb.batter} — ${outcome}.`,
      refused: false,
    };
  }

  if (/\b(striker|non-striker|crease|who is batting|who is bowling|current bowler)\b/.test(q)) {
    return {
      answer: `At the crease: ${data.activePlayers.striker} (striker) and ${data.activePlayers.nonStriker} (non-striker). Current bowler: ${data.activePlayers.bowler}.`,
      refused: false,
    };
  }

  if (/\b(score|wickets|overs|target|status|how many runs)\b/.test(q)) {
    const base = `${data.battingTeam} are ${data.score.runs}/${data.score.wickets} in ${data.score.overs} overs (CRR ${data.score.runRate}).`;
    if (data.score.target !== null && data.score.runsNeeded !== null) {
      return {
        answer: `${base} Target is ${data.score.target} (need ${data.score.runsNeeded} off ${data.score.ballsRemaining} balls).`,
        refused: false,
      };
    }
    return { answer: base, refused: false };
  }

  if (
    /\b(perform|performing|performance|doing|going|summary|overview|so far|happening|update)\b/.test(
      q
    )
  ) {
    let msg = `${data.battingTeam} are ${data.score.runs}/${data.score.wickets} in ${data.score.overs} overs (CRR ${data.score.runRate}).`;
    if (data.score.target !== null && data.score.runsNeeded !== null) {
      msg += ` Target is ${data.score.target} (need ${data.score.runsNeeded} off ${data.score.ballsRemaining} balls).`;
    }
    if (data.topScorer) {
      msg += ` Top scorer: ${data.topScorer.name} with ${data.topScorer.runs} off ${data.topScorer.balls} balls.`;
    }
    return { answer: msg, refused: false };
  }

  if (/\b(who won|result)\b/.test(q) && data.resultText) {
    return { answer: `Previous recorded result: ${data.resultText}.`, refused: false };
  }

  // Fail closed for anything not clearly grounded in MATCH_DATA
  return { answer: REFUSAL_MESSAGE, refused: true };
}

export interface AskMatchResult {
  answer: string;
  grounded: boolean;
  refused: boolean;
  source: "llm" | "fallback";
  checkedNumbers: string[];
  innings: 1 | 2;
}

export async function askTheMatch(
  matchId: string,
  question: string
): Promise<AskMatchResult | null> {
  const data = await buildMatchData(matchId);
  if (!data) return null;

  const llmReply = await callGemini({
    systemInstruction: [
      "You are Krikbuzz Live's strictly grounded match assistant.",
      "Answer the user's question using ONLY the JSON in MATCH_DATA. Copy numbers verbatim without rounding or computing new statistics.",
      `If MATCH_DATA cannot answer the question (weather, venue, news, history, player trivia, future predictions, or anything absent from JSON), reply with exactly: ${CANNOT_ANSWER_TOKEN}`,
      "Keep answers concise (1-2 sentences).",
    ].join(" "),
    prompt: `MATCH_DATA=${JSON.stringify(data)}\nQUESTION=${question.trim()}`,
    temperature: 0,
    maxOutputTokens: 160,
  });

  if (llmReply) {
    const cleaned = llmReply.replace(/\s+/g, " ").trim();
    if (cleaned.toUpperCase().includes(CANNOT_ANSWER_TOKEN)) {
      return {
        answer: REFUSAL_MESSAGE,
        grounded: true,
        refused: true,
        source: "llm",
        checkedNumbers: [],
        innings: data.innings,
      };
    }

    const check = verifyAnswerNumbers(cleaned, data);
    if (check.ok) {
      return {
        answer: cleaned,
        grounded: true,
        refused: false,
        source: "llm",
        checkedNumbers: check.checkedNumbers,
        innings: data.innings,
      };
    }

    console.warn(
      `[ai] Blocked ungrounded Ask answer (invented numbers: ${check.ungroundedNumbers.join(", ")})`
    );
  }

  const fb = answerFromMatchData(question, data);
  const fbCheck = verifyAnswerNumbers(fb.answer, data);
  return {
    answer: fb.answer,
    grounded: fbCheck.ok,
    refused: fb.refused,
    source: "fallback",
    checkedNumbers: fbCheck.checkedNumbers,
    innings: data.innings,
  };
}

// ---------------------------------------------------------------------------
// 3. G2 Innings Summary (3 Grounded Highlights on inningsEnded)
// ---------------------------------------------------------------------------

export function buildDeterministicHighlights(data: MatchData): string[] {
  const h1 = `${data.battingTeam} finished innings ${data.innings} at ${data.score.runs}/${data.score.wickets} in ${data.score.overs} overs (run rate ${data.score.runRate}).`;

  const h2 = data.topScorer
    ? `${data.topScorer.name} topped the batting with ${data.topScorer.runs} runs off ${data.topScorer.balls} balls (${data.topScorer.fours} fours, ${data.topScorer.sixes} sixes).`
    : `${data.battingTeam} hit ${data.boundaries.fours} fours and ${data.boundaries.sixes} sixes with ${data.extras.total} extras.`;

  const h3 = data.topBowler
    ? `${data.topBowler.name} led the attack with ${data.topBowler.wickets} wicket(s) for ${data.topBowler.runsConceded} runs in ${data.topBowler.overs} overs.`
    : `Extras accounted for ${data.extras.total} runs (${data.extras.wides} wides, ${data.extras.noBalls} no-balls).`;

  return [h1, h2, h3];
}

async function handleInningsSummary(event: InningsEndedEvent): Promise<void> {
  const data = await buildInningsSnapshot(event.matchId, event.cycleId, event.innings, {
    battingTeam: event.battingTeam,
    bowlingTeam: event.bowlingTeam,
    runs: event.runs,
    wickets: event.wickets,
    target: event.target,
    resultText: event.resultText,
  });
  if (!data) return;

  let highlights = buildDeterministicHighlights(data);
  let source: "llm" | "fallback" = "fallback";

  // Active-watcher guard: avoid ~1,400 background summary calls/day when idle
  if (getClientCount(event.matchId) > 0) {
    const llmJson = await callGemini({
      systemInstruction:
        'Summarize the finished cricket innings into EXACTLY 3 short bullet highlights using ONLY MATCH_DATA. Return strict JSON: {"highlights":["...","...","..."]}. Copy every number verbatim from MATCH_DATA.',
      prompt: `MATCH_DATA=${JSON.stringify(data)}`,
      temperature: 0,
      maxOutputTokens: 220,
      jsonMode: true,
    });

    if (llmJson) {
      try {
        const parsed = JSON.parse(llmJson) as { highlights?: unknown };
        if (
          Array.isArray(parsed.highlights) &&
          parsed.highlights.length === 3 &&
          parsed.highlights.every((item) => typeof item === "string" && item.trim().length > 0)
        ) {
          const candidate = parsed.highlights.map((s) => s.trim());
          const allVerified = candidate.every((line) => verifyAnswerNumbers(line, data).ok);
          if (allVerified) {
            highlights = candidate;
            source = "llm";
          }
        }
      } catch {
        console.warn("[ai] Failed to parse innings summary JSON, using deterministic highlights");
      }
    }
  }

  const summary = {
    cycleId: event.cycleId,
    innings: event.innings,
    battingTeam: event.battingTeam,
    runs: data.score.runs,
    wickets: data.score.wickets,
    overs: data.score.overs,
    highlights,
    source,
    createdAt: new Date().toISOString(),
  };

  await Match.updateOne(
    { _id: event.matchId },
    {
      $push: {
        summaryHistory: {
          $each: [summary],
          $slice: -10,
        },
      },
    }
  ).catch((err) => console.error("[ai] Failed to persist innings summary:", err));

  broadcastEvent(event.matchId, "innings_summary", {
    matchId: event.matchId,
    summary,
  });
}

let summaryHookRegistered = false;
export function initInningsSummaryHook(): void {
  if (summaryHookRegistered) return;
  summaryHookRegistered = true;
  registerInningsEndedHook((event) => {
    void handleInningsSummary(event);
  });
  console.log("[ai] G2 innings summary hook registered");
}

// ---------------------------------------------------------------------------
// 4. LLM Moderation Classifier Helper (Reused by moderation.ts)
// ---------------------------------------------------------------------------

export async function classifyAbuseWithLLM(
  text: string
): Promise<{ allowed: boolean; reason?: string } | null> {
  const reply = await callGemini({
    systemInstruction:
      'You moderate live sports fan chat. Allow friendly banter, frustration about shots/umpires, and Hindi/English cricket talk. Block slurs, profanity, harassment, hate speech, threats, or self-harm encouragement. Return strict JSON: {"allowed":true|false,"reason":"short reason"}.',
    prompt: `MESSAGE=${JSON.stringify(text)}`,
    temperature: 0,
    maxOutputTokens: 80,
    jsonMode: true,
    timeoutMs: 2500,
  });

  if (!reply) return null;

  try {
    const parsed = JSON.parse(reply) as { allowed?: unknown; reason?: unknown };
    if (typeof parsed.allowed === "boolean") {
      return {
        allowed: parsed.allowed,
        reason:
          typeof parsed.reason === "string" && parsed.reason.trim()
            ? parsed.reason.trim()
            : undefined,
      };
    }
  } catch {
    return null;
  }
  return null;
}