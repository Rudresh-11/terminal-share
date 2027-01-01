module.exports = {
  socket: null,
  ptyProcess: null,
  viewers: 0,
  connected: false,
  registered: false,
  pendingOutput: "",
  size: null,
  shellExited: false,
  startTime: null,
  reconnectAttempts: 0,
  shuttingDown: false,
  logBuffer: [],
};
