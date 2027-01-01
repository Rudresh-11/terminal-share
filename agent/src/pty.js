const pty = require("node-pty");
const os = require("os");
const state = require("./state");
const config = require("./config");
const terminal = require("./terminal");

// Output produced while the relay is unreachable, kept to the relay's own scrollback size.
const MAX_PENDING_OUTPUT = 64 * 1024;

// Undoes what a full-screen program may have left switched on when its shell died:
// the alternate screen, mouse reporting, bracketed paste, a hidden cursor and colours.
const RESET_MODES = "\x1b[?1049l\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?2004l\x1b[?25h\x1b[0m";

function sendOutput(data) {
  if (state.registered) {
    state.socket.emit("terminal-data", { sessionId: config.sessionId, data });
  } else {
    state.pendingOutput = (state.pendingOutput + data).slice(-MAX_PENDING_OUTPUT);
  }
}

function flushOutput() {
  const data = state.pendingOutput;
  state.pendingOutput = "";
  if (data) sendOutput(data);
}

// Viewers draw the same grid as the shell, so they need to know its size.
function reportSize() {
  if (!state.registered || !state.ptyProcess) return;
  const { cols, rows } = state.ptyProcess;
  state.socket.emit("resize", { sessionId: config.sessionId, cols, rows });
}

function spawnShell(options) {
  if (state.ptyProcess) return;

  state.shellExited = false;

  state.startTime = Date.now();

  const { cols, rows } = terminal.termSize();

  state.ptyProcess = pty.spawn(config.shell, [], {
    name: "xterm-256color",
    cols: state.size ? state.size.cols : Math.max(cols, 80),
    rows: state.size ? state.size.rows : Math.max(rows - terminal.HEADER_LINES - 2, 10),
    cwd: os.homedir(),
    env: {
      ...process.env,
      TERM: "xterm-256color",
    },
  });

  terminal.log("ok", `spawned ${config.shell} (${state.ptyProcess.cols}x${state.ptyProcess.rows})`, options);
  reportSize();

  state.ptyProcess.onData((data) => {
    terminal.log("debug", `pty → socket: ${data.length} bytes`, options);

    sendOutput(data);

    if (options && options.tail) {
      const c = terminal.c
      process.stdout.write(`${c.gray}${data}${c.reset}`);
    }
  });

  state.ptyProcess.onExit(({ exitCode }) => {
    terminal.log("warn", `shell exited (code ${exitCode})`, options);
    state.ptyProcess = null;
    if (state.shuttingDown) return;

    // Not restarted automatically: a shell that dies on startup would loop forever.
    state.shellExited = true;
    const next = options && options.readOnly ? "It restarts when the next viewer joins." : "Press Enter to start a new one.";
    sendOutput(`${RESET_MODES}\r\n\r\n[Shell exited with code ${exitCode}. ${next}]\r\n`);
  });
}

// Both take values that came from a viewer. node-pty throws on a bad size or a non-string,
// and can throw when the shell has just exited; either would end the host's session.
function write(data, options) {
  if (typeof data !== "string") return;

  if (!state.ptyProcess) {
    if (state.shellExited && /[\r\n]/.test(data)) spawnShell(options);
    return;
  }

  try {
    state.ptyProcess.write(data);
  } catch (err) {
    terminal.log("debug", `input dropped: ${err.message}`, options);
  }
}

function resize(cols, rows, options) {
  const valid = (value, max) => Number.isInteger(value) && value > 0 && value <= max;
  if (!valid(cols, 1000) || !valid(rows, 500)) return;

  // Remembered even without a shell, so the next one starts at the right size.
  state.size = { cols, rows };
  if (!state.ptyProcess) return;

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
  reportSize,
  flushOutput,
};
