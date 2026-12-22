"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Send, ShieldAlert, Loader2 } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { AuthUser, ChatMessageItem } from "@/lib/types";
import { formatShortTime, cn } from "@/lib/utils";
import { Button } from "./ui/button";

interface ChatPanelProps {
  matchId: string;
  messages: ChatMessageItem[];
  token: string | null;
  user: AuthUser | null;
  onOpenAuth: () => void;
  onMessageSent: (msg: ChatMessageItem) => void;
}

export function ChatPanel({
  matchId,
  messages,
  token,
  user,
  onOpenAuth,
  onMessageSent,
}: ChatPanelProps) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ code?: number; text: string } | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    if (!user || !token) {
      onOpenAuth();
      return;
    }

    setSending(true);
    setError(null);
    try {
      const res = await api.sendChat(matchId, token, trimmed);
      onMessageSent(res.message);
      setText("");
    } catch (err) {
      if (err instanceof ApiError) {
        setError({
          code: err.status,
          text:
            err.status === 422
              ? `Blocked (422): ${err.message}`
              : err.status === 429
                ? `Rate limit (429): ${err.message}`
                : err.message,
        });
      } else {
        setError({ text: "Could not send message." });
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <section
      className="flex h-[56vh] min-h-[360px] flex-col rounded-xl border border-stadium-border bg-stadium-surface"
      aria-label="Live fan chat"
    >
      <div className="flex items-center justify-between border-b border-stadium-border px-3.5 py-2.5">
        <h2 className="text-sm font-bold text-white">Fan Chat</h2>
        <span className="text-[11px] text-stadium-muted">Limit: 5 msgs / 10s · Moderated</span>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto px-3.5 py-3">
        {messages.length === 0 ? (
          <p className="py-10 text-center text-xs text-stadium-muted">
            Be the first fan to react to the match!
          </p>
        ) : (
          messages.map((m) => {
            const isMine = user && m.userId === user.id;
            return (
              <div
                key={m.id}
                className={cn(
                  "max-w-[88%] rounded-xl px-3 py-2 text-xs",
                  isMine
                    ? "ml-auto border border-stadium-accent/40 bg-stadium-accent/15 text-slate-100"
                    : "border border-stadium-border bg-stadium-bg text-slate-200"
                )}
              >
                <div className="mb-0.5 flex items-center justify-between gap-3 text-[10px]">
                  <span className="font-bold text-orange-300">{m.userName}</span>
                  <span className="text-stadium-muted tabular-nums">
                    {formatShortTime(m.createdAt)}
                  </span>
                </div>
                <p className="break-words text-[13px] leading-snug">{m.text}</p>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {error && (
        <div
          role="alert"
          className="mx-3 mb-2 flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
        >
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error.text}</span>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 border-t border-stadium-border p-2.5"
      >
        <input
          type="text"
          value={text}
          maxLength={400}
          onChange={(e) => setText(e.target.value)}
          placeholder={user ? "Say something about the match…" : "Sign in to join fan chat…"}
          aria-label="Chat message"
          className="min-w-0 flex-1 rounded-lg border border-stadium-border bg-stadium-bg px-3 py-2 text-sm text-white placeholder:text-slate-500"
        />
        <Button type="submit" size="icon" disabled={sending || !text.trim()} aria-label="Send message">
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </Button>
      </form>
    </section>
  );
}