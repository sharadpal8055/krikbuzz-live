import { describe, it, expect } from "vitest";
import {
  applyDelivery,
  calcRunRate,
  createInningsState,
  formatOvers,
  scorePrediction,
} from "../src/services/cricketEngine";

describe("cricketEngine helpers", () => {
  it("formats overs using legal balls only (never 0.6)", () => {
    expect(formatOvers(0)).toBe("0.0");
    expect(formatOvers(5)).toBe("0.5");
    expect(formatOvers(6)).toBe("1.0");
    expect(formatOvers(13)).toBe("2.1");
  });

  it("calculates run rate accurately and handles zero balls", () => {
    expect(calcRunRate(0, 0)).toBe(0);
    expect(calcRunRate(12, 6)).toBe(12);
    expect(calcRunRate(10, 7)).toBe(8.57);
  });

  it("scores prediction buckets (10 exact, 3 adjacent, 0 opposite)", () => {
    expect(scorePrediction("0-5", 0)).toBe(10);
    expect(scorePrediction("0-5", 5)).toBe(10);
    expect(scorePrediction("0-5", 6)).toBe(3);
    expect(scorePrediction("0-5", 11)).toBe(0);

    expect(scorePrediction("6-10", 5)).toBe(3);
    expect(scorePrediction("6-10", 8)).toBe(10);
    expect(scorePrediction("6-10", 12)).toBe(3);

    expect(scorePrediction("11+", 4)).toBe(0);
    expect(scorePrediction("11+", 10)).toBe(3);
    expect(scorePrediction("11+", 18)).toBe(10);
  });
});

describe("applyDelivery state machine", () => {
  it("does not increment legalBalls on wides or no-balls", () => {
    const start = createInningsState(1, 5);

    const r1 = applyDelivery(start, { runsOffBat: 0, extraType: "WD" });
    expect(r1.nextState.legalBalls).toBe(0);
    expect(r1.nextState.runs).toBe(1);
    expect(r1.ball.isLegal).toBe(false);
    expect(r1.ball.over).toBe(1);
    expect(start.runs).toBe(0); // Immutability check

    const r2 = applyDelivery(r1.nextState, { runsOffBat: 4, extraType: "NB" });
    expect(r2.nextState.legalBalls).toBe(0);
    expect(r2.nextState.runs).toBe(6); // 1 wide + 1 nb + 4 bat
    expect(r2.ball.isLegal).toBe(false);
    expect(r2.nextState.bowlingStats[0].noBalls).toBe(1);
    expect(r2.nextState.bowlingStats[0].wides).toBe(1);
  });

  it("completes over after 6 legal balls, swaps strike, changes bowler, resets over runs", () => {
    let state = createInningsState(1, 5);
    const openingStriker = state.striker;
    const openingBowler = state.bowler;

    // 1 wide + 6 dots = 1 run total in over 1
    state = applyDelivery(state, { runsOffBat: 0, extraType: "WD" }).nextState;
    for (let i = 0; i < 5; i++) {
      state = applyDelivery(state, { runsOffBat: 0 }).nextState;
    }

    const last = applyDelivery(state, { runsOffBat: 2 });
    expect(last.overCompleted).toBe(true);
    expect(last.completedOverNumber).toBe(1);
    expect(last.completedOverRuns).toBe(3); // 1 wide + 2 runs
    expect(last.ball.scoreboardSnapshot.overs).toBe("1.0");
    expect(last.nextState.currentOverRuns).toBe(0);
    expect(last.nextState.striker).not.toBe(openingStriker); // End-of-over swap
    expect(last.nextState.bowler).not.toBe(openingBowler); // Next bowler
  });

  it("brings in next batter on wicket and credits bowler (except run out)", () => {
    const start = createInningsState(1, 5);
    const dismissedBatter = start.striker;

    const r1 = applyDelivery(start, {
      runsOffBat: 0,
      isWicket: true,
      wicketType: "BOWLED",
    });
    expect(r1.nextState.wickets).toBe(1);
    expect(r1.nextState.striker).not.toBe(dismissedBatter);
    expect(r1.nextState.bowlingStats[0].wickets).toBe(1);

    const r2 = applyDelivery(r1.nextState, {
      runsOffBat: 0,
      isWicket: true,
      wicketType: "RUN_OUT",
    });
    expect(r2.nextState.wickets).toBe(2);
    expect(r2.nextState.bowlingStats[0].wickets).toBe(1); // Run-out not credited to bowler
  });

  it("ends innings 2 immediately when target is chased", () => {
    const start = createInningsState(2, 5, 5, {
      team: "Mumbai Blazers",
      runs: 4,
      wickets: 2,
      overs: "5.0",
    });
    const r = applyDelivery(start, { runsOffBat: 6 });
    expect(r.inningsEnded).toBe(true);
    expect(r.matchEnded).toBe(true);
    expect(r.resultText).toContain("won by 10 wicket(s)");
  });
});