// BeforeYouSwap — pre-swap safety check for Solana tokens.
// Zero dependencies: Node built-in http + fetch only. Run: node server.js
// Check logic lives in lib/check.js (shared with the Vercel function in api/check.js).
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const { runCheck } = require('./lib/check');

const PORT = process.env.PORT || 8791;
const CG_KEY = process.env.COINGECKO_API_KEY || '';
const PUBLIC_DIR = path.join(__dirname, 'public');

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function isValidAddress(addr) {
  return typeof addr === 'string' && BASE58_RE.test(addr);
}

// --- HTTP server ---
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === '/api/check') {
    const address = (url.searchParams.get('address') || '').trim();
    if (!isValidAddress(address)) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          error:
            'That does not look like a Solana token address. It should be 32–44 letters and numbers, with no spaces.',
        })
      );
      return;
    }

    try {
      const payload = await runCheck(address);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    } catch (err) {
      const status = err.httpStatus || 502;
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: err.message || 'Something went wrong while checking this token.' }));
    }
    return;
  }

  // Static files: try public/ first, then the project root (flat layout)
  const rel = url.pathname === '/' ? '/index.html' : url.pathname;
  const candidates = [
    path.normalize(path.join(PUBLIC_DIR, rel)),
    path.normalize(path.join(__dirname, rel)),
  ];
  const safe = candidates.filter(
    (p) => p.startsWith(PUBLIC_DIR) || p.startsWith(__dirname + path.sep)
  );
  if (!safe.length) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  const tryRead = (i) => {
    if (i >= safe.length) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Not found');
      return;
    }
    fs.readFile(safe[i], (err, data) => {
      if (err) return tryRead(i + 1);
      res.writeHead(200, { 'content-type': MIME[path.extname(safe[i])] || 'application/octet-stream' });
      res.end(data);
    });
  };
  tryRead(0);
});

server.listen(PORT, () => {
  console.log(`BeforeYouSwap running at http://localhost:${PORT} (mode: ${CG_KEY ? 'full' : 'basic, no CoinGecko key'})`);
});
