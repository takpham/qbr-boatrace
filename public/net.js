"use strict";

function createNet(options) {
  const role = options.role || "player";
  let token = options.token || "";
  let roomId = options.roomId || "";
  let hostToken = options.hostToken || "";
  let ws = null;
  let sse = null;
  let closed = false;
  let tries = 0;
  let mode = "ws";
  let pingTimer = null;
  let pollTimer = null;
  let pollInFlight = false;
  let pollEpoch = 0;
  let actionInFlight = false;
  let pendingActions = [];
  let lastPhase = "lobby";
  let pollConfig = { lobby: 900, racing: 250, finished: 1500 };

  function setStatus(text) {
    options.onStatus?.(text);
  }

  function wsUrl() {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    return `${proto}://${location.host}/ws`;
  }

  function handleState(state) {
    if (!state || typeof state !== "object") return;
    if (state.phase) lastPhase = state.phase;
    options.onState?.(state);
  }

  function handlePayload(msg) {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "state") handleState(msg.state);
    if (msg.type === "you") {
      if (msg.player?.token) token = msg.player.token;
      options.onYou?.(msg.player);
    }
    if (msg.type === "error") options.onError?.(msg.error || "Something went wrong.");
  }

  function send(payload) {
    if (mode === "ws" && ws && ws.readyState === 1) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  async function post(url, body) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      const err = new Error(data.error || "Request failed");
      err.data = data;
      throw err;
    }
    return data;
  }

  function schedulePoll(delayMs) {
    if (closed || mode !== "poll") return;
    clearTimeout(pollTimer);
    const delay = typeof delayMs === "number"
      ? delayMs
      : lastPhase === "racing"
        ? pollConfig.racing
        : lastPhase === "finished"
          ? pollConfig.finished
          : pollConfig.lobby;
    pollTimer = setTimeout(pollOnce, delay);
  }

  async function pollOnce() {
    if (closed || !roomId || mode !== "poll" || pollInFlight) return;
    if (actionInFlight) {
      schedulePoll(120);
      return;
    }
    pollInFlight = true;
    const epoch = pollEpoch;
    try {
      const params = new URLSearchParams({ room: roomId });
      if (token) params.set("token", token);
      const res = await fetch(`/api/state?${params}`, { cache: "no-store" });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setStatus(res.status === 404 ? "Room expired" : "Reconnecting…");
        if (res.status === 404) options.onError?.(err.error || "Room not found.");
        schedulePoll(1500);
        return;
      }
      const data = await res.json();
      setStatus("Live");
      if (epoch !== pollEpoch || actionInFlight) {
        schedulePoll();
        return;
      }
      if (data.you) {
        if (data.you.token) token = data.you.token;
        options.onYou?.(data.you);
      }
      handleState(data);
      schedulePoll();
    } catch {
      setStatus("Reconnecting…");
      schedulePoll(1200);
    } finally {
      pollInFlight = false;
    }
  }

  async function drainActions() {
    if (actionInFlight) return;
    actionInFlight = true;
    try {
      while (!closed && pendingActions.length > 0) {
        const next = pendingActions.shift();
        pollEpoch += 1;
        let outcome;
        try {
          const data = await post("/api/action", { token, action: next.action, roomId });
          pollEpoch += 1;
          if (data.state) handleState(data.state);
          outcome = { ok: true, ...data };
        } catch (err) {
          pollEpoch += 1;
          if (err.data?.state) handleState(err.data.state);
          if (!/cooldown/i.test(err.message)) options.onError?.(err.message);
          outcome = { ok: false, error: err.message, state: err.data?.state || null };
        }
        for (const resolve of next.waiters) resolve(outcome);
      }
    } finally {
      actionInFlight = false;
      if (mode === "poll") schedulePoll();
    }
  }

  function startPoll() {
    if (closed || !roomId) return;
    mode = "poll";
    ws?.close();
    sse?.close();
    setStatus("Connecting…");
    pollOnce();
  }

  function openSse() {
    if (closed || !roomId) return;
    mode = "sse";
    if (sse) sse.close();
    const params = new URLSearchParams({ room: roomId });
    if (token) params.set("token", token);
    sse = new EventSource(`/api/stream?${params}`);
    setStatus("Live via backup link");
    sse.addEventListener("state", (event) => {
      try { handleState(JSON.parse(event.data)); } catch { /* ignore */ }
    });
    sse.addEventListener("you", (event) => {
      try {
        const player = JSON.parse(event.data);
        if (player?.token) token = player.token;
        options.onYou?.(player);
      } catch { /* ignore */ }
    });
    sse.onerror = () => {
      setStatus("Reconnecting…");
      sse.close();
      setTimeout(openSse, 1200);
    };
  }

  function hello() {
    send({ type: "hello", role, token, roomId, hostToken });
  }

  function openWs() {
    if (closed || !roomId) return;
    mode = "ws";
    setStatus(tries ? "Reconnecting…" : "Connecting…");
    ws = new WebSocket(wsUrl());
    ws.addEventListener("open", () => {
      tries = 0;
      setStatus("Live");
      hello();
    });
    ws.addEventListener("message", (event) => {
      try { handlePayload(JSON.parse(event.data)); } catch { /* ignore */ }
    });
    ws.addEventListener("close", () => {
      if (closed) return;
      tries += 1;
      setStatus("Reconnecting…");
      if (tries >= 3) startPoll();
      else setTimeout(openWs, Math.min(4000, 400 * tries));
    });
    ws.addEventListener("error", () => {
      try { ws.close(); } catch { /* ignore */ }
    });
  }

  async function init() {
    try {
      const res = await fetch("/api/config", { cache: "no-store" });
      if (res.ok) {
        const cfg = await res.json();
        if (cfg.pollMs) pollConfig = { ...pollConfig, ...cfg.pollMs };
        if (cfg.realtime === "poll") {
          startPoll();
          return;
        }
      }
    } catch { /* fall through to ws */ }
    openWs();
  }

  init();
  pingTimer = setInterval(() => {
    if (mode === "ws") send({ type: "ping" });
  }, 20000);

  return {
    setToken(next) {
      token = next || "";
      if (mode === "ws") hello();
      else if (mode === "sse") openSse();
      else schedulePoll(50);
    },
    join(name) {
      if (send({ type: "join", name, token, roomId })) return Promise.resolve();
      pollEpoch += 1;
      return post("/api/join", { name, token, roomId }).then((data) => {
        pollEpoch += 1;
        if (data.player) {
          token = data.player.token;
          options.onYou?.(data.player);
        }
        if (data.state) handleState(data.state);
        if (mode === "sse") openSse();
        if (mode === "poll") schedulePoll(100);
      });
    },
    action(action) {
      if (send({ type: "action", action, roomId })) {
        return Promise.resolve({ ok: true, transport: "ws" });
      }
      return new Promise((resolve) => {
        if (action === "turbo") {
          const existing = pendingActions.find((item) => item.action === "turbo");
          if (existing) {
            existing.waiters.push(resolve);
          } else {
            pendingActions.unshift({ action: "turbo", waiters: [resolve] });
          }
        } else {
          const idx = pendingActions.findIndex((item) => item.action !== "turbo");
          if (idx >= 0) {
            pendingActions[idx].action = action;
            pendingActions[idx].waiters.push(resolve);
          } else {
            pendingActions.push({ action, waiters: [resolve] });
          }
        }
        drainActions();
      });
    },
    admin(action) {
      if (send({ type: "admin", action, roomId, hostToken })) return Promise.resolve();
      pollEpoch += 1;
      return post("/api/admin", { action, roomId, hostToken }).then((data) => {
        pollEpoch += 1;
        if (data.state) handleState(data.state);
        if (mode === "poll") schedulePoll(100);
      }).catch((err) => options.onError?.(err.message));
    },
    close() {
      closed = true;
      clearInterval(pingTimer);
      clearTimeout(pollTimer);
      ws?.close();
      sse?.close();
    },
  };
}
