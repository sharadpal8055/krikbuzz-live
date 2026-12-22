import { describe, it, expect } from "vitest";
import {
  computeMatchDataFromDocs,
  verifyAnswerNumbers,
  type BallLike,
  type MatchLike,
} from "../src/services/statsEngine";
import {
  answerFromMatchData,
  buildDeterministicHighlights,
  REFUSAL_MESSAGE,
} from "../src/services/aiService";
import { checkLocalBlocklist, moderateChatMessage } from "../src/services/moderation";

const sampleMatch: MatchLike = {
  title: "Mumbai Blazers vs Bengaluru Titans · Live T5",
  teamA: "Mumbai Blazers",
  teamB: "Bengaluru Titans",
  oversPerInnings: 5,
  status: "live",
  innings: 1,
  battingTeam: "Mumbai Blazers",
  bowlingTeam: "Bengaluru Titans",
  runs: 23,
  wickets: 1,
  legalBalls: 6,
  extras: 1,
  target: null,
  striker: "R. Sharma",
  nonStriker: "S. Yadav",
  bowler: "M. Siraj",
  firstInningsScore: null,
  resultText: null,
};

const sampleBalls: BallLike[] = [
  {
    innings: 1,
    over: 1,
    label: "0.1",
    isLegal: true,
    extraType: null,
    runsOffBat: 6,
    extras: 0,
    totalRuns: 6,
    isWicket: false,
    wicketType: null,
    batter: "R. Sharma",
    bowler: "M. Siraj",
    scoreboardSnapshot: { runs: 6, wickets: 0, legalBalls: 1, overs: "0.1", runRate: 36, innings: 1, target: null },
  },
  {
    innings: 1,
    over: 1,
    label: "0.2",
    isLegal: true,
    extraType: null,
    runsOffBat: 4,
    extras: 0,
    totalRuns: 4,
    isWicket: false,
    wicketType: null,
    batter: "R. Sharma",
    bowler: "M. Siraj",
    scoreboardSnapshot: { runs: 10, wickets: 0, legalBalls: 2, overs: "0.2", runRate: 30, innings: 1, target: null },
  },
  {
    innings: 1,
    over: 1,
    label: "0.2 WD",
    isLegal: false,
    extraType: "WD",
    runsOffBat: 0,
    extras: 1,
    totalRuns: 1,
    isWicket: false,
    wicketType: null,
    batter: "R. Sharma",
    bowler: "M. Siraj",
    scoreboardSnapshot: { runs: 11, wickets: 0, legalBalls: 2, overs: "0.2", runRate: 33, innings: 1, target: null },
  },
  {
    innings: 1,
    over: 1,
    label: "0.3",
    isLegal: true,
    extraType: null,
    runsOffBat: 0,
    extras: 0,
    totalRuns: 0,
    isWicket: true,
    wicketType: "BOWLED",
    batter: "I. Kishan",
    bowler: "M. Siraj",
    scoreboardSnapshot: { runs: 11, wickets: 1, legalBalls: 3, overs: "0.3", runRate: 22, innings: 1, target: null },
  },
  {
    innings: 1,
    over: 1,
    label: "0.4",
    isLegal: true,
    extraType: null,
    runsOffBat: 6,
    extras: 0,
    totalRuns: 6,
    isWicket: false,
    wicketType: null,
    batter: "R. Sharma",
    bowler: "M. Siraj",
    scoreboardSnapshot: { runs: 17, wickets: 1, legalBalls: 4, overs: "0.4", runRate: 25.5, innings: 1, target: null },
  },
  {
    innings: 1,
    over: 1,
    label: "0.5",
    isLegal: true,
    extraType: null,
    runsOffBat: 4,
    extras: 0,
    totalRuns: 4,
    isWicket: false,
    wicketType: null,
    batter: "R. Sharma",
    bowler: "M. Siraj",
    scoreboardSnapshot: { runs: 21, wickets: 1, legalBalls: 5, overs: "0.5", runRate: 25.2, innings: 1, target: null },
  },
  {
    innings: 1,
    over: 1,
    label: "0.6",
    isLegal: true,
    extraType: null,
    runsOffBat: 2,
    extras: 0,
    totalRuns: 2,
    isWicket: false,
    wicketType: null,
    batter: "R. Sharma",
    bowler: "M. Siraj",
    scoreboardSnapshot: { runs: 23, wickets: 1, legalBalls: 6, overs: "1.0", runRate: 23, innings: 1, target: null },
  },
];

