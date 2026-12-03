'use strict';

const input = document.getElementById('address');
const checkBtn = document.getElementById('checkBtn');
const errorEl = document.getElementById('error');
const loadingEl = document.getElementById('loading');
const resultEl = document.getElementById('result');

function fmtUsd(n) {
  if (n == null) return 'unknown';
  if (n >= 1) return '$' + n.toLocaleString('en-US', { maximumFractionDigits: 4 });
  return '$' + n.toPrecision(3);
}

async function runCheck(address) {
  errorEl.hidden = true;
  resultEl.hidden = true;
  loadingEl.hidden = false;
  checkBtn.disabled = true;
  try {
    const res = await fetch('/api/check?address=' + encodeURIComponent(address));
    const data = await res.json();
    if (!res.ok) {
      errorEl.textContent = data.error || 'Something went wrong. Please try again.';
      errorEl.hidden = false;
      return;
    }
    render(data);
  } catch (e) {
    errorEl.textContent = 'Could not reach the checker. Check your connection and try again.';
    errorEl.hidden = false;
  } finally {
    loadingEl.hidden = true;
    checkBtn.disabled = false;
  }
}

function render(data) {
  const banner = document.getElementById('verdictBanner');
  banner.className = 'verdict ' + (data.score >= 75 ? 'good' : data.score >= 45 ? 'mid' : 'bad');
  document.getElementById('verdictTitle').textContent = data.verdict;
  document.getElementById('scoreNum').textContent = data.score;

  const name = data.token.name || 'Unknown token';
  const symbol = data.token.symbol ? ' (' + data.token.symbol + ')' : '';
  document.getElementById('tokenLine').textContent = name + symbol;

  const priceEl = document.getElementById('priceLine');
  if (data.price && data.price.usd != null) {
    let txt = 'Price now: ' + fmtUsd(data.price.usd);
    if (data.price.change24h != null) {
      const c = data.price.change24h;
      txt += ' · ' + (c >= 0 ? 'up ' : 'down ') + Math.abs(c).toFixed(1) + '% in the last 24 hours';
    }
    priceEl.textContent = txt;
  } else {
    priceEl.textContent = 'No price found — this token may not be traded anywhere yet.';
  }

  const checksEl = document.getElementById('checks');
  checksEl.innerHTML = '';
  const icons = { ok: '✅', warn: '⚠️', bad: '🛑', unknown: '❔' };
  for (const c of data.checks) {
    const card = document.createElement('div');
    card.className = 'card ' + c.status;
    const h = document.createElement('div');
    h.className = 'card-title';
    h.textContent = (icons[c.status] || '') + ' ' + c.title;
    const p = document.createElement('p');
    p.textContent = c.detail;
    card.appendChild(h);
    card.appendChild(p);
    checksEl.appendChild(card);
  }

  const notesEl = document.getElementById('notes');
  const notes = (data.notes || []).slice();
  if (data.mode === 'basic') {
    notes.push('Basic mode: some checks need a CoinGecko API key and are marked as unknown.');
  }
  notesEl.textContent = notes.join(' ');

  resultEl.hidden = false;
  resultEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

checkBtn.addEventListener('click', () => {
  const addr = input.value.trim();
  if (addr) runCheck(addr);
});
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') checkBtn.click();
});
document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    input.value = chip.dataset.address;
    runCheck(chip.dataset.address);
  });
});
