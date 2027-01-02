const express = require("express");
const http = require("http");
const crypto = require("crypto");
const { Server } = require("socket.io");
const cors = require("cors");

const app = express();
app.disable("x-powered-by");
app.use((req, res, next) => {
  res.set({ "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
  next();
});
app.use(cors());
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
  },
});

app.use(express.json());

const activeSessions = new Map(); // sessionId -> { agentSocketId, token, createdAt, viewers, history, historyBytes }

// Scrollback kept per session so a viewer who joins a quiet terminal sees what
// happened before they arrived instead of a blank screen. Bounded because the
// relay holds this in memory for every live session.
const MAX_HISTORY_BYTES = 64 * 1024;

// Chat is replayed to late joiners the same way scrollback is, and bounded for the
// same reason — the relay holds it in memory for the life of the session.
const MAX_CHAT_MESSAGES = 100;
const MAX_MESSAGE_LENGTH = 2000;
const MAX_NICKNAME_LENGTH = 24;
const DEFAULT_COLOR = "#22c55e";

// How long a session may sit with nobody watching before it is torn down. A grace
// period rather than an instant reap because a viewer refreshing the page drops the
// viewer count to zero for a second, and that must not kill the host's session.
const EMPTY_SESSION_TIMEOUT_MS = Number(process.env.EMPTY_SESSION_TIMEOUT_MS || 60000);

// How long a session outlives its host's connection, so a brief network drop on the
// host's side does not end it for every viewer.
const HOST_GRACE_MS = Number(process.env.HOST_GRACE_MS || 30000);

// Ceilings on what one relay will hold, so a flood of sessions or viewers is refused
// instead of exhausting memory.
const MAX_SESSIONS = Number(process.env.MAX_SESSIONS || 2000);
const MAX_VIEWERS_PER_SESSION = Number(process.env.MAX_VIEWERS_PER_SESSION || 50);

// A paste arrives from the client in chunks well under this.
const MAX_INPUT_LENGTH = 64 * 1024;
const MAX_TOKEN_LENGTH = 128;
// People remembered per session, so a refresh keeps what the host allowed them.
const MAX_MEMBERS = 500;
// People who can be in one session's waiting room at once.
const MAX_WAITING = 50;
// How often others are told that somebody is still typing.
const TYPING_INTERVAL_MS = 700;
const MAX_COLS = 1000;
const MAX_ROWS = 500;

// Per-socket budgets: a burst that may be spent at once, refilled at perSecond. Input is
// generous because full-screen programs report every mouse movement as input, and a
// dropped keystroke is worse than a busy relay.
const RATE_LIMITS = {
  "register-session": { burst: 10, perSecond: 1 },
  "join-session": { burst: 10, perSecond: 1 },
  "stop-session": { burst: 5, perSecond: 1 },
  "nickname-change": { burst: 5, perSecond: 1 },
  "chat-message": { burst: 10, perSecond: 2 },
  resize: { burst: 30, perSecond: 15 },
  cursor: { burst: 80, perSecond: 40 },
  "request-write": { burst: 5, perSecond: 0.5 },
  "host-action": { burst: 40, perSecond: 10 },
  "terminal-input": { burst: 500, perSecond: 250 },
};

function takeToken(buckets, event) {
  const limit = RATE_LIMITS[event];
  if (!limit) return true;

  const now = Date.now();
  const bucket = buckets[event] || (buckets[event] = { tokens: limit.burst, at: now });
  bucket.tokens = Math.min(limit.burst, bucket.tokens + ((now - bucket.at) / 1000) * limit.perSecond);
  bucket.at = now;

  if (bucket.tokens < 1) return false;
  bucket.tokens -= 1;
  return true;
}

function isSize(value, max) {
  return Number.isInteger(value) && value > 0 && value <= max;
}

// Nicknames and chat are rendered in every other viewer's browser, so control
// characters and oversized strings are stripped here rather than trusted.
function cleanText(value, maxLength) {
  if (typeof value !== "string") return "";

  let out = "";
  for (const ch of value) {
    const code = ch.codePointAt(0);
    out += code < 32 || code === 127 ? " " : ch;
  }

  return out.trim().slice(0, maxLength);
}

function cleanColor(value) {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : DEFAULT_COLOR;
}