const matchData = computeMatchDataFromDocs(sampleMatch, sampleBalls);

describe("Numeric grounding verifier", () => {
  it("accepts exact stats from MATCH_DATA", () => {
    const text =
      "R. Sharma leads with 22 runs off 5 balls (2 fours, 2 sixes, SR 440) as Mumbai reach 23/1 in 1.0 overs.";
    const res = verifyAnswerNumbers(text, matchData);
    expect(
      res.ok,
      `Unexpected ungrounded numbers: ${res.ungroundedNumbers.join(", ")}`
    ).toBe(true);
  });

  it("catches invented integer and decimal stats", () => {
    const hallucinated = "R. Sharma scored 78 runs with a run rate of 14.75.";
    const res = verifyAnswerNumbers(hallucinated, matchData);
    expect(res.ok).toBe(false);
    expect(res.ungroundedNumbers).toEqual(["78", "14.75"]);
  });

  it("does not allow internal sequence IDs to validate invented stats", () => {
    const extended = { ...matchData, lastSeq: 91, cycleId: 12 } as typeof matchData;
    const res = verifyAnswerNumbers("Team scored 91 runs.", extended);
    expect(res.ok).toBe(false);
    expect(res.ungroundedNumbers).toEqual(["91"]);
  });
});

describe("Grounded Ask the Match fallback & refusals", () => {
  it("answers top scorer with exact DB stats", () => {
    const res = answerFromMatchData("Who is the top scorer?", matchData);
    expect(res.refused).toBe(false);
    expect(res.answer).toMatch(/R\. Sharma/);
    expect(res.answer).toMatch(/\b22 runs\b/);
    expect(res.answer).toMatch(/\b5 balls\b/);
    expect(verifyAnswerNumbers(res.answer, matchData).ok).toBe(true);
  });

  it("refuses out-of-scope questions like weather in Mumbai", () => {
    const res = answerFromMatchData("What is the weather in Mumbai?", matchData);
    expect(res.refused).toBe(true);
    expect(res.answer).toBe(REFUSAL_MESSAGE);
  });

  it("refuses unrelated trivia and unknown data", () => {
    const res = answerFromMatchData("Who won the 2011 World Cup?", matchData);
    expect(res.refused).toBe(true);
    expect(res.answer).toBe(REFUSAL_MESSAGE);
  });

  it("builds 3 grounded innings summary highlights", () => {
    const highlights = buildDeterministicHighlights(matchData);
    expect(highlights).toHaveLength(3);
    for (const line of highlights) {
      expect(
        verifyAnswerNumbers(line, matchData).ok,
        `Ungrounded highlight: ${line}`
      ).toBe(true);
    }
  });
});

describe("Chat moderation", () => {
  it("blocks English, Hinglish, and obfuscated abuse", async () => {
    const badInputs = [
      "you are a fucking idiot",
      "f*u*c*k this umpire",
      "fuuuuuck off",
      "madarchod bowler",
      "chutiy@ shot",
      "kill yourself",
    ];
    for (const text of badInputs) {
      const verdict = await moderateChatMessage(text, { useLLM: false });
      expect(verdict.allowed, `Expected blocked: "${text}"`).toBe(false);
      expect(verdict.source).toBe("blocklist");
    }
  });

  it("allows normal cricket banter without false positives", () => {
    const cleanInputs = [
      "What a classic cover drive from R. Sharma!",
      "Pass the strike to the big hitter!",
      "Great catch near the grass boundary.",
      "Need 12 runs from the final over — thrilling finish!",
    ];
    for (const text of cleanInputs) {
      const verdict = checkLocalBlocklist(text);
      expect(verdict.allowed, `Unexpected block: "${text}"`).toBe(true);
    }
  });
});