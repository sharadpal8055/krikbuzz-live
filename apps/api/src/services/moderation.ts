import { classifyAbuseWithLLM } from "./aiService";

export interface ModerationResult {
  allowed: boolean;
  reason: string;
  source: "blocklist" | "llm" | "clean";
}

// Word-bounded English + Hinglish slur, profanity, and threat patterns
const WORD_BLOCK_PATTERNS: RegExp[] = [
  /\b(fuck|fucking|fucker|motherfucker|shit|bitch|asshole|bastard|dickhead|slut|whore|cunt|retard)\b/i,
  /\b(kill yourself|kys|die idiot|i will kill you|murder you|go die)\b/i,
  /\b(madarchod|behenchod|bhenchod|bhosdike|chutiya|gaandu|gandu|harami|randi|lodu|kamina|kuttiya)\b/i,
  /\b(mc|bc|bkl)\b/i,
];

// Multi-char obfuscated patterns checked after punctuation removal
const COLLAPSED_BLOCK_PATTERNS: RegExp[] = [
  /\b(fuck|motherfucker|shit|bitch|asshole|madarchod|behenchod|bhosdike|chutiya|gaandu)\b/i,
  /\bf\s*u\s*c\s*k\b/i,
  /\bc\s*h\s*u\s*t\s*i\s*y\s*a\b/i,
];

function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .replace(/@/g, "a")
    .replace(/[1!]/g, "i")
    .replace(/0/g, "o")
    .replace(/3/g, "e")
    .replace(/[$5]/g, "s")
    .replace(/(.)\1{2,}/g, "$1"); // fuuuuck -> fuck
}

export function checkLocalBlocklist(text: string): ModerationResult {
  const rawLower = text.toLowerCase();
  const normalized = normalizeText(text);
  // Strip inline obfuscation symbols inside words (e.g. f*u*c*k -> fuck) while keeping spaces
  const dePunctuated = normalized.replace(/[_\-*.'`~|]+/g, "");

  for (const rx of WORD_BLOCK_PATTERNS) {
    if (rx.test(rawLower) || rx.test(normalized)) {
      return {
        allowed: false,
        reason: "Message contains abusive or unsafe language.",
        source: "blocklist",
      };
    }
  }

  for (const rx of COLLAPSED_BLOCK_PATTERNS) {
    if (rx.test(dePunctuated)) {
      return {
        allowed: false,
        reason: "Message contains abusive or unsafe language.",
        source: "blocklist",
      };
    }
  }

  return { allowed: true, reason: "", source: "clean" };
}

export async function moderateChatMessage(
  text: string,
  options?: { useLLM?: boolean }
): Promise<ModerationResult> {
  const local = checkLocalBlocklist(text);
  if (!local.allowed) return local;

  if (options?.useLLM === false) {
    return local;
  }

  const llm = await classifyAbuseWithLLM(text);
  if (llm && !llm.allowed) {
    return {
      allowed: false,
      reason: llm.reason ?? "Message flagged as abusive or disrespectful.",
      source: "llm",
    };
  }

  return { allowed: true, reason: "", source: "clean" };
}