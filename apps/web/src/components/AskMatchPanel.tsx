"use client";

import { useState, type FormEvent } from "react";
import { Bot, Send, Loader2 } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { Button } from "./ui/button";

const SAMPLE_QUESTIONS = [
  "Who is the top scorer?",
  "What is the current run rate?",
  "How many wickets have fallen?",
];

interface AskEntry {
  id: string;
  question: string;
  answer: string;
  isError?: boolean;
}

interface AskMatchPanelProps {
  matchId: string;
  token: string | null;
}

export function AskMatchPanel({ matchId, token }: AskMatchPanelProps) {
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [history, setHistory] = useState<AskEntry[]>([]);

  const submitQuestion = async (raw: string) => {
    const q = raw.trim();
    if (!q || asking) return;
    setAsking(true);
    setQuestion("");

    try {
      const res = await api.askMatch(matchId, q, token);
      setHistory((prev) => [
        { id: `${Date.now()}`, question: q, answer: res.answer },
        ...prev,
      ]);
    } catch (err) {
      const message =
        err instanceof ApiError && err.status === 404
          ? "Ask the Match AI endpoint arrives on Day 4 — UI is wired and ready."
          : err instanceof Error
            ? err.message
            : "Could not answer right now.";
      setHistory((prev) => [
        { id: `${Date.now()}`, question: q, answer: message, isError: true },
        ...prev,
      ]);
    } finally {
      setAsking(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  return (
    <div className="space-y-3">
      <section className="rounded-xl border border-stadium-border bg-stadium-surface p-4">
        <h2 className="flex items-center gap-1.5 text-sm font-bold text-white">
          <Bot className="h-4 w-4 text-stadium-accent" />
          Ask the Match
        </h2>
        <p className="mt-0.5 text-xs text-stadium-muted">
          Answers are grounded strictly in live match data stored in MongoDB.
        </p>

        <form onSubmit={handleSubmit} className="mt-3 flex items-center gap-2">
          <input
            type="text"
            value={question}
            maxLength={240}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask about score, top batter, bowler…"
            aria-label="Ask a question about the match"
            className="min-w-0 flex-1 rounded-lg border border-stadium-border bg-stadium-bg px-3 py-2 text-sm text-white placeholder:text-slate-500"
          />
          <Button type="submit" size="icon" disabled={asking || !question.trim()} aria-label="Ask question">
            {asking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </Button>
        </form>

        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {SAMPLE_QUESTIONS.map((sample) => (
            <button
              key={sample}
              type="button"
              onClick={() => void submitQuestion(sample)}
              className="rounded-full border border-stadium-border bg-stadium-bg px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:border-stadium-accent/60 hover:text-white"
            >
              {sample}
            </button>
          ))}
        </div>
      </section>

      {history.length === 0 ? (
        <div className="rounded-xl border border-dashed border-stadium-border bg-stadium-surface p-5 text-center text-xs text-stadium-muted">
          Try a quick chip above or ask your own question about this match.
        </div>
      ) : (
        <ul className="space-y-2">
          {history.map((item) => (
            <li
              key={item.id}
              className="rounded-xl border border-stadium-border bg-stadium-surface p-3"
            >
              <p className="text-xs font-semibold text-orange-300">Q: {item.question}</p>
              <p
                className={`mt-1 text-sm leading-snug ${
                  item.isError ? "text-amber-300" : "text-slate-100"
                }`}
              >
                {item.answer}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}