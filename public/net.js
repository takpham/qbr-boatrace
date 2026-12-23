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
      throw new Error(data.error || "Request failed");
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
    pollInFlight = true;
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
      return post("/api/join", { name, token, roomId }).then((data) => {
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
      if (send({ type: "action", action, roomId })) return Promise.resolve();
      return post("/api/action", { token, action, roomId }).then((data) => {
        if (data.state) handleState(data.state);
      }).catch((err) => {
        if (!/cooldown/i.test(err.message)) options.onError?.(err.message);
      });
    },
    admin(action) {
      if (send({ type: "admin", action, roomId, hostToken })) return Promise.resolve();
      return post("/api/admin", { action, roomId, hostToken }).then((data) => {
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
