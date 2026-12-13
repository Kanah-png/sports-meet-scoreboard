(function () {
  "use strict";

  const API_URL = "/api/scores";
  const CACHE_KEY = "nayan_aastitva_sports_meet_v3_cache";
  const THEME_KEY = "nayan_aastitva_theme_v1";
  const PIN_SESSION_KEY = "nayan_aastitva_admin_pin";
  const TIP_DISMISSED_KEY = "nayan_aastitva_pin_tip_dismissed";
  const CHANNEL_NAME = "nayan_aastitva_sports_meet_sync";

  const DEFAULT_ORDER = ["ruby", "sapphire", "emerald", "topaz"];
  const INTRO_DURATION_MS = 3100;
  const POLL_INTERVAL_MS = 1600;
  const SAVE_DEBOUNCE_MS = 220;

  const HOUSES = {
    ruby: {
      name: "Ruby",
      palette: ["#f43f5e", "#ef4444", "#fb7185", "#ffffff"],
    },
    sapphire: {
      name: "Sapphire",
      palette: ["#60a5fa", "#3b82f6", "#2563eb", "#ffffff"],
    },
    emerald: {
      name: "Emerald",
      palette: ["#4ade80", "#22c55e", "#16a34a", "#ffffff"],
    },
    topaz: {
      name: "Topaz",
      palette: ["#fde047", "#facc15", "#eab308", "#ffffff"],
    },
  };

  const TWO_SLOTS = [
    { key: "boys", label: "Boys" },
    { key: "girls", label: "Girls" },
  ];
  const BOYS_ONLY_SLOT = [{ key: "boys", label: "Boys" }];
  const MIXED_SLOT = [{ key: "mixed", label: "Boys & Girls" }];

  const GAMES = [
    { id: "kho-kho", name: "Kho-Kho", slots: TWO_SLOTS, tag: "" },
    { id: "kabaddi", name: "Kabaddi", slots: TWO_SLOTS, tag: "" },
    { id: "tug-of-war", name: "Tug of War", slots: BOYS_ONLY_SLOT, tag: "Only Boys" },
    { id: "sitoliya", name: "Sitoliya", slots: TWO_SLOTS, tag: "" },
    { id: "table-tennis", name: "Table Tennis", slots: BOYS_ONLY_SLOT, tag: "Only Boys" },
    { id: "carrom", name: "Carrom", slots: TWO_SLOTS, tag: "" },
    { id: "chess", name: "Chess", slots: TWO_SLOTS, tag: "" },
    { id: "100m-race", name: "100m Race", slots: TWO_SLOTS, tag: "" },
    { id: "back-running", name: "Back Running", slots: TWO_SLOTS, tag: "" },
    { id: "hurdle-race", name: "Hurdle Race", slots: TWO_SLOTS, tag: "" },
    { id: "relay-race", name: "Relay Race", slots: TWO_SLOTS, tag: "" },
    { id: "long-jump", name: "Long Jump", slots: TWO_SLOTS, tag: "" },
    { id: "200m-race", name: "200m Race", slots: TWO_SLOTS, tag: "" },
    { id: "handball", name: "Handball", slots: BOYS_ONLY_SLOT, tag: "Only Boys" },
    { id: "roll-ball", name: "Roll Ball", slots: MIXED_SLOT, tag: "Boys & Girls" },
    { id: "basketball", name: "Basketball", slots: TWO_SLOTS, tag: "" },
    { id: "cricket", name: "Cricket", slots: BOYS_ONLY_SLOT, tag: "Only Boys" },
    { id: "badminton", name: "Badminton", slots: TWO_SLOTS, tag: "" },
  ];

  function createEmptyHouseScores() {
    const gamesObj = {};
    for (const game of GAMES) {
      gamesObj[game.id] = {};
      for (const slot of game.slots) {
        gamesObj[game.id][slot.key] = null;
      }
    }
    return gamesObj;
  }

  function createEmptyAllHouses() {
    const all = {};
    for (const houseId of DEFAULT_ORDER) {
      all[houseId] = createEmptyHouseScores();
    }
    return all;
  }

  function cloneAllHouses(source) {
    const copy = createEmptyAllHouses();
    for (const houseId of DEFAULT_ORDER) {
      const srcHouse = source && source[houseId];
      if (!srcHouse) continue;
      for (const game of GAMES) {
        const srcGame = srcHouse[game.id];
        if (!srcGame) continue;
        for (const slot of game.slots) {
          const val = srcGame[slot.key];
          copy[houseId][game.id][slot.key] =
            typeof val === "number" && Number.isFinite(val) && val >= 0 ? val : null;
        }
      }
    }
    return copy;
  }

  const state = {
    houseGames: createEmptyAllHouses(),
    winnerDeclared: false,
    winnerVersion: 0,
    updatedAt: 0,
    pinRequired: false,
    adminPin: "",
    theme: "dark",
    order: [...DEFAULT_ORDER],
    previousLeaders: new Set(),
    activeHouseId: "ruby",
    undoSnapshot: null,
    dismissedWinnerVersion: 0,
    openedViaRemoteWinner: false,
  };

  let syncChannel = null;
  try {
    if ("BroadcastChannel" in window) {
      syncChannel = new BroadcastChannel(CHANNEL_NAME);
    }
  } catch (_) {
    syncChannel = null;
  }

  /* =========================================================
     SHARED HELPERS
     ========================================================= */

  function ordinal(rank) {
    if (rank === 1) return "1st";
    if (rank === 2) return "2nd";
    if (rank === 3) return "3rd";
    return `${rank}th`;
  }

  function formatScore(score) {
    if (score === null) return "—";
    if (Number.isInteger(score)) return String(score);
    return String(Number(score.toFixed(2)));
  }

  function parseScoreValue(rawValue) {
    const trimmed = String(rawValue).trim();
    if (trimmed === "") return null;
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0) return null;
    return Number(num.toFixed(2));
  }

  function prefersReducedMotion() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function computeHouseSummary(houseId) {
    const houseData = state.houseGames[houseId];
    let sum = 0;
    let scoredEntries = 0;
    let scoredGames = 0;

    for (const game of GAMES) {
      let gameHasScore = false;
      for (const slot of game.slots) {
        const val = houseData[game.id][slot.key];
        if (val !== null) {
          sum += val;
          scoredEntries += 1;
          gameHasScore = true;
        }
      }
      if (gameHasScore) scoredGames += 1;
    }

    return {
      total: scoredEntries > 0 ? Number(sum.toFixed(2)) : null,
      scoredEntries,
      scoredGames,
    };
  }

  function computeStandings() {
    const totals = {};
    const summaries = {};
    let anyScored = false;

    for (const id of DEFAULT_ORDER) {
      const summary = computeHouseSummary(id);
      summaries[id] = summary;
      totals[id] = summary.total;
      if (summary.total !== null) {
        anyScored = true;
      }
    }

    if (!anyScored) {
      return {
        anyScored: false,
        totals,
        summaries,
        sortedOrder: [...DEFAULT_ORDER],
        ranks: { ruby: null, sapphire: null, emerald: null, topaz: null },
        leaders: new Set(),
      };
    }

    const sortedOrder = [...DEFAULT_ORDER].sort((a, b) => {
      const scoreA = totals[a];
      const scoreB = totals[b];

      if (scoreA !== null && scoreB === null) return -1;
      if (scoreA === null && scoreB !== null) return 1;
      if (scoreA === null && scoreB === null) {
        return DEFAULT_ORDER.indexOf(a) - DEFAULT_ORDER.indexOf(b);
      }
      if (scoreB !== scoreA) return scoreB - scoreA;
      return state.order.indexOf(a) - state.order.indexOf(b);
    });

    const ranks = {};
    const leaders = new Set();
    let prevScore = null;
    let currentRank = 0;

    sortedOrder.forEach((id, idx) => {
      const score = totals[id];
      if (score === null) {
        ranks[id] = null;
        return;
      }
      if (prevScore === null || score !== prevScore) {
        currentRank = idx + 1;
        prevScore = score;
      }
      ranks[id] = currentRank;
      if (currentRank === 1) {
        leaders.add(id);
      }
    });

    return { anyScored, totals, summaries, sortedOrder, ranks, leaders };
  }

  function saveTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute("data-theme", theme);
    const btn = document.getElementById("themeToggleBtn");
    if (btn) {
      btn.textContent = theme === "dark" ? "Light Mode" : "Dark Mode";
    }
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch (_) {}
  }

  function loadTheme() {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === "light" || saved === "dark") {
        state.theme = saved;
      }
    } catch (_) {}
    saveTheme(state.theme);
  }

  function saveLocalSnapshot(broadcast = false) {
    const snapshot = {
      houseGames: state.houseGames,
      winnerDeclared: state.winnerDeclared,
      winnerVersion: state.winnerVersion,
      updatedAt: state.updatedAt || Date.now(),
    };
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(snapshot));
    } catch (_) {}
    if (broadcast && syncChannel) {
      try {
        syncChannel.postMessage({ type: "sync", payload: snapshot });
      } catch (_) {}
    }
  }

  function loadLocalSnapshot() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.houseGames) {
        state.houseGames = cloneAllHouses(parsed.houseGames);
        state.winnerDeclared = Boolean(parsed.winnerDeclared);
        state.winnerVersion = typeof parsed.winnerVersion === "number" ? parsed.winnerVersion : 0;
        state.updatedAt = typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0;
        return true;
      }
    } catch (_) {}
    return false;
  }

  function applyRemotePayload(payload) {
    if (!payload || !payload.houseGames) return false;
    state.houseGames = cloneAllHouses(payload.houseGames);
    state.winnerDeclared = Boolean(payload.winnerDeclared);
    state.winnerVersion = typeof payload.winnerVersion === "number" ? payload.winnerVersion : 0;
    state.updatedAt = typeof payload.updatedAt === "number" ? payload.updatedAt : Date.now();
    if (typeof payload.pinRequired === "boolean") {
      state.pinRequired = payload.pinRequired;
    }
    saveLocalSnapshot(false);
    return true;
  }

  async function fetchScoresFromServer() {
    if (window.location.protocol === "file:") {
      return { ok: false, offline: true };
    }
    try {
      const res = await fetch(API_URL, { cache: "no-store" });
      if (!res.ok) {
        return { ok: false, status: res.status };
      }
      const data = await res.json();
      return { ok: true, data };
    } catch (_) {
      return { ok: false, offline: true };
    }
  }

  async function postScoreAction(body) {
    if (window.location.protocol === "file:") {
      return { ok: false, offline: true };
    }
    const headers = { "Content-Type": "application/json" };
    if (state.adminPin) {
      headers["x-admin-pin"] = state.adminPin;
    }
    try {
      const res = await fetch(API_URL, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, data };
    } catch (_) {
      return { ok: false, offline: true };
    }
  }

  /* =========================================================
     CONFETTI ENGINE (AUDIENCE PAGE)
     ========================================================= */

  function createConfettiEngine(canvas) {
    let animFrame = null;
    let particles = [];

    function resize() {
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      const ctx = canvas.getContext("2d");
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function step() {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

      particles = particles.filter((p) => p.alpha > 0.03 && p.y < window.innerHeight + 30);

      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.22;
        p.vx *= 0.99;
        p.rotation += p.vRot;
        p.alpha -= 0.015;

        ctx.save();
        ctx.globalAlpha = Math.max(0, p.alpha);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
        ctx.restore();
      }

      if (particles.length > 0) {
        animFrame = requestAnimationFrame(step);
      } else {
        animFrame = null;
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      }
    }

    function burstAt(originX, originY, palette, count = 34, speedBoost = 0) {
      if (!canvas || prefersReducedMotion()) return;
      resize();
      for (let i = 0; i < count; i += 1) {
        const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.05;
        const speed = 4.5 + speedBoost + Math.random() * 7;
        particles.push({
          x: originX,
          y: originY,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 1.6,
          size: 5 + Math.random() * 5.5,
          color: palette[i % palette.length],
          rotation: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 0.24,
          alpha: 1,
        });
      }
      if (!animFrame) {
        animFrame = requestAnimationFrame(step);
      }
    }

    function burstWinner(winnerIds) {
      const palette = winnerIds.flatMap((id) => HOUSES[id].palette);
      for (const ratio of [0.28, 0.5, 0.72]) {
        burstAt(window.innerWidth * ratio, window.innerHeight * 0.36, palette, 26, 1);
      }
    }

    return { resize, burstAt, burstWinner, hasParticles: () => particles.length > 0 };
  }

  /* =========================================================
     AUDIENCE PAGE INITIALIZATION
     ========================================================= */

  function initAudiencePage() {
    const introOverlay = document.getElementById("introOverlay");
    const skipIntroBtn = document.getElementById("skipIntroBtn");
    const replayIntroBtn = document.getElementById("replayIntroBtn");
    const houseBoard = document.getElementById("houseBoard");
    const boardStatus = document.getElementById("boardStatus");
    const liveSyncPill = document.getElementById("liveSyncPill");
    const liveSyncText = document.getElementById("liveSyncText");
    const endEventBtn = document.getElementById("endEventBtn");
    const themeToggleBtn = document.getElementById("themeToggleBtn");
    const fullscreenBtn = document.getElementById("fullscreenBtn");
    const winnerOverlay = document.getElementById("winnerOverlay");
    const winnerCardsWrap = document.getElementById("winnerCardsWrap");
    const winnerRunnerUps = document.getElementById("winnerRunnerUps");
    const replayWinnerBtn = document.getElementById("replayWinnerBtn");
    const closeWinnerBtn = document.getElementById("closeWinnerBtn");
    const confetti = createConfettiEngine(document.getElementById("confettiCanvas"));

    const cardsByHouse = {};
    const flipCleanupTimers = {};
    for (const id of DEFAULT_ORDER) {
      cardsByHouse[id] = houseBoard.querySelector(`.house-card[data-house="${id}"]`);
    }

    let introTimer = null;
    let introHideTimer = null;
    let pollTimer = null;

    function setSyncBadge(mode, text) {
      liveSyncPill.dataset.state = mode;
      liveSyncText.textContent = text;
    }

    function dismissIntro() {
      clearTimeout(introTimer);
      clearTimeout(introHideTimer);
      if (introOverlay.classList.contains("is-hidden")) return;
      introOverlay.classList.add("is-exiting");
      const exitMs = prefersReducedMotion() ? 20 : 540;
      introHideTimer = setTimeout(() => {
        introOverlay.classList.add("is-hidden");
        introOverlay.classList.remove("is-exiting");
      }, exitMs);
    }

    function startIntro() {
      clearTimeout(introTimer);
      clearTimeout(introHideTimer);
      introOverlay.classList.remove("is-hidden", "is-exiting");
      introOverlay.classList.add("is-replaying");
      void introOverlay.offsetWidth;
      introOverlay.classList.remove("is-replaying");
      const waitMs = prefersReducedMotion() ? 900 : INTRO_DURATION_MS;
      introTimer = setTimeout(dismissIntro, waitMs);
    }

    function applyFlipOrder(newOrder) {
      const orderChanged = newOrder.some((id, idx) => state.order[idx] !== id);
      if (!orderChanged) {
        newOrder.forEach((id, idx) => {
          cardsByHouse[id].style.order = String(idx);
        });
        return;
      }

      const beforeLeft = {};
      for (const id of DEFAULT_ORDER) {
        beforeLeft[id] = cardsByHouse[id].getBoundingClientRect().left;
      }

      newOrder.forEach((id, idx) => {
        const card = cardsByHouse[id];
        clearTimeout(flipCleanupTimers[id]);
        card.style.transition = "none";
        card.style.transform = "none";
        card.style.order = String(idx);
      });

      const deltas = {};
      for (const id of DEFAULT_ORDER) {
        const card = cardsByHouse[id];
        const afterLeft = card.getBoundingClientRect().left;
        const dx = beforeLeft[id] - afterLeft;
        if (Math.abs(dx) > 0.5) {
          deltas[id] = dx;
          card.style.transform = `translateX(${dx}px)`;
        }
      }

      void houseBoard.offsetWidth;

      const duration = prefersReducedMotion() ? 0 : 620;
      for (const id of DEFAULT_ORDER) {
        const card = cardsByHouse[id];
        if (deltas[id] === undefined) {
          card.style.transition = "";
          card.style.transform = "";
          continue;
        }
        card.style.transition = `transform ${duration}ms cubic-bezier(0.22, 1, 0.36, 1)`;
        card.style.transform = "translateX(0)";
        flipCleanupTimers[id] = setTimeout(() => {
          card.style.transition = "";
          card.style.transform = "";
        }, duration + 40);
      }

      state.order = [...newOrder];
    }

    function createCrownSvg() {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("fill", "currentColor");
      svg.setAttribute("aria-hidden", "true");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", "M5 16L3 6l5.5 4.5L12 4l3.5 6.5L21 6l-2 10H5zm0 2h14v2H5v-2z");
      svg.appendChild(path);
      return svg;
    }

    function showWinnerScreen(viaRemote = false) {
      const { anyScored, totals, sortedOrder, ranks, leaders } = computeStandings();
      if (!anyScored) return;

      const winnerIds = sortedOrder.filter((id) => leaders.has(id));
      if (winnerIds.length === 0) return;

      state.openedViaRemoteWinner = viaRemote;
      winnerOverlay.dataset.winner = winnerIds[0];
      winnerCardsWrap.dataset.tie = winnerIds.length > 1 ? "true" : "false";
      winnerCardsWrap.textContent = "";

      const tabText = winnerIds.length > 1 ? "Joint Winner" : "Winner";

      for (const id of winnerIds) {
        const shell = document.createElement("div");
        shell.className = "winner-card-shell";

        const tab = document.createElement("div");
        tab.className = "winner-tab";
        tab.appendChild(createCrownSvg());
        const label = document.createElement("span");
        label.textContent = tabText;
        tab.appendChild(label);

        const box = document.createElement("div");
        box.className = `winner-house-box house-${id}`;

        const nameEl = document.createElement("h2");
        nameEl.className = "winner-house-name";
        nameEl.textContent = HOUSES[id].name;

        const scoreEl = document.createElement("p");
        scoreEl.className = "winner-house-score";
        scoreEl.textContent = `${formatScore(totals[id])} pts`;

        box.appendChild(nameEl);
        box.appendChild(scoreEl);
        shell.appendChild(tab);
        shell.appendChild(box);
        winnerCardsWrap.appendChild(shell);
      }

      const runnerUps = sortedOrder
        .filter((id) => totals[id] !== null && !leaders.has(id))
        .map((id) => `${ordinal(ranks[id])}: ${HOUSES[id].name} (${formatScore(totals[id])})`);
      winnerRunnerUps.textContent = runnerUps.join("  \u2022  ");

      winnerOverlay.hidden = false;
      confetti.burstWinner(winnerIds);
      closeWinnerBtn.focus();
    }

    function closeWinnerScreen() {
      winnerOverlay.hidden = true;
      state.openedViaRemoteWinner = false;
      state.dismissedWinnerVersion = state.winnerVersion;
    }

    function renderAudienceBoard(options = {}) {
      const { celebrate = true } = options;
      const { anyScored, totals, sortedOrder, ranks, leaders } = computeStandings();

      houseBoard.dataset.scored = anyScored ? "true" : "false";
      endEventBtn.disabled = !anyScored;

      for (const id of DEFAULT_ORDER) {
        const card = cardsByHouse[id];
        const score = totals[id];
        const rank = ranks[id];
        const isLeader = leaders.has(id);

        card.dataset.rank = rank ? String(rank) : "";
        card.dataset.leader = isLeader ? "true" : "false";

        card.querySelector(".rank-label").textContent = rank ? ordinal(rank) : "—";
        card.querySelector(".rank-crown").hidden = !isLeader;
        card.querySelector(".score-value").textContent = formatScore(score);
      }

      applyFlipOrder(sortedOrder);

      if (!anyScored) {
        boardStatus.textContent = "Live Scoreboard \u2022 Waiting for scores";
      } else {
        const leaderList = sortedOrder.filter((id) => leaders.has(id));
        if (leaderList.length === 1) {
          const topId = leaderList[0];
          boardStatus.textContent = `1st Position: ${HOUSES[topId].name} (${formatScore(
            totals[topId]
          )} pts)`;
        } else if (leaderList.length > 1) {
          const names = leaderList.map((id) => HOUSES[id].name).join(" & ");
          boardStatus.textContent = `Tied for 1st: ${names} (${formatScore(
            totals[leaderList[0]]
          )} pts)`;
        }
      }

      if (celebrate && anyScored) {
        const newLeaders = [...leaders].filter((id) => !state.previousLeaders.has(id));
        if (newLeaders.length > 0 && introOverlay.classList.contains("is-hidden")) {
          const card = cardsByHouse[newLeaders[0]];
          const rect = card.getBoundingClientRect();
          confetti.burstAt(
            rect.left + rect.width / 2,
            rect.top + rect.height * 0.35,
            HOUSES[newLeaders[0]].palette
          );
        }
      }

      state.previousLeaders = leaders;

      // Sync remote winner declaration from Admin screen
      if (
        state.winnerDeclared &&
        anyScored &&
        state.winnerVersion !== state.dismissedWinnerVersion &&
        winnerOverlay.hidden
      ) {
        showWinnerScreen(true);
      } else if (!state.winnerDeclared && state.openedViaRemoteWinner && !winnerOverlay.hidden) {
        closeWinnerScreen();
      } else if (!winnerOverlay.hidden && !anyScored) {
        closeWinnerScreen();
      }
    }

    async function pollServer(celebrate = true) {
      const res = await fetchScoresFromServer();
      if (res.ok && res.data) {
        setSyncBadge("live", "Live");
        if (res.data.updatedAt !== state.updatedAt || res.data.winnerVersion !== state.winnerVersion) {
          applyRemotePayload(res.data);
          renderAudienceBoard({ celebrate });
        }
      } else {
        setSyncBadge("local", "Local");
      }
    }

    function schedulePolling() {
      clearInterval(pollTimer);
      pollTimer = setInterval(() => {
        if (document.visibilityState === "visible") {
          pollServer(true);
        }
      }, POLL_INTERVAL_MS);
    }

    // Bind events
    skipIntroBtn.addEventListener("click", dismissIntro);
    replayIntroBtn.addEventListener("click", startIntro);
    endEventBtn.addEventListener("click", () => showWinnerScreen(false));
    closeWinnerBtn.addEventListener("click", closeWinnerScreen);
    replayWinnerBtn.addEventListener("click", () => {
      const { sortedOrder, leaders } = computeStandings();
      const winnerIds = sortedOrder.filter((id) => leaders.has(id));
      if (winnerIds.length > 0) confetti.burstWinner(winnerIds);
    });

    themeToggleBtn.addEventListener("click", () => {
      saveTheme(state.theme === "dark" ? "light" : "dark");
    });

    fullscreenBtn.addEventListener("click", () => {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => {});
      } else if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    });

    document.addEventListener("fullscreenchange", () => {
      fullscreenBtn.textContent = document.fullscreenElement ? "Exit Fullscreen" : "Fullscreen";
    });

    document.addEventListener("keydown", (event) => {
      if (!introOverlay.classList.contains("is-hidden")) {
        if (event.key === "Escape" || event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          dismissIntro();
        }
        return;
      }
      if (event.key === "Escape" && !winnerOverlay.hidden) {
        closeWinnerScreen();
      }
    });

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        pollServer(true);
      }
    });

    if (syncChannel) {
      syncChannel.addEventListener("message", (event) => {
        if (event.data && event.data.type === "sync" && event.data.payload) {
          applyRemotePayload(event.data.payload);
          renderAudienceBoard({ celebrate: true });
        }
      });
    }

    window.addEventListener("storage", (event) => {
      if (event.key === CACHE_KEY && loadLocalSnapshot()) {
        renderAudienceBoard({ celebrate: true });
      }
    });

    window.addEventListener("resize", () => {
      if (confetti.hasParticles()) confetti.resize();
    });

    // Boot
    loadLocalSnapshot();
    renderAudienceBoard({ celebrate: false });
    startIntro();
    pollServer(false);
    schedulePolling();
  }

  /* =========================================================
     ADMIN PAGE INITIALIZATION
     ========================================================= */

  function initAdminPage() {
    const pinGateOverlay = document.getElementById("pinGateOverlay");
    const pinForm = document.getElementById("pinForm");
    const pinInput = document.getElementById("pinInput");
    const pinErrorMsg = document.getElementById("pinErrorMsg");
    const pinTipBanner = document.getElementById("pinTipBanner");
    const dismissPinTipBtn = document.getElementById("dismissPinTipBtn");
    const lockAdminBtn = document.getElementById("lockAdminBtn");
    const adminSyncPill = document.getElementById("adminSyncPill");
    const adminSyncText = document.getElementById("adminSyncText");
    const adminStandingsStrip = document.getElementById("adminStandingsStrip");
    const houseTabs = document.querySelectorAll(".house-tab");
    const houseDrawer = document.getElementById("houseDrawer");
    const drawerHouseName = document.getElementById("drawerHouseName");
    const drawerMeta = document.getElementById("drawerMeta");
    const gameFilterInput = document.getElementById("gameFilterInput");
    const gamesGrid = document.getElementById("gamesGrid");
    const emptyFilterMsg = document.getElementById("emptyFilterMsg");
    const clearHouseBtn = document.getElementById("clearHouseBtn");
    const remoteWinnerBtn = document.getElementById("remoteWinnerBtn");
    const resetBtn = document.getElementById("resetBtn");
    const themeToggleBtn = document.getElementById("themeToggleBtn");
    const undoToast = document.getElementById("undoToast");
    const undoResetBtn = document.getElementById("undoResetBtn");

    const dirtyHouses = new Set();
    let saveDebounceTimer = null;
    let savingInFlight = false;
    let undoToastTimer = null;

    function setAdminSync(mode, text) {
      adminSyncPill.dataset.state = mode;
      adminSyncText.textContent = text;
    }

    function buildGamesGrid() {
      const fragment = document.createDocumentFragment();

      for (const game of GAMES) {
        const card = document.createElement("div");
        card.className = "game-card";
        card.dataset.gameId = game.id;
        card.dataset.gameName = game.name.toLowerCase();

        const topRow = document.createElement("div");
        topRow.className = "game-card-top";

        const title = document.createElement("h3");
        title.className = "game-title";
        title.textContent = game.name;
        topRow.appendChild(title);

        if (game.tag) {
          const tag = document.createElement("span");
          tag.className = "game-tag";
          tag.textContent = game.tag;
          topRow.appendChild(tag);
        }

        card.appendChild(topRow);

        const inputsRow = document.createElement("div");
        inputsRow.className =
          game.slots.length === 1 ? "game-inputs game-inputs-single" : "game-inputs";

        for (const slot of game.slots) {
          const field = document.createElement("label");
          field.className = "slot-field";

          const slotLabel = document.createElement("span");
          slotLabel.className = "slot-label";
          slotLabel.textContent = slot.label;

          const input = document.createElement("input");
          input.className = "game-score-input";
          input.type = "number";
          input.min = "0";
          input.step = "any";
          input.inputMode = "decimal";
          input.placeholder = "0";
          input.autocomplete = "off";
          input.dataset.gameId = game.id;
          input.dataset.slotKey = slot.key;
          input.setAttribute("aria-label", `${game.name} ${slot.label} score`);

          field.appendChild(slotLabel);
          field.appendChild(input);
          inputsRow.appendChild(field);
        }

        card.appendChild(inputsRow);
        fragment.appendChild(card);
      }

      gamesGrid.appendChild(fragment);
    }

    function populateActiveHouseInputs() {
      const houseData = state.houseGames[state.activeHouseId];
      const inputs = gamesGrid.querySelectorAll(".game-score-input");
      for (const input of inputs) {
        const val = houseData[input.dataset.gameId][input.dataset.slotKey];
        input.value = val === null ? "" : String(val);
      }
    }

    function applyGameFilter() {
      const query = gameFilterInput.value.trim().toLowerCase();
      const cards = gamesGrid.querySelectorAll(".game-card");
      let visibleCount = 0;

      for (const card of cards) {
        const matches = query === "" || card.dataset.gameName.includes(query);
        card.hidden = !matches;
        if (matches) visibleCount += 1;
      }
      emptyFilterMsg.hidden = visibleCount > 0;
    }

    function renderAdminOverview() {
      const { anyScored, totals, summaries, sortedOrder, ranks } = computeStandings();

      // Update House Tabs
      for (const tab of houseTabs) {
        const id = tab.dataset.house;
        const isActive = id === state.activeHouseId;
        tab.setAttribute("aria-pressed", isActive ? "true" : "false");
        const totalBadge = tab.querySelector(`[data-tab-total="${id}"]`);
        totalBadge.textContent = totals[id] === null ? "0" : formatScore(totals[id]);
      }

      // Update Active Drawer Header
      houseDrawer.dataset.house = state.activeHouseId;
      drawerHouseName.textContent = HOUSES[state.activeHouseId].name;
      const activeSummary = summaries[state.activeHouseId];
      const totalLabel = activeSummary.total === null ? "0" : formatScore(activeSummary.total);
      const gamesWord = activeSummary.scoredGames === 1 ? "game" : "games";
      drawerMeta.textContent = `${activeSummary.scoredGames} ${gamesWord} scored \u2022 Total: ${totalLabel} pts`;
      clearHouseBtn.disabled = activeSummary.scoredEntries === 0;

      // Update Standings Strip
      adminStandingsStrip.textContent = "";
      for (const id of sortedOrder) {
        const chip = document.createElement("div");
        chip.className = "standing-chip";

        const left = document.createElement("div");
        left.className = "standing-chip-left";

        const dot = document.createElement("span");
        dot.className = "tab-dot";
        dot.style.background =
          id === "ruby"
            ? "var(--ruby-solid)"
            : id === "sapphire"
              ? "var(--sapphire-solid)"
              : id === "emerald"
                ? "var(--emerald-solid)"
                : "var(--topaz-solid)";

        const rankSpan = document.createElement("span");
        rankSpan.className = "standing-rank";
        rankSpan.textContent = ranks[id] ? ordinal(ranks[id]) : "—";

        const nameSpan = document.createElement("span");
        nameSpan.textContent = HOUSES[id].name;

        left.appendChild(dot);
        left.appendChild(rankSpan);
        left.appendChild(nameSpan);

        const scoreSpan = document.createElement("span");
        scoreSpan.className = "standing-score";
        scoreSpan.textContent = formatScore(totals[id]);

        chip.appendChild(left);
        chip.appendChild(scoreSpan);
        adminStandingsStrip.appendChild(chip);
      }

      // Update Bottom Action Buttons
      resetBtn.disabled = !anyScored;
      remoteWinnerBtn.disabled = !anyScored;
      remoteWinnerBtn.textContent = state.winnerDeclared
        ? "Hide Winner on Audience"
        : "Show Winner on Audience";
    }

    function switchHouseTab(houseId) {
      if (state.activeHouseId === houseId) return;
      flushDirtyHouses();
      state.activeHouseId = houseId;
      populateActiveHouseInputs();
      renderAdminOverview();
    }

    async function flushDirtyHouses() {
      clearTimeout(saveDebounceTimer);
      if (savingInFlight || dirtyHouses.size === 0) return;

      const houseId = dirtyHouses.values().next().value;
      dirtyHouses.delete(houseId);
      savingInFlight = true;
      setAdminSync("saving", "Saving...");

      const res = await postScoreAction({
        action: "update-house",
        houseId,
        games: state.houseGames[houseId],
      });

      savingInFlight = false;

      if (res.ok && res.data) {
        if (typeof res.data.updatedAt === "number") {
          state.updatedAt = res.data.updatedAt;
        }
        setAdminSync("live", "Synced");
      } else if (res.status === 401) {
        setAdminSync("error", "PIN Required");
        openPinGate();
      } else {
        setAdminSync("local", "Local Saved");
      }

      if (dirtyHouses.size > 0) {
        flushDirtyHouses();
      }
    }

    function handleGameInput(input, immediate = false) {
      const gameId = input.dataset.gameId;
      const slotKey = input.dataset.slotKey;
      const houseId = state.activeHouseId;
      state.houseGames[houseId][gameId][slotKey] = parseScoreValue(input.value);
      state.updatedAt = Date.now();

      saveLocalSnapshot(true);
      renderAdminOverview();
      dirtyHouses.add(houseId);

      clearTimeout(saveDebounceTimer);
      if (immediate) {
        flushDirtyHouses();
      } else {
        setAdminSync("saving", "Saving...");
        saveDebounceTimer = setTimeout(flushDirtyHouses, SAVE_DEBOUNCE_MS);
      }
    }

    function showUndoToast(message) {
      clearTimeout(undoToastTimer);
      undoToast.querySelector("span").textContent = message;
      undoToast.hidden = false;
      undoToastTimer = setTimeout(() => {
        undoToast.hidden = true;
        state.undoSnapshot = null;
      }, 5500);
    }

    async function clearActiveHouse() {
      const houseId = state.activeHouseId;
      dirtyHouses.delete(houseId);
      clearTimeout(saveDebounceTimer);
      state.undoSnapshot = cloneAllHouses(state.houseGames);
      state.houseGames[houseId] = createEmptyHouseScores();
      state.updatedAt = Date.now();

      populateActiveHouseInputs();
      saveLocalSnapshot(true);
      renderAdminOverview();
      showUndoToast(`${HOUSES[houseId].name} scores cleared.`);

      setAdminSync("saving", "Saving...");
      const res = await postScoreAction({ action: "clear-house", houseId });
      if (res.ok && res.data) {
        applyRemotePayload(res.data);
        setAdminSync("live", "Synced");
      } else if (res.status === 401) {
        openPinGate();
      } else {
        setAdminSync("local", "Local Saved");
      }
    }

    async function resetAllScores() {
      dirtyHouses.clear();
      clearTimeout(saveDebounceTimer);
      state.undoSnapshot = cloneAllHouses(state.houseGames);
      state.houseGames = createEmptyAllHouses();
      state.winnerDeclared = false;
      state.updatedAt = Date.now();

      populateActiveHouseInputs();
      saveLocalSnapshot(true);
      renderAdminOverview();
      showUndoToast("All scores cleared.");

      setAdminSync("saving", "Saving...");
      const res = await postScoreAction({ action: "reset-all" });
      if (res.ok && res.data) {
        applyRemotePayload(res.data);
        setAdminSync("live", "Synced");
      } else if (res.status === 401) {
        openPinGate();
      } else {
        setAdminSync("local", "Local Saved");
      }
    }

    async function undoLastClear() {
      if (!state.undoSnapshot) return;
      clearTimeout(undoToastTimer);
      state.houseGames = cloneAllHouses(state.undoSnapshot);
      state.undoSnapshot = null;
      state.updatedAt = Date.now();
      undoToast.hidden = true;

      populateActiveHouseInputs();
      saveLocalSnapshot(true);
      renderAdminOverview();

      setAdminSync("saving", "Saving...");
      const res = await postScoreAction({
        action: "restore-all",
        houseGames: state.houseGames,
      });
      if (res.ok && res.data) {
        applyRemotePayload(res.data);
        setAdminSync("live", "Synced");
      } else {
        setAdminSync("local", "Local Saved");
      }
    }

    async function toggleRemoteWinner() {
      await flushDirtyHouses();
      const nextDeclared = !state.winnerDeclared;
      state.winnerDeclared = nextDeclared;
      if (nextDeclared) state.winnerVersion += 1;
      state.updatedAt = Date.now();

      saveLocalSnapshot(true);
      renderAdminOverview();

      setAdminSync("saving", "Saving...");
      const res = await postScoreAction({
        action: "set-winner",
        winnerDeclared: nextDeclared,
      });
      if (res.ok && res.data) {
        applyRemotePayload(res.data);
        renderAdminOverview();
        setAdminSync("live", "Synced");
      } else if (res.status === 401) {
        openPinGate();
      } else {
        setAdminSync("local", "Local Saved");
      }
    }

    function openPinGate() {
      pinErrorMsg.hidden = true;
      pinInput.value = "";
      pinGateOverlay.hidden = false;
      pinInput.focus();
    }

    function closePinGate() {
      pinGateOverlay.hidden = true;
    }

    async function verifyStoredOrSubmittedPin(pin) {
      const res = await postScoreAction({ action: "verify-pin", pin });
      if (res.ok) {
        state.adminPin = pin;
        try {
          sessionStorage.setItem(PIN_SESSION_KEY, pin);
        } catch (_) {}
        closePinGate();
        lockAdminBtn.hidden = !state.pinRequired;
        return true;
      }
      return false;
    }

    // Bind Admin events
    for (const tab of houseTabs) {
      tab.addEventListener("click", () => switchHouseTab(tab.dataset.house));
    }

    gamesGrid.addEventListener("input", (event) => {
      const input = event.target.closest(".game-score-input");
      if (input) handleGameInput(input, false);
    });

    gamesGrid.addEventListener(
      "blur",
      (event) => {
        const input = event.target.closest(".game-score-input");
        if (!input) return;
        const parsed = parseScoreValue(input.value);
        if (input.value.trim() !== "" && parsed === null) {
          const prev = state.houseGames[state.activeHouseId][input.dataset.gameId][input.dataset.slotKey];
          input.value = prev === null ? "" : String(prev);
        }
        handleGameInput(input, true);
      },
      true
    );

    gamesGrid.addEventListener("keydown", (event) => {
      const input = event.target.closest(".game-score-input");
      if (input && event.key === "Enter") {
        event.preventDefault();
        handleGameInput(input, true);
      }
    });

    gameFilterInput.addEventListener("input", applyGameFilter);
    clearHouseBtn.addEventListener("click", clearActiveHouse);
    resetBtn.addEventListener("click", resetAllScores);
    undoResetBtn.addEventListener("click", undoLastClear);
    remoteWinnerBtn.addEventListener("click", toggleRemoteWinner);

    themeToggleBtn.addEventListener("click", () => {
      saveTheme(state.theme === "dark" ? "light" : "dark");
    });

    dismissPinTipBtn.addEventListener("click", () => {
      pinTipBanner.hidden = true;
      try {
        sessionStorage.setItem(TIP_DISMISSED_KEY, "1");
      } catch (_) {}
    });

    lockAdminBtn.addEventListener("click", () => {
      state.adminPin = "";
      try {
        sessionStorage.removeItem(PIN_SESSION_KEY);
      } catch (_) {}
      openPinGate();
    });

    pinForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const pin = pinInput.value.trim();
      if (!pin) return;
      const valid = await verifyStoredOrSubmittedPin(pin);
      if (!valid) {
        pinErrorMsg.hidden = false;
        pinInput.select();
      }
    });

    // Boot Admin
    async function bootAdmin() {
      buildGamesGrid();
      loadLocalSnapshot();
      populateActiveHouseInputs();
      renderAdminOverview();

      const res = await fetchScoresFromServer();
      if (res.ok && res.data) {
        applyRemotePayload(res.data);
        populateActiveHouseInputs();
        renderAdminOverview();
        setAdminSync("live", "Synced");

        if (state.pinRequired) {
          pinTipBanner.hidden = true;
          lockAdminBtn.hidden = false;
          let savedPin = "";
          try {
            savedPin = sessionStorage.getItem(PIN_SESSION_KEY) || "";
          } catch (_) {}
          if (!savedPin || !(await verifyStoredOrSubmittedPin(savedPin))) {
            openPinGate();
          }
        } else {
          let tipDismissed = false;
          try {
            tipDismissed = sessionStorage.getItem(TIP_DISMISSED_KEY) === "1";
          } catch (_) {}
          pinTipBanner.hidden = tipDismissed;
        }
      } else {
        setAdminSync("local", "Local Mode");
      }
    }

    bootAdmin();
  }

  /* =========================================================
     ENTRY POINT
     ========================================================= */

  loadTheme();
  const page = document.body.dataset.page;
  if (page === "admin") {
    initAdminPage();
  } else {
    initAudiencePage();
  }
})();
