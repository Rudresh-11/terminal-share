const os = require("os");
const ansiEscapes = require("ansi-escapes");
const { version } = require("../package.json");
const state = require("./state");
const config = require("./config");

const c = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  cyan: "\x1b[36m",
  gray: "\x1b[90m",
  white: "\x1b[97m",
};

const HEADER_LINES = 9;
const MAX_LOG = 200;

const levelColor = {
  info:  `${c.cyan}info${c.reset} `,
  ok:    `${c.green}ok  ${c.reset} `,
  warn:  `${c.yellow}warn${c.reset} `,
  err:   `${c.red}err ${c.reset} `,
  debug: `${c.blue}dbg ${c.reset} `,
};

function uptime() {
  if (!state.startTime) return "00:00";
  const sec = Math.floor((Date.now() - state.startTime) / 1000);
  const m = Math.floor(sec / 60).toString().padStart(2, "0");
  const s = (sec % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}

function termSize() {
  return {
    cols: process.stdout.columns || 80,
    rows: process.stdout.rows || 24,
  };
}

function moveTo(row, col = 0) {
  process.stdout.write(`\x1b[${row};${col + 1}H`);
}

function saveCursor() {
  process.stdout.write("\x1b7");
}

function restoreCursor() {
  process.stdout.write("\x1b8");
}

function clearLine() {
  process.stdout.write("\x1b[2K");
}

function write(text) {
  process.stdout.write(text);
}

function hr() {
  const { cols } = termSize();
  return `${c.gray}${"─".repeat(Math.min(cols - 1, 60))}${c.reset}`;
}

function log(type, msg, options) {
  if (type === "debug" && (!options || !options.debug)) return;

  const ts = new Date().toTimeString().slice(0, 8);
  state.logBuffer.push({ ts, type, msg });

  if (state.logBuffer.length > MAX_LOG) state.logBuffer.shift();

  appendLogLine(state.logBuffer[state.logBuffer.length - 1]);
}

function appendLogLine({ ts, type, msg }) {
  write("\n");
  clearLine();
  write(`${c.gray}[${ts}]${c.reset} ${levelColor[type] || ""}${msg}`);
}

function renderHeader(options) {
  const status = state.connected
    ? `${c.green}● LIVE${c.reset}  `
    : `${c.red}● OFFLINE${c.reset}`;

  saveCursor();

  const invite = `${config.frontendUrl}/session/${config.sessionId}#${config.sessionKey}`;
  const headerLines = [
    `${c.bold}${c.white}termirror${c.reset} ${c.gray}v${version}${c.reset}${(options && options.readOnly) ? `  ${c.yellow}[read-only]${c.reset}` : `  ${c.gray}${options && options.allowTyping ? "[everyone can type]" : "[you choose who types]"}${c.reset}`}${(options && options.debug) ? `  ${c.blue}[debug]${c.reset}` : ""}`,
    `${status}  ${c.cyan}${config.sessionId}${c.reset}  ${c.gray}${state.viewers} viewer(s)${c.reset}  ${c.gray}${uptime()}${c.reset}`,
    `${c.gray}${config.shell}${c.reset}  ${c.gray}${os.hostname()}${c.reset}`,
    hr(),
    `${c.yellow}Your host link${c.reset}  ${c.gray}open it yourself and don't share it${c.reset}`,
    `${invite}.${config.hostKey}`,
    `${c.green}Invite link${c.reset}  ${c.gray}send this one to other people${c.reset}`,
    invite,
    hr(),
  ];

  // A link wider than the window wraps, and must not have the next line drawn over it.
  const { cols } = termSize();
  let row = 1;
  for (const line of headerLines) {
    const width = line.replace(/\x1b\[\d+m/g, "").length;
    for (let extra = Math.ceil(width / cols) || 1; extra > 0; extra--) {
      moveTo(row + extra - 1, 0);
      clearLine();
    }
    write(line);
    row += Math.ceil(width / cols) || 1;
  }

  restoreCursor();
  return row;
}

function initialRender(options) {
  write(ansiEscapes.clearScreen);
  // Options are passed through so the very first frame does not label a read-only
  // session "[interactive]" for the second before the next render corrects it.
  const nextRow = renderHeader(options || {});

  moveTo(nextRow, 0);
}

module.exports = {
  c,
  log,
  renderHeader,
  initialRender,
  termSize,
  HEADER_LINES,
};
