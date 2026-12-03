// BeforeYouSwap — Netlify Function wrapper around lib/check.js.
// Netlify serves this at /.netlify/functions/check; netlify.toml rewrites
// /api/check to it so the frontend path stays the same as the Node server.
'use strict';

const { runCheck } = require('../../lib/check');

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

exports.handler = async (event) => {
  const address = ((event.queryStringParameters || {}).address || '').trim();

  if (!BASE58_RE.test(address)) {
    return {
      statusCode: 400,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        error:
          'That does not look like a Solana token address. It should be 32–44 letters and numbers, with no spaces.',
      }),
    };
  }

  try {
    const payload = await runCheck(address);
    return {
      statusCode: 200,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ error: 'check failed' }),
    };
  }
};
