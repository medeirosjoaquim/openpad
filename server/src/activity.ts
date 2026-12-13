/**
 * Tracks when OpenPad was last really used, so a deployment that sleeps between interviews (deploy/gcp)
 * can power the machine off when nobody needs it. Only things a person does count: signed-in staff
 * requests, candidate-link requests, edits and cursor moves, and code runs. Health checks, static
 * files, the login page and WebSocket keep-alive pings don't.
 */
let lastActivity = Date.now();
let runs = 0;
let connections: () => number = () => 0;

export const activity = {
  touch() {
    lastActivity = Date.now();
  },
  runStarted() {
    runs++;
    lastActivity = Date.now();
  },
  runFinished() {
    runs = Math.max(0, runs - 1);
    lastActivity = Date.now();
  },
  /** The realtime hub reports its open connections through this. */
  countConnections(fn: () => number) {
    connections = fn;
  },
  snapshot(now = Date.now()) {
    return { idleSeconds: runs > 0 ? 0 : Math.floor((now - lastActivity) / 1000), connections: connections(), runs };
  },
};
