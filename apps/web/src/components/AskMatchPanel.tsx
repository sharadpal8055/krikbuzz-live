"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Bot, Send, Loader2, Mic, MicOff } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { Button } from "./ui/button";

interface SpeechRecognitionResultLike {
  transcript: string;
}

interface SpeechRecognitionSegmentLike {
  0?: SpeechRecognitionResultLike;
  isFinal: boolean;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionSegmentLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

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
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [voicePreview, setVoicePreview] = useState("");
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const finalTranscriptsRef = useRef(new Map<number, string>());

  useEffect(() => {
    const speechWindow = window as Window & {
      SpeechRecognition?: SpeechRecognitionConstructor;
      webkitSpeechRecognition?: SpeechRecognitionConstructor;
    };
    setVoiceSupported(
      Boolean(speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition)
    );

    return () => recognitionRef.current?.stop();
  }, []);

  const toggleVoiceInput = () => {
    const speechWindow = window as Window & {
      SpeechRecognition?: SpeechRecognitionConstructor;
      webkitSpeechRecognition?: SpeechRecognitionConstructor;
    };
    const SpeechRecognition =
      speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setVoiceError("Voice input is not supported by this browser. Type your question instead.");
      return;
    }

    if (recognitionRef.current) {
      recognitionRef.current.stop();
      return;
    }

    setVoiceError(null);
    setVoicePreview("");
    finalTranscriptsRef.current.clear();
    const recognition = new SpeechRecognition();
    recognition.lang = navigator.language;
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      let interimTranscript = "";
      for (let index = event.resultIndex; index < event.results.length; index++) {
        const result = event.results[index];
        const transcript = result[0]?.transcript.trim();
        if (!transcript) continue;

        if (result.isFinal) {
          finalTranscriptsRef.current.set(index, transcript);
        } else {
          interimTranscript = transcript;
        }
      }
      setVoicePreview(interimTranscript);
    };
    recognition.onerror = (event) => {
      setVoiceError(
        event.error === "not-allowed"
          ? "Allow microphone access in your browser to use voice input."
          : "Voice input could not start. Try again or type your question."
      );
    };
    recognition.onend = () => {
      const transcript = [...finalTranscriptsRef.current.values()].join(" ").trim();
      if (transcript) {
        setQuestion((current) =>
          `${current}${current && !current.endsWith(" ") ? " " : ""}${transcript}`.slice(
            0,
            240
          )
        );
      }
      finalTranscriptsRef.current.clear();
      recognitionRef.current = null;
      setListening(false);
      setVoicePreview("");
    };

    try {
      recognitionRef.current = recognition;
      setListening(true);
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setListening(false);
      finalTranscriptsRef.current.clear();
      setVoicePreview("");
      setVoiceError("Voice input could not start. Try again or type your question.");
    }
  };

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
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={toggleVoiceInput}
            disabled={asking}
            aria-label={listening ? "Stop voice input" : "Start voice input"}
            aria-pressed={listening}
            title={
              voiceSupported
                ? listening
                  ? "Stop voice input"
                  : "Ask by voice"
                : "Voice input is not supported by this browser"
            }
          >
            {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </Button>
          <Button type="submit" size="icon" disabled={asking || !question.trim()} aria-label="Ask question">
            {asking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </Button>
        </form>
        {voicePreview && (
          <p aria-live="polite" className="mt-2 text-xs text-stadium-muted">
            Listening: {voicePreview}
          </p>
        )}
        {voiceError && (
          <p role="status" className="mt-2 text-xs text-amber-300">
            {voiceError}
          </p>
        )}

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