import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer } from "node:http";
import type { Express } from "express";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import { WebSocket, type RawData } from "ws";

const ADMIN_EMAIL = "admin@krikbuzz.test";
const ADMIN_PASSWORD = "AdminTestPassword123!";
const DEMO_FAN_EMAIL = "fan@krikbuzz.test";
const DEMO_FAN_PASSWORD = "FanTestPassword123!";

interface LeaderboardTopRow {
  name: string;
  points: number;
  exactHits: number;
  scoredPredictions: number;
}

function waitForWsMessage(
  socket: WebSocket,
  expectedType: string
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for WebSocket message '${expectedType}'`));
    }, 5_000);
    const cleanup = () => {
      clearTimeout(timeout);
      socket.off("message", onMessage);
      socket.off("error", onError);
    };
    const onMessage = (data: RawData) => {
      const message = JSON.parse(data.toString()) as Record<string, unknown>;
      if (message.type !== expectedType) return;
      cleanup();
      resolve(message);
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };

    socket.on("message", onMessage);
    socket.on("error", onError);
  });
}

let mongod: MongoMemoryServer;
let app: Express;
let disconnectDB: () => Promise<void>;

let adminToken = "";
let fan1Token = "";
let fan2Token = "";
let spammerToken = "";
let modFanToken = "";

describe("Krikbuzz Live HTTP contract suite", () => {
  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();

    process.env.NODE_ENV = "test";
    process.env.MONGO_URI = mongod.getUri("krikbuzz_contract");
    process.env.JWT_SECRET = "contract-test-secret-at-least-32-chars-long";
    process.env.JWT_EXPIRES_IN = "1h";
    process.env.CORS_ORIGINS = "http://localhost:3000";
    process.env.ADMIN_NAME = "Match Admin";
    process.env.ADMIN_EMAIL = ADMIN_EMAIL;
    process.env.ADMIN_PASSWORD = ADMIN_PASSWORD;
    process.env.DEMO_FAN_NAME = "Demo Fan";
    process.env.DEMO_FAN_EMAIL = DEMO_FAN_EMAIL;
    process.env.DEMO_FAN_PASSWORD = DEMO_FAN_PASSWORD;
    process.env.SIMULATOR_ENABLED = "false";
    process.env.REDIS_URL = "";
    process.env.GEMINI_API_KEY = "";
    process.env.VAPID_PUBLIC_KEY = "";
    process.env.VAPID_PRIVATE_KEY = "";

    const dbMod = await import("../src/config/db");
    const seedMod = await import("../src/config/seed");
    const scorerMod = await import("../src/services/predictionScorer");
    const appMod = await import("../src/app");

    disconnectDB = dbMod.disconnectDB;
    await dbMod.connectDB();
    await seedMod.seedDatabase();
    scorerMod.initPredictionScorer();
    app = appMod.createApp();
  }, 60_000);

  afterAll(async () => {
    if (disconnectDB) await disconnectDB();
    if (mongod) await mongod.stop();
  }, 30_000);

  it("GET /api/health returns 200 and X-Instance-Id header", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.headers["x-instance-id"]).toBeTruthy();
  });

  it("GET /api/matches & /:id return 200 and 404 on missing match", async () => {
    const listRes = await request(app).get("/api/matches");
    expect(listRes.status).toBe(200);
    expect(Array.isArray(listRes.body.matches)).toBe(true);
    expect(listRes.body.matches[0].id).toBe("demo");

    const oneRes = await request(app).get("/api/matches/demo");
    expect(oneRes.status).toBe(200);
    expect(oneRes.body.match.id).toBe("demo");
    expect(oneRes.body.match).toHaveProperty("runs");
    expect(oneRes.body.match).toHaveProperty("wickets");
    expect(oneRes.body.match).toHaveProperty("overs");
    expect(oneRes.body.match).toHaveProperty("lastSeq");

    const missing = await request(app).get("/api/matches/does-not-exist");
    expect(missing.status).toBe(404);
  });

  it("POST /api/auth/signup returns 201 (role locked to fan) and 400 on bad input", async () => {
    const bad = await request(app).post("/api/auth/signup").send({
      name: "Bad",
      email: "not-an-email",
      password: "123",
    });
    expect(bad.status).toBe(400);

    const signup = async (name: string, email: string) => {
      const r = await request(app).post("/api/auth/signup").send({
        name,
        email,
        password: "Password123!",
      });
      expect(r.status).toBe(201);
      expect(r.body).toHaveProperty("token");
      expect(r.body.user.role).toBe("fan");
      return r.body.token as string;
    };

    fan1Token = await signup("Fan One", "fan1@krikbuzz.test");
    fan2Token = await signup("Fan Two", "fan2@krikbuzz.test");
    spammerToken = await signup("Chat Spammer", "spam@krikbuzz.test");
    modFanToken = await signup("Mod Tester", "mod@krikbuzz.test");
  });

  it("POST /api/auth/login & GET /api/auth/me handle 200 and 401", async () => {
    const wrong = await request(app)
      .post("/api/auth/login")
      .send({ email: ADMIN_EMAIL, password: "wrong-password" });
    expect(wrong.status).toBe(401);

    const adminRes = await request(app)
      .post("/api/auth/login")
      .send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.user.role).toBe("admin");
    adminToken = adminRes.body.token;

    const noTokenMe = await request(app).get("/api/auth/me");
    expect(noTokenMe.status).toBe(401);

    const okMe = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${fan1Token}`);
    expect(okMe.status).toBe(200);
    expect(okMe.body.user.email).toBe("fan1@krikbuzz.test");
  });

  it("POST /api/matches/demo/simulate enforces 401 (no token), 403 (fan), 200 (admin)", async () => {
    const noAuth = await request(app)
      .post("/api/matches/demo/simulate")
      .send({ runsOffBat: 1 });
    expect(noAuth.status).toBe(401);

    const asFan = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${fan1Token}`)
      .send({ runsOffBat: 1 });
    expect(asFan.status).toBe(403);
  });

  it("predictions enforce 400, 201, 409 duplicate, 409 started over, and auto-score on over end", async () => {
    const badBucket = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fan1Token}`)
      .send({ innings: 1, over: 1, bucket: "100+" });
    expect(badBucket.status).toBe(400);

    // Fan 1 predicts 6-10 for Inn 1 Over 1
    const created = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fan1Token}`)
      .send({ innings: 1, over: 1, bucket: "6-10" });
    expect(created.status).toBe(201);
    expect(created.body.prediction.bucket).toBe("6-10");
    expect(created.body.prediction.scored).toBe(false);

    // Duplicate lock -> 409
    const dup = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fan1Token}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });
    expect(dup.status).toBe(409);

    // Simulate 1st legal ball (4 runs) -> locks Over 1 for everyone
    const firstBall = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ runsOffBat: 4 });
    expect(firstBall.status).toBe(200);
    expect(firstBall.body).toHaveProperty("ball");
    expect(firstBall.body.ball.seq).toBe(1);

    const latePred = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fan2Token}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });
    expect(latePred.status).toBe(409);

    // Simulate 5 more legal balls (1 run each) -> 4 + 5 = 9 runs (exact hit on 6-10 = 10 pts)
    for (let i = 0; i < 5; i++) {
      const r = await request(app)
        .post("/api/matches/demo/simulate")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ runsOffBat: 1 });
      expect(r.status).toBe(200);
    }

    // Verify monotonic ball replay endpoint
    const ballsRes = await request(app).get("/api/matches/demo/balls?since=0");
    expect(ballsRes.status).toBe(200);
    expect(ballsRes.body.balls).toHaveLength(6);
    expect(ballsRes.body.balls.map((b: { seq: number }) => b.seq)).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);

    // Poll briefly in case overCompleted hook commits asynchronously
    let top: LeaderboardTopRow | undefined;
    for (let attempt = 0; attempt < 15; attempt++) {
      const lbRes = await request(app).get("/api/matches/demo/leaderboard");
      expect(lbRes.status).toBe(200);
      top = lbRes.body.leaderboard[0];
      if (top && top.scoredPredictions === 1) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    expect(top).toBeDefined();
    expect(top?.name).toBe("Fan One");
    expect(top?.points).toBe(10);
    expect(top?.exactHits).toBe(1);
    expect(top?.scoredPredictions).toBe(1);
  });

  it("broadcasts updated batter and bowler figures with each live ball", async () => {
    const { closeWebSocketHub, initWebSocketHub } = await import("../src/ws/hub");
    const server = createServer(app);
    initWebSocketHub(server);

    let socket: WebSocket | null = null;
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      const address = server.address();
      if (!address || typeof address === "string") {
        throw new Error("Could not determine WebSocket test server port");
      }

      socket = new WebSocket(`ws://127.0.0.1:${address.port}/ws?matchId=demo`);
      const snapshotPromise = waitForWsMessage(socket, "snapshot");
      await new Promise<void>((resolve, reject) => {
        socket?.once("open", resolve);
        socket?.once("error", reject);
      });
      const snapshot = await snapshotPromise;
      const beforeMatch = snapshot.match as {
        extras: number;
        battingStats: Array<{ name: string; runs: number }>;
        bowlingStats: Array<{ name: string; runsConceded: number }>;
      };
      const ballPromise = waitForWsMessage(socket, "ball");
      const simulationPromise = request(app)
        .post("/api/matches/demo/simulate")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ runsOffBat: 4, extraType: "NB" });
      const [ballMessage, simulation] = await Promise.all([
        ballPromise,
        simulationPromise,
      ]);

      expect(simulation.status).toBe(200);
      const scorecard = ballMessage.scorecard as {
        extras: number;
        battingStats: Array<{ name: string; runs: number }>;
        bowlingStats: Array<{ name: string; runsConceded: number }>;
      };
      const simulatedBall = simulation.body.ball as { batter: string; bowler: string };
      const batterRunsBefore =
        beforeMatch.battingStats.find((stat) => stat.name === simulatedBall.batter)?.runs ??
        0;
      const bowlerRunsBefore =
        beforeMatch.bowlingStats.find((stat) => stat.name === simulatedBall.bowler)
          ?.runsConceded ?? 0;

      expect(ballMessage.type).toBe("ball");
      expect(
        scorecard.battingStats.find((stat) => stat.name === simulatedBall.batter)?.runs
      ).toBe(batterRunsBefore + 4);
      expect(
        scorecard.bowlingStats.find((stat) => stat.name === simulatedBall.bowler)
          ?.runsConceded
      ).toBe(bowlerRunsBefore + 5);
      expect(scorecard.extras).toBe(beforeMatch.extras + 1);
    } finally {
      socket?.close();
      await closeWebSocketHub();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("chat handles GET 200, POST 201, 400 empty, 422 moderation, and 429 rate limit", async () => {
    const empty = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${modFanToken}`)
      .send({ text: "   " });
    expect(empty.status).toBe(400);

    const abusive = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${modFanToken}`)
      .send({ text: "you are a fucking idiot" });
    expect(abusive.status).toBe(422);
    expect(abusive.body).toHaveProperty("reason");

    for (let i = 1; i <= 5; i++) {
      const ok = await request(app)
        .post("/api/matches/demo/chat")
        .set("Authorization", `Bearer ${spammerToken}`)
        .send({ text: `Cheer message ${i}` });
      expect(ok.status).toBe(201);
      expect(ok.body.message.text).toBe(`Cheer message ${i}`);
    }

    const limited = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${spammerToken}`)
      .send({ text: "Cheer message 6" });
    expect(limited.status).toBe(429);
    expect(limited.headers["retry-after"]).toBeTruthy();

    const hist = await request(app).get("/api/matches/demo/chat");
    expect(hist.status).toBe(200);
    expect(hist.body.messages.length).toBe(5);
  });

  it("ask endpoints return 400 invalid, 200 grounded stat, and 200 safe refusal", async () => {
    const tooShort = await request(app)
      .post("/api/matches/demo/ask")
      .send({ question: "?" });
    expect(tooShort.status).toBe(400);

    const grounded = await request(app)
      .post("/api/matches/demo/ask")
      .send({ question: "Who is the top scorer?" });
    expect(grounded.status).toBe(200);
    expect(grounded.body.grounded).toBe(true);
    expect(grounded.body.refused).toBe(false);
    expect(typeof grounded.body.answer).toBe("string");

    const refused = await request(app)
      .post("/api/ask")
      .send({ question: "What is the weather in Mumbai?" });
    expect(refused.status).toBe(200);
    expect(refused.body.refused).toBe(true);
  });

  it("GET /api/push/public-key returns 200 disabled state when VAPID unset", async () => {
    const res = await request(app).get("/api/push/public-key");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enabled: false, publicKey: null });
  });
});