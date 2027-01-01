const pty = require("node-pty");
const os = require("os");
const state = require("./state");
const config = require("./config");
const terminal = require("./terminal");

function spawnShell(options) {
  if (state.ptyProcess) return;

  state.startTime = Date.now();

  const { cols, rows } = terminal.termSize();

  state.ptyProcess = pty.spawn(config.shell, [], {
    name: "xterm-256color",
    cols: Math.max(cols - 0, 80),
    rows: Math.max(rows - terminal.HEADER_LINES - 2, 10),
    cwd: os.homedir(),
    env: {
      ...process.env,
      TERM: "xterm-256color",
    },
  });

  terminal.log("ok", `spawned ${config.shell} (${state.ptyProcess.cols}x${state.ptyProcess.rows})`, options);

  state.ptyProcess.onData((data) => {
    terminal.log("debug", `pty → socket: ${data.length} bytes`, options);

    if (state.socket) {
      state.socket.emit("terminal-data", { sessionId: config.sessionId, data });
    }

    if (options && options.tail) {
      const c = terminal.c
      process.stdout.write(`${c.gray}${data}${c.reset}`);
    }
  });

  state.ptyProcess.onExit(({ exitCode }) => {
    terminal.log("warn", `shell exited (code ${exitCode})`, options);
    state.ptyProcess = null;
  });
}

// Both take values that came from a viewer. node-pty throws on a bad size or a non-string,
// and can throw when the shell has just exited; either would end the host's session.
function write(data, options) {
  if (!state.ptyProcess || typeof data !== "string") return;

  try {
    state.ptyProcess.write(data);
  } catch (err) {
    terminal.log("debug", `input dropped: ${err.message}`, options);
  }
}

function resize(cols, rows, options) {
  const valid = (value, max) => Number.isInteger(value) && value > 0 && value <= max;
  if (!state.ptyProcess || !valid(cols, 1000) || !valid(rows, 500)) return;

  try {
    state.ptyProcess.resize(cols, rows);
    terminal.log("info", `resize → ${cols}×${rows}`, options);
  } catch (err) {
    terminal.log("debug", `resize dropped: ${err.message}`, options);
  }
}

module.exports = {
  spawnShell,
  write,
  resize,
};