// What the host runs, for the viewers' AI prompts. It ends up inside those prompts, so
// it is held to the few characters a system or shell name needs.
function cleanSystem(value) {
  const clean = (part) => (typeof part === "string" ? part.replace(/[^\w .-]/g, "").slice(0, 30) : "");
  const system = { os: clean(value?.os), shell: clean(value?.shell) };
  return system.os || system.shell ? system : null;
}

function participantList(session) {
  return Array.from(session.participants.values());
}

// Whether a viewer may type. Agents that send a host key let the host decide; sessions
// from older agents have nobody to ask, so there everyone may, as before.
function canWrite(session, participant) {
  if (!participant || session.readOnly) return false;
  return participant.host || participant.write || session.policy.write;
}

// The one viewer whose window sets the shell's size: the host, or failing that whoever has
// been here longest of those who may type. participants is a Map, so its insertion order
// *is* join order.
function controllerId(session) {
  const everyone = participantList(session);
  if (!session.hostKey) return everyone[0]?.id ?? null;
  return (everyone.find((p) => p.host) || everyone.find((p) => canWrite(session, p)))?.id ?? null;
}

// Programs ask the terminal questions, and the viewer's terminal answers by itself. Mouse
// and focus reports arrive the same way. None of it is somebody typing.
const TERMINAL_REPORT = /^(?:\x1b\[[?>=]?[\d;]*[cnRy]|\x1b\[\?[\d;]*\$y|\x1b\[<[\d;]+[mM]|\x1b\[M[^]{3}|\x1b\[[IO]|\x1b[\]P][^]*)+$/;

// What the relay remembers about a browser in this session. Keyed by the random id each
// browser keeps to itself, which is never sent to anybody else.
function remember(session, clientId, changes) {
  if (!clientId) return;
  const member = { ...session.members.get(clientId), ...changes };
  session.members.delete(clientId);
  session.members.set(clientId, member);
  if (session.members.size > MAX_MEMBERS) session.members.delete(session.members.keys().next().value);
}

function announceController(sessionId, session) {
  const id = controllerId(session);

  if (id === session.announcedController) return;

  session.announcedController = id;
  io.to(sessionId).emit("controller-changed", { id });
}

function cancelEmptyTimer(session) {
  if (!session.emptyTimer) return;
  clearTimeout(session.emptyTimer);
  session.emptyTimer = null;
}

// Started only when the last viewer leaves a session someone had joined, so a session
// waiting for its first viewer is never reaped.
function scheduleEmptyTimeout(sessionId, session) {
  cancelEmptyTimer(session);

  session.emptyTimer = setTimeout(() => {
    // The session may have been replaced or deleted while the timer was pending.
    if (activeSessions.get(sessionId) !== session) return;
    if (session.participants.size > 0) return;

    console.log(`Session idle with no viewers, ending: ${sessionId}`);

    emitToAgent(session, "force-stop");
    endSession(sessionId, session);
  }, EMPTY_SESSION_TIMEOUT_MS);
}

// Sent to the agent's socket alone, never the room: input can hold a password somebody is
// typing, and the other viewers have no business receiving it.
function emitToAgent(session, event, ...args) {
  if (session.agentSocketId) io.to(session.agentSocketId).emit(event, ...args);
}

function endSession(sessionId, session) {
  cancelEmptyTimer(session);
  clearTimeout(session.hostTimer);
  activeSessions.delete(sessionId);
  io.to(sessionId).emit("session-ended");
  // They are not in the room, so they have to be told one by one.
  for (const id of session.waiting.keys()) io.to(id).emit("session-ended");
}

// The agent's connection dropped without it saying goodbye. It may be back in a moment.
function scheduleHostTimeout(sessionId, session) {
  clearTimeout(session.hostTimer);

  session.hostTimer = setTimeout(() => {
    if (activeSessions.get(sessionId) !== session || session.agentSocketId) return;

    console.log(`Host did not return, ending: ${sessionId}`);
    endSession(sessionId, session);
  }, HOST_GRACE_MS);
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// A session registered without a key (an agent older than the access-key change)
// stays open to anyone with the code, exactly as it behaved before.
function isAuthorized(session, token) {
  if (!session.token) return true;
  return safeEqual(session.token, token || "");
}

// The access key is in every viewer's link, so it cannot prove who the host is. Agents
// register a second secret that is never shared; without this check any viewer could
// re-register the session as its host. Older agents send none and fall back to the key.
function isHost(session, token, hostSecret) {
  if (session.hostSecret) return safeEqual(session.hostSecret, hostSecret);
  return isAuthorized(session, token);
}

// Both events accept either the legacy bare-string payload or { sessionId, token }.
function readSessionPayload(payload) {
  if (typeof payload === "string") return { sessionId: payload, token: null };
  const token = payload?.token;
  return {
    sessionId: typeof payload?.sessionId === "string" ? payload.sessionId : null,
    token: typeof token === "string" && token && token.length <= MAX_TOKEN_LENGTH ? token : null,
  };
}

function appendHistory(session, data) {
  // One oversized chunk must not get past the cap the loop below enforces.
  const chunk = data.slice(-MAX_HISTORY_BYTES);
  session.history.push(chunk);
  session.historyBytes += Buffer.byteLength(chunk);

  while (session.historyBytes > MAX_HISTORY_BYTES && session.history.length > 1) {
    session.historyBytes -= Buffer.byteLength(session.history.shift());
  }
}

app.get("/", (req, res) => {
  res.send("Remote Terminal Relay Server is running.");
});

// Listing live session codes publicly is the same as handing out shell access,
// so this is off unless an ADMIN_TOKEN is configured, and 404s otherwise.
app.get("/sessions", (req, res) => {
  const adminToken = process.env.ADMIN_TOKEN;

  if (!adminToken || !safeEqual(adminToken, req.get("x-admin-token") || "")) {
    return res.status(404).json({ error: "Not found" });
  }

  const sessions = Array.from(activeSessions.entries()).map(([sessionId, info]) => ({
    sessionId,
    viewers: info.viewers,
    createdAt: info.createdAt,
    protected: Boolean(info.token),
  }));
  res.json(sessions);
});

app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    uptime: process.uptime(),
    activeSessions: activeSessions.size,
    timestamp: new Date().toISOString(),
  });
});

// Takes a viewer out of whatever session it is in: on disconnect, or when it joins again.
function leaveSession(socket) {
  if (socket.waitingFor) stopWaiting(socket);

  const sessionId = socket.sessionId;
  if (socket.role !== "viewer" || !sessionId) return;

  socket.leave(sessionId);
  socket.sessionId = null;
  socket.role = null;

  const session = activeSessions.get(sessionId);
  if (!session || !session.participants.delete(socket.id)) return;

  session.viewers = session.participants.size;
  io.to(sessionId).emit("presence-leave", { id: socket.id });
  io.to(sessionId).emit("viewer-count", session.viewers);

  // Whoever is now longest-present inherits control of the session.
  announceController(sessionId, session);

  if (session.participants.size === 0) {
    scheduleEmptyTimeout(sessionId, session);
  }

  io.to(sessionId).emit("viewer-disconnected", { viewers: session.viewers });
}

// Puts a viewer into a session they have been cleared to join.
function enterSession(socket, sessionId, session, visitor) {
  // Joining again, or moving to another session, first leaves the old one. Otherwise the
  // viewer is counted twice, or stays behind holding control of a session it left.
  leaveSession(socket);

  if (session.participants.size >= MAX_VIEWERS_PER_SESSION) {
    socket.emit("session-joined", {
      status: "error",
      reason: "session_full",
      message: "This session has reached its viewer limit",
    });
    return;
  }

  socket.join(sessionId);

  socket.sessionId = sessionId;
  socket.role = "viewer";
  socket.clientId = visitor.clientId;

  socket.emit("session-joined", {
    status: "success",
    readOnly: Boolean(session.readOnly),
    size: session.size,
    hostOnline: Boolean(session.agentSocketId),
    system: session.system,
  });

  // Replay the buffered scrollback before any live output arrives.
  if (session.history.length > 0) {
    socket.emit("terminal-history", session.history.join(""));
  }

  // The participant id is the socket id, never a client-supplied one, so nobody
  // can claim another viewer's identity by sending their id.
  const participant = {
    id: socket.id,
    nickname: cleanText(visitor.nickname, MAX_NICKNAME_LENGTH) || "guest",
    color: cleanColor(visitor.color),
    host: visitor.host,
    write: !visitor.host && Boolean(session.members.get(visitor.clientId)?.write),
    asking: false,
  };
  // Not for the host: a guest tab in the same browser would then skip the waiting room.
  if (!visitor.host) remember(session, visitor.clientId, {});

  session.participants.set(socket.id, participant);

  // Someone is watching again, so the idle teardown no longer applies.
  cancelEmptyTimer(session);

  socket.emit("presence-state", {
    participants: participantList(session),
    you: participant.id,
    controller: controllerId(session),
    managed: Boolean(session.hostKey),
    policy: session.policy,
  });
  socket.emit("chat-history", { messages: session.chat });
  socket.to(sessionId).emit("presence-join", { participant });
  announceController(sessionId, session);

  session.viewers = session.participants.size;

  socket.to(sessionId).emit("user-connected", {
    viewers: session.viewers,
  });

  console.log(`Viewer joined session: ${sessionId} as ${participant.nickname}`);
  io.to(sessionId).emit("viewer-count", session.viewers);
  if (visitor.host) announceWaiting(session);
}

// Only hosts are told who is waiting.
function announceWaiting(session) {
  const waiting = Array.from(session.waiting.values(), ({ id, nickname, color }) => ({ id, nickname, color }));
  for (const participant of participantList(session)) {
    if (participant.host) io.to(participant.id).emit("waiting-list", { waiting });
  }
}

function stopWaiting(socket) {
  const session = activeSessions.get(socket.waitingFor);
  socket.waitingFor = null;
  if (session?.waiting.delete(socket.id)) announceWaiting(session);
}

// The host's answer to people in the waiting room.
function answerWaiting(sessionId, session, people, admitted) {
  for (const { id, visitor } of people) {
    session.waiting.delete(id);
    const viewer = io.sockets.sockets.get(id);
    if (!viewer) continue;

    viewer.waitingFor = null;
    if (admitted) {
      enterSession(viewer, sessionId, session, visitor);
    } else {
      viewer.emit("session-joined", {
        status: "error",
        reason: "declined",
        message: "The host didn't let you in to this session",
      });
    }
  }
  announceWaiting(session);
}

io.on("connection", (socket) => {
  console.log("Connection established:", socket.id);

  const buckets = {};

  // Every client event goes through here. Payloads come from strangers: an exception in a
  // bare socket.on handler is uncaught, and would take down every session on the relay.
  const on = (event, handler) => {
    socket.on(event, (payload) => {
      if (!takeToken(buckets, event)) return;

      try {
        handler(payload ?? {});
      } catch (error) {
        console.error(`Error handling "${event}" from ${socket.id}:`, error);
      }
    });
  };

  // Agents use this to announce their session code
  on("register-session", (payload) => {
    const { sessionId, token } = readSessionPayload(payload);
    const readOnly = typeof payload === "object" && payload ? Boolean(payload.readOnly) : false;
    const secret = payload?.hostSecret;
    const hostSecret = typeof secret === "string" && secret && secret.length <= MAX_TOKEN_LENGTH ? secret : null;
    // In the host's own link only. A viewer who presents it gets the host's controls.
    const ownKey = payload?.hostKey;
    const hostKey = typeof ownKey === "string" && ownKey && ownKey.length <= MAX_TOKEN_LENGTH ? ownKey : null;

    if (!/^\d{6}$/.test(sessionId || "")) return;

    // One socket is one thing: a viewer cannot turn into an agent, nor an agent move codes.
    if (socket.role && !(socket.role === "agent" && socket.sessionId === sessionId)) return;
    if (socket.waitingFor) return;

    const existing = activeSessions.get(sessionId);

    if (existing) {
      // Only the agent that opened the session may reclaim the code — otherwise
      // a second agent could register over a live session and take its viewers.
      if (!isHost(existing, token, hostSecret)) {
        socket.emit("register-rejected", { reason: "code_in_use" });
        console.log(`Registration rejected (code in use): ${sessionId}`);
        return;
      }
      // Same agent reconnecting: keep its viewers and scrollback.
      const previous = existing.agentSocketId;
      existing.agentSocketId = socket.id;
      existing.readOnly = readOnly;
      existing.system = cleanSystem(payload?.system);
      clearTimeout(existing.hostTimer);

      // The old connection can linger half-open for up to 45 s before it times out.
      if (previous && previous !== socket.id) io.in(previous).socketsLeave(sessionId);
    } else {
      if (activeSessions.size >= MAX_SESSIONS) {
        socket.emit("register-rejected", { reason: "relay_full" });
        return;
      }

      activeSessions.set(sessionId, {
        agentSocketId: socket.id,
        token,
        hostSecret,
        hostKey,
        policy: {
          // --allow-typing is for sharing without anybody at the host's controls, so there
          // would be nobody to open the door either.
          open: !hostKey || payload?.allowTyping === true,
          write: !hostKey || payload?.allowTyping === true,
          chat: true,
          cursors: true,
          locked: false,
        },
        waiting: new Map(), // socket.id -> { id, nickname, color, visitor }
        members: new Map(), // browser id -> { write, removed }
        readOnly,
        system: cleanSystem(payload?.system),
        size: null, // { cols, rows } of the shared shell, once known
        hostTimer: null,
        createdAt: Date.now(),
        viewers: 0,
        history: [],
        historyBytes: 0,
        participants: new Map(), // socket.id -> { id, nickname, color, host, write, asking }, in join order
        announcedController: null,
        emptyTimer: null,
        chat: [],
      });
    }

    socket.join(sessionId);

    socket.sessionId = sessionId;
    socket.role = "agent";

    socket.emit("session-registered", { sessionId, protected: Boolean(token), readOnly });

    if (existing) {
      socket.to(sessionId).emit("host-status", { online: true });
      // Catch the agent up on what it missed: somebody may have joined, or resized.
      if (existing.participants.size > 0) socket.emit("user-connected", { viewers: existing.participants.size });
      if (existing.size && !readOnly) socket.emit("resize", existing.size);
    }

    console.log(`Session registered: ${sessionId}${token ? " (key required)" : ""}${readOnly ? " (read-only)" : ""}`);
  });

  // Users use this to join an existing session
  on("join-session", (payload) => {
    const { sessionId, token } = readSessionPayload(payload);
    const identity = typeof payload === "object" && payload ? payload.identity : null;
    const session = activeSessions.get(sessionId);

    if (socket.role === "agent") return;

    if (!session) {
      socket.emit("session-joined", {
        status: "error",
        reason: "not_found",
        message: "Invalid or expired session code",
      });
      return;
    }

    if (!isAuthorized(session, token)) {
      socket.emit("session-joined", {
        status: "error",
        reason: "key_required",
        message: "This session needs the access key shown on the host's terminal",
      });
      return;
    }

    const clientId =
      typeof identity?.id === "string" && identity.id && identity.id.length <= MAX_TOKEN_LENGTH ? identity.id : null;
    const member = session.members.get(clientId);
    const host = Boolean(session.hostKey) && safeEqual(session.hostKey, payload.hostKey);

    if (!host && (member?.removed || (session.policy.locked && !member))) {
      socket.emit("session-joined", {
        status: "error",
        reason: member?.removed ? "removed" : "locked",
        message: member?.removed
          ? "The host removed you from this session"
          : "The host has locked this session, so nobody new can join",
      });
      return;
    }

    const visitor = { clientId, host, nickname: identity?.nickname, color: identity?.color };

    // The waiting room. Somebody let in before, or already here, does not wait again.
    if (!host && !member && !session.policy.open) {
      if (payload.knock !== true) {
        socket.emit("session-joined", {
          status: "error",
          reason: "approval_required",
          message: "The host lets people in to this session",
        });
        return;
      }

      leaveSession(socket);
      if (session.waiting.size >= MAX_WAITING) {
        socket.emit("session-joined", {
          status: "error",
          reason: "session_full",
          message: "Too many people are waiting to join. Try again in a few minutes",
        });
        return;
      }

      socket.waitingFor = sessionId;
      session.waiting.set(socket.id, {
        id: socket.id,
        nickname: cleanText(visitor.nickname, MAX_NICKNAME_LENGTH) || "guest",
        color: cleanColor(visitor.color),
        visitor,
      });
      socket.emit("session-joined", { status: "waiting" });
      announceWaiting(session);
      return;
    }

    enterSession(socket, sessionId, session, visitor);
  });

  // Live cursor positions, sent as fractions of the terminal box so they land in
  // the right place on viewports of different sizes. Volatile: a dropped cursor
  // frame is replaced by the next one a few milliseconds later, so none are queued.
  on("cursor", ({ sessionId, x, y, hidden }) => {
    if (socket.sessionId !== sessionId) return;

    const session = activeSessions.get(sessionId);
    if (!session || !session.participants.has(socket.id)) return;

    if (hidden === true) {
      socket.to(sessionId).emit("cursor-hide", { id: socket.id });
      return;
    }

    if (!session.policy.cursors) return;

    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return;

    socket.volatile.to(sessionId).emit("cursor-move", {
      id: socket.id,
      x: Math.min(1, Math.max(0, x)),
      y: Math.min(1, Math.max(0, y)),
    });
  });

  on("chat-message", ({ sessionId, text }) => {
    if (socket.sessionId !== sessionId) return;

    const session = activeSessions.get(sessionId);
    if (!session) return;

    const participant = session.participants.get(socket.id);
    if (!participant || (!session.policy.chat && !participant.host)) return;

    const body = cleanText(text, MAX_MESSAGE_LENGTH);
    if (!body) return;

    const message = {
      id: crypto.randomUUID(),
      from: participant.id,
      nickname: participant.nickname,
      color: participant.color,
      text: body,
      at: Date.now(),
    };

    session.chat.push(message);
    if (session.chat.length > MAX_CHAT_MESSAGES) session.chat.shift();

    // Echoed back to the sender too, so everyone renders the same server-stamped copy.
    io.to(sessionId).emit("chat-message", message);
  });

  on("nickname-change", ({ sessionId, nickname }) => {
    if (socket.sessionId !== sessionId) return;

    const session = activeSessions.get(sessionId);
    if (!session) return;

    const participant = session.participants.get(socket.id);
    if (!participant) return;

    const clean = cleanText(nickname, MAX_NICKNAME_LENGTH);
    if (!clean) return;

    participant.nickname = clean;
    io.to(sessionId).emit("presence-update", participant);
  });

  // A viewer asking the host to let them type, or taking the request back.
  on("request-write", ({ sessionId, asking }) => {
    if (socket.sessionId !== sessionId) return;

    const session = activeSessions.get(sessionId);
    const participant = session?.participants.get(socket.id);
    if (!participant || !session.hostKey || session.readOnly || canWrite(session, participant)) return;
    if (participant.asking === Boolean(asking)) return;

    participant.asking = Boolean(asking);
    io.to(sessionId).emit("presence-update", participant);
  });

  // Everything only the host may do. Checked here, not in the page: hiding the buttons
  // would still leave the events reachable from a console.
  on("host-action", ({ sessionId, action, id, name, value }) => {
    if (socket.sessionId !== sessionId) return;

    const session = activeSessions.get(sessionId);
    if (!session?.participants.get(socket.id)?.host) return;

    const setWrite = (participant, write) => {
      if (participant.host || (participant.write === write && !participant.asking)) return;
      participant.write = write;
      participant.asking = false;
      remember(session, io.sockets.sockets.get(participant.id)?.clientId, { write });
      io.to(sessionId).emit("presence-update", participant);
    };
    const target = typeof id === "string" ? session.participants.get(id) : null;

    if (action === "write" && target) {
      setWrite(target, value === true);
    } else if (action === "remove" && target && !target.host) {
      const clientId = io.sockets.sockets.get(target.id)?.clientId;
      remember(session, clientId, { write: false, removed: true });
      // Every tab that browser has open here, or removing one would achieve nothing.
      for (const participant of participantList(session)) {
        const viewer = io.sockets.sockets.get(participant.id);
        if (!viewer || participant.host) continue;
        if (participant !== target && (!clientId || viewer.clientId !== clientId)) continue;
        viewer.emit("removed");
        leaveSession(viewer);
      }
    } else if (action === "policy" && Object.hasOwn(session.policy, name) && typeof value === "boolean") {
      session.policy[name] = value;
      io.to(sessionId).emit("policy", session.policy);
      if (name === "open" && value) answerWaiting(sessionId, session, [...session.waiting.values()], true);
    } else if (action === "admit" && session.waiting.has(id)) {
      answerWaiting(sessionId, session, [session.waiting.get(id)], value === true);
    } else if (action === "admit-all") {
      answerWaiting(sessionId, session, [...session.waiting.values()], true);
    } else if (action === "stop-typing") {
      session.policy.write = false;
      for (const [clientId, member] of session.members) if (member.write) remember(session, clientId, { write: false });
      participantList(session).forEach((participant) => setWrite(participant, false));
      io.to(sessionId).emit("policy", session.policy);
    }

    announceController(sessionId, session);
  });

  // Relay terminal output from Agent -> Web
  on("terminal-data", ({ sessionId, data }) => {
    const session = activeSessions.get(sessionId);

    // Only the registered agent may write output into its own room.
    if (!session || session.agentSocketId !== socket.id || typeof data !== "string") return;

    appendHistory(session, data);
    socket.to(sessionId).emit("terminal-output", data);
  });

  // Relay keystrokes from Web -> Agent
  on("terminal-input", ({ sessionId, data }) => {
    // Membership is the authorization check: a socket that never passed
    // join-session cannot type into a session it only knows the code for.
    if (socket.sessionId !== sessionId) return;

    // Checked here as well as in the agent, because agents already installed write whatever
    // they receive straight to the PTY and crash on anything but a string.
    if (typeof data !== "string" || !data || data.length > MAX_INPUT_LENGTH) return;

    const session = activeSessions.get(sessionId);
    if (!session || !canWrite(session, session.participants.get(socket.id))) return;

    emitToAgent(session, "terminal-input", data);

    const now = Date.now();
    if (now - (socket.typedAt || 0) < TYPING_INTERVAL_MS || TERMINAL_REPORT.test(data)) return;
    socket.typedAt = now;
    socket.volatile.to(sessionId).emit("typing", { id: socket.id });
  });

  socket.on("disconnect", () => {
    console.log(`Disconnected: ${socket.id}`);

    // The agent dropped without saying goodbye, so hold its session open for a while.
    if (socket.role === "agent" && socket.sessionId) {
      const session = activeSessions.get(socket.sessionId);

      // A reconnecting agent may already have re-registered under a new socket.
      if (session && session.agentSocketId === socket.id) {
        session.agentSocketId = null;
        console.log(`Host connection lost, waiting for it: ${socket.sessionId}`);
        io.to(socket.sessionId).emit("host-status", { online: false });
        scheduleHostTimeout(socket.sessionId, session);
      }
    }

    leaveSession(socket);
  });

  on("resize", ({ sessionId, cols, rows }) => {
    if (socket.sessionId !== sessionId) return;

    const session = activeSessions.get(sessionId);
    if (!session || !isSize(cols, MAX_COLS) || !isSize(rows, MAX_ROWS)) return;

    if (socket.role === "agent") {
      // The size the shell started at. Once a viewer has chosen one theirs stands, as the
      // two messages can cross; in a read-only session the host's is the only one.
      if (session.agentSocketId !== socket.id || (session.size && !session.readOnly)) return;
    } else {
      // Resizing reshapes the host's own PTY, so it counts as a write. One shell has one
      // size: if every viewer could set it, a phone joining would shrink it for everybody.
      if (session.readOnly || socket.id !== controllerId(session)) return;
      emitToAgent(session, "resize", { cols, rows });
    }

    session.size = { cols, rows };
    socket.to(sessionId).emit("terminal-size", session.size);
  });

  on("agent-disconnected", (sessionId) => {
    if (socket.role !== "agent" || socket.sessionId !== sessionId) return;

    const session = activeSessions.get(sessionId);
    if (!session || session.agentSocketId !== socket.id) return;

    console.log(`Agent disconnected: ${sessionId}`);

    endSession(sessionId, session);
  });

  on("stop-session", (payload) => {
    const { sessionId } = readSessionPayload(payload);

    // Only someone who actually joined this session can stop it.
    if (socket.sessionId !== sessionId) return;

    const session = activeSessions.get(sessionId);
    if (!session) return;

    // Ending it for everyone is the host's call. A session from an older agent has no host
    // in the browser, so there it falls to whoever has watched longest, unless read-only.
    const allowed = session.hostKey
      ? session.participants.get(socket.id)?.host
      : !session.readOnly && socket.id === controllerId(session);
    if (!allowed) return;

    emitToAgent(session, "force-stop");

    // The host is away and cannot be told. Ending the session is all the relay can do.
    if (!session.agentSocketId) endSession(sessionId, session);
  });
});

const PORT = process.env.PORT || 3001;

if (!process.env.VERCEL) {
  server.listen(PORT, () => console.log(`Relay Server: http://localhost:${PORT}`));
}

module.exports = server;
