import { getStore } from "@netlify/blobs";
import type { Config } from "@netlify/functions";

const STORE_NAME = "sports-meet-scoreboard";
const HOUSE_IDS = ["ruby", "sapphire", "emerald", "topaz"] as const;
type HouseId = (typeof HOUSE_IDS)[number];

const GAME_SLOTS: Record<string, readonly string[]> = {
  "kho-kho": ["boys", "girls"],
  kabaddi: ["boys", "girls"],
  "tug-of-war": ["boys"],
  sitoliya: ["boys", "girls"],
  "table-tennis": ["boys"],
  carrom: ["boys", "girls"],
  chess: ["boys", "girls"],
  "100m-race": ["boys", "girls"],
  "back-running": ["boys", "girls"],
  "hurdle-race": ["boys", "girls"],
  "relay-race": ["boys", "girls"],
  "long-jump": ["boys", "girls"],
  "200m-race": ["boys", "girls"],
  handball: ["boys"],
  "roll-ball": ["mixed"],
  basketball: ["boys", "girls"],
  cricket: ["boys"],
  badminton: ["boys", "girls"],
};

type HouseGamesMap = Record<string, Record<string, number | null>>;

interface MetaRecord {
  winnerDeclared: boolean;
  winnerVersion: number;
  updatedAt: number;
}

const NO_CACHE_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

function createEmptyHouse(): HouseGamesMap {
  const out: HouseGamesMap = {};
  for (const [gameId, slots] of Object.entries(GAME_SLOTS)) {
    out[gameId] = {};
    for (const slot of slots) {
      out[gameId][slot] = null;
    }
  }
  return out;
}

function sanitizeHouseGames(raw: unknown): HouseGamesMap {
  const clean = createEmptyHouse();
  if (!raw || typeof raw !== "object") return clean;
  const source = raw as Record<string, unknown>;

  for (const [gameId, slots] of Object.entries(GAME_SLOTS)) {
    const rawGame = source[gameId];
    if (!rawGame || typeof rawGame !== "object") continue;
    const gameObj = rawGame as Record<string, unknown>;
    for (const slot of slots) {
      const val = gameObj[slot];
      if (typeof val === "number" && Number.isFinite(val) && val >= 0) {
        clean[gameId][slot] = Number(val.toFixed(2));
      }
    }
  }
  return clean;
}

function isHouseId(value: unknown): value is HouseId {
  return typeof value === "string" && (HOUSE_IDS as readonly string[]).includes(value);
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: NO_CACHE_HEADERS,
  });
}

function getConfiguredPin(): string {
  return (Netlify.env.get("ADMIN_PIN") ?? "").trim();
}

async function readAllState() {
  const store = getStore({ name: STORE_NAME, consistency: "strong" });
  const [ruby, sapphire, emerald, topaz, metaRaw] = await Promise.all([
    store.get("house:ruby", { type: "json" }),
    store.get("house:sapphire", { type: "json" }),
    store.get("house:emerald", { type: "json" }),
    store.get("house:topaz", { type: "json" }),
    store.get("state:meta", { type: "json" }),
  ]);

  const metaObj = (metaRaw && typeof metaRaw === "object" ? metaRaw : {}) as Partial<MetaRecord>;
  const pinRequired = getConfiguredPin().length > 0;

  return {
    store,
    payload: {
      houseGames: {
        ruby: sanitizeHouseGames(ruby),
        sapphire: sanitizeHouseGames(sapphire),
        emerald: sanitizeHouseGames(emerald),
        topaz: sanitizeHouseGames(topaz),
      },
      winnerDeclared: Boolean(metaObj.winnerDeclared),
      winnerVersion: typeof metaObj.winnerVersion === "number" ? metaObj.winnerVersion : 0,
      updatedAt: typeof metaObj.updatedAt === "number" ? metaObj.updatedAt : 0,
      pinRequired,
    },
  };
}

export default async (req: Request) => {
  try {
    if (req.method === "GET") {
      const { payload } = await readAllState();
      return jsonResponse(payload, 200);
    }

    if (req.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return jsonResponse({ error: "Invalid JSON body" }, 400);
    }

    const expectedPin = getConfiguredPin();
    const headerPin = (req.headers.get("x-admin-pin") ?? "").trim();
    const bodyPin = typeof body.pin === "string" ? body.pin.trim() : "";
    const providedPin = headerPin || bodyPin;

    if (expectedPin.length > 0 && providedPin !== expectedPin) {
      return jsonResponse({ error: "Invalid Admin PIN", pinRequired: true }, 401);
    }

    const action = body.action;
    if (action === "verify-pin") {
      return jsonResponse({ ok: true, pinRequired: expectedPin.length > 0 }, 200);
    }

    const store = getStore({ name: STORE_NAME, consistency: "strong" });
    const now = Date.now();
    const currentMetaRaw = await store.get("state:meta", { type: "json" });
    const currentMeta = (
      currentMetaRaw && typeof currentMetaRaw === "object" ? currentMetaRaw : {}
    ) as Partial<MetaRecord>;
    let winnerDeclared = Boolean(currentMeta.winnerDeclared);
    let winnerVersion =
      typeof currentMeta.winnerVersion === "number" ? currentMeta.winnerVersion : 0;

    if (action === "update-house") {
      if (!isHouseId(body.houseId)) {
        return jsonResponse({ error: "Invalid houseId" }, 400);
      }
      const sanitized = sanitizeHouseGames(body.games);
      await Promise.all([
        store.setJSON(`house:${body.houseId}`, sanitized),
        store.setJSON("state:meta", { winnerDeclared, winnerVersion, updatedAt: now }),
      ]);
    } else if (action === "clear-house") {
      if (!isHouseId(body.houseId)) {
        return jsonResponse({ error: "Invalid houseId" }, 400);
      }
      await Promise.all([
        store.setJSON(`house:${body.houseId}`, createEmptyHouse()),
        store.setJSON("state:meta", { winnerDeclared, winnerVersion, updatedAt: now }),
      ]);
    } else if (action === "reset-all") {
      winnerDeclared = false;
      await Promise.all([
        ...HOUSE_IDS.map((id) => store.setJSON(`house:${id}`, createEmptyHouse())),
        store.setJSON("state:meta", { winnerDeclared: false, winnerVersion, updatedAt: now }),
      ]);
    } else if (action === "restore-all") {
      const incoming = (
        body.houseGames && typeof body.houseGames === "object" ? body.houseGames : {}
      ) as Record<string, unknown>;
      await Promise.all([
        ...HOUSE_IDS.map((id) => store.setJSON(`house:${id}`, sanitizeHouseGames(incoming[id]))),
        store.setJSON("state:meta", { winnerDeclared, winnerVersion, updatedAt: now }),
      ]);
    } else if (action === "set-winner") {
      winnerDeclared = Boolean(body.winnerDeclared);
      if (winnerDeclared) {
        winnerVersion += 1;
      }
      await store.setJSON("state:meta", { winnerDeclared, winnerVersion, updatedAt: now });
    } else {
      return jsonResponse({ error: "Unsupported action" }, 400);
    }

    const { payload } = await readAllState();
    return jsonResponse(payload, 200);
  } catch (err) {
    console.error("scores function error:", err);
    return jsonResponse({ error: "Server storage error" }, 500);
  }
};

export const config: Config = {
  path: "/api/scores",
  method: ["GET", "POST"],
};
