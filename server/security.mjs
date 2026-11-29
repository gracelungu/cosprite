// The server controls local AI agents and shells, so it must only answer the cosprite UI
// running on this machine. Three guards:
//  1. Host check: blocks DNS-rebinding (a hostile domain resolving to 127.0.0.1).
//  2. Origin check: blocks other websites from POSTing or opening WebSockets to us.
//  3. Served files get a sandbox CSP, so an agent-written .svg/.html can't run scripts as the app.

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

export function allowedHosts(host, port, extra = []) {
  const names = new Set([...LOOPBACK, host, ...extra].filter(Boolean));
  const out = new Set();
  for (const n of names) { out.add(`${n}:${port}`); }
  return out;
}

/** Hosts and origins the UI may use: the server itself, plus the Vite dev server in --dev. */
export function makeGuards({ host, port, dev = false, devPort = 5173 }) {
  const hosts = allowedHosts(host, port);
  if (dev) for (const h of allowedHosts(host, devPort)) hosts.add(h);
  const origins = new Set([...hosts].map((h) => `http://${h}`));
  const hostOk = (h) => !!h && hosts.has(String(h).toLowerCase());
  // A missing Origin means a same-origin GET, curl or the CLI: fine. A present one must be ours.
  const originOk = (o) => o == null || o === '' || origins.has(String(o).toLowerCase());
  return { hostOk, originOk, hosts, origins };
}

export function httpGuard({ hostOk, originOk }) {
  return (req, res, next) => {
    if (!hostOk(req.headers.host)) return res.status(403).type('text').send('Forbidden host');
    if (req.method !== 'GET' && req.method !== 'HEAD' && !originOk(req.headers.origin)) return res.status(403).json({ error: 'Forbidden origin' });
    next();
  };
}

export function upgradeAllowed({ hostOk, originOk }, req) {
  // Browsers always send Origin on WebSocket handshakes; require it to be ours.
  return hostOk(req.headers.host) && req.headers.origin != null && originOk(req.headers.origin);
}

/** Headers for raw workspace files: never let them execute as part of the app. */
export const FILE_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox",
  'X-Content-Type-Options': 'nosniff',
};
