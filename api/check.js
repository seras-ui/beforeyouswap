// BeforeYouSwap — Vercel serverless function: GET /api/check?address=<mint>
// Check logic lives in lib/check.js (shared with the standalone server.js).
'use strict';

const { runCheck } = require('../lib/check');

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

module.exports = async (req, res) => {
  const q = (req.query && req.query.address) || '';
  const address = (Array.isArray(q) ? q[0] : String(q)).trim();

  if (!BASE58_RE.test(address)) {
    res.status(400).json({
      error:
        'That does not look like a Solana token address. It should be 32–44 letters and numbers, with no spaces.',
    });
    return;
  }

  try {
    const payload = await runCheck(address);
    res.status(200).json(payload);
  } catch (err) {
    res.status(500).json({ error: 'check failed' });
  }
};
