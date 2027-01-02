const io = require("socket.io-client");
const state = require("./state");
const config = require("./config");
const terminal = require("./terminal");
const pty = require("./pty");

function connect(options) {
  state.socket = io(config.RELAY_URL, {
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
  });

  terminal.log("info", `connecting → ${config.RELAY_URL}`, options);

  state.socket.on("connect", () => {
    state.connected = true;
    state.reconnectAttempts = 0;
    terminal.renderHeader(options);

    state.socket.emit("register-session", {
      sessionId: config.sessionId,
      token: config.sessionKey,
      hostSecret: config.hostSecret,
      hostKey: config.hostKey,
      allowTyping: Boolean(options && options.allowTyping),
      // Lets the assistant write commands for this shell rather than guess at one.
      system: { os: config.osName, shell: config.shellName },
      readOnly: Boolean(options && options.readOnly),
    });

    terminal.log("ok", `relay connected (id: ${state.socket.id})`, options);
    terminal.log("debug", `socket transport: ${state.socket.io.engine.transport.name}`, options);
  });

  // Output and size are only accepted from a registered agent, so they wait for this.
  state.socket.on("session-registered", () => {
    state.registered = true;
    pty.reportSize();
    pty.flushOutput();
  });

  state.socket.on("disconnect", (reason) => {
    state.connected = false;
    state.registered = false;
    terminal.renderHeader(options);
    terminal.log("warn", `relay disconnected — ${reason}`, options);
  });

  state.socket.io.on("reconnect_attempt", (n) => {
    state.reconnectAttempts = n;
    terminal.renderHeader(options);
    terminal.log("warn", `reconnect attempt #${n}`, options);
  });

  state.socket.io.on("reconnect", (n) => {
    terminal.log("ok", `reconnected after ${n} attempt(s)`, options);
  });

  state.socket.on("connect_error", (err) => {
    terminal.renderHeader(options);
    terminal.log("err", err.message, options);
    terminal.log("debug", err.stack?.split("\n")[1]?.trim() ?? "", options);
  });

  state.socket.on("register-rejected", ({ reason }) => {
    const hint = reason === "relay_full" ? "try again in a few minutes" : "restart to get a new one";
    terminal.log("err", `relay refused this session (${reason}) — ${hint}`, options);
  });

  state.socket.on("user-connected", ({ viewers: count }) => {
    state.viewers = count;
    terminal.renderHeader(options);
    terminal.log("ok", `viewer connected (total: ${state.viewers})`, options);
    pty.spawnShell(options);
  });

  state.socket.on("viewer-disconnected", ({ viewers: count }) => {
    state.viewers = count;
    terminal.renderHeader(options);
    terminal.log("warn", `viewer disconnected (remaining: ${state.viewers})`, options);
  });

  state.socket.on("terminal-input", (data) => {
    terminal.log("debug", `input ← socket: ${String(JSON.stringify(data)).slice(0, 40)}`, options);
    pty.write(data, options);
  });

  state.socket.on("resize", (size) => {
    pty.resize(size?.cols, size?.rows, options);
  });

  state.socket.on("force-stop", () => {
    terminal.log("warn", "remote stop requested", options);
    // Need a way to call shutdown. I'll emit an event or just import index if I'm careful.
    // Better to use a callback or a state flag.
    state.remoteStopRequested = true;
  });

  if (options && options.debug) {
    state.socket.onAny((event, ...args) => {
      terminal.log("debug", `socket event ← "${event}" ${JSON.stringify(args).slice(0, 60)}`, options);
    });
  }
}

module.exports = {
  connect,
};
