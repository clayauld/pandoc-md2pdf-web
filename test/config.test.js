const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');

const {
  DEFAULT_HISTORY_TTL_MS,
  parseTtl,
  parseTrustProxy,
} = require('../server/config');

const serverNodeModules = path.join(__dirname, '..', 'server', 'node_modules');
const express = require(path.join(serverNodeModules, 'express'));
const rateLimit = require(path.join(serverNodeModules, 'express-rate-limit'));

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
const MONTH_MS = 30 * DAY_MS;

function captureConsole(methodName) {
  const original = console[methodName];
  const calls = [];
  console[methodName] = (...args) => {
    calls.push(args);
  };
  return {
    calls,
    restore() {
      console[methodName] = original;
    },
  };
}

function startApp(trustProxySetting) {
  const app = express();
  app.set('trust proxy', trustProxySetting);

  const limiter = rateLimit({
    windowMs: 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
  });

  app.get('/ping', limiter, (req, res) => {
    res.json({ ip: req.ip });
  });

  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
    server.on('error', reject);
  });
}

function httpGet(port, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/ping',
        method: 'GET',
        headers: {
          Connection: 'close',
          ...headers,
        },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          resolve({ status: res.statusCode, body: JSON.parse(body) });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

function closeServer(server) {
  return new Promise((resolve) => {
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
    server.close(() => resolve());
  });
}

test('parseTtl parses months ("M") distinctly from minutes ("m")', () => {
  assert.equal(parseTtl('3M'), 3 * MONTH_MS);
  assert.equal(parseTtl('3M'), 7776000000);
  assert.equal(parseTtl('"3M"'), 7776000000);
  assert.equal(parseTtl("'3M'"), 7776000000);
  assert.equal(parseTtl(' 3M '), 7776000000);

  assert.equal(parseTtl('3m'), 3 * MINUTE_MS);
  assert.equal(parseTtl('3m'), 180000);
});

test('parseTtl parses all supported duration units and zero', () => {
  assert.equal(parseTtl('1M'), MONTH_MS);
  assert.equal(parseTtl('30m'), 30 * MINUTE_MS);
  assert.equal(parseTtl('24h'), 24 * HOUR_MS);
  assert.equal(parseTtl('24H'), 24 * HOUR_MS);
  assert.equal(parseTtl('7d'), 7 * DAY_MS);
  assert.equal(parseTtl('7D'), 7 * DAY_MS);
  assert.equal(parseTtl('4w'), 4 * WEEK_MS);
  assert.equal(parseTtl('4W'), 4 * WEEK_MS);
  assert.equal(parseTtl('0'), 0);
  assert.equal(parseTtl('0d'), 0);
});

test('parseTtl falls back to 1 hour default for missing or invalid values', () => {
  assert.equal(DEFAULT_HISTORY_TTL_MS, HOUR_MS);
  assert.equal(parseTtl(undefined), DEFAULT_HISTORY_TTL_MS);
  assert.equal(parseTtl(null), DEFAULT_HISTORY_TTL_MS);
  assert.equal(parseTtl(''), DEFAULT_HISTORY_TTL_MS);
  assert.equal(parseTtl('""'), DEFAULT_HISTORY_TTL_MS);

  const captured = captureConsole('warn');
  try {
    for (const invalid of ['abc', '-5d', '3x', '3.5h']) {
      assert.equal(parseTtl(invalid), DEFAULT_HISTORY_TTL_MS);
    }
    assert.equal(captured.calls.length, 4);
  } finally {
    captured.restore();
  }
});

test('parseTrustProxy handles booleans, numeric hop counts, and CIDR/keywords', () => {
  assert.equal(parseTrustProxy(undefined), false);
  assert.equal(parseTrustProxy(null), false);
  assert.equal(parseTrustProxy(''), false);
  assert.equal(parseTrustProxy('false'), false);
  assert.equal(parseTrustProxy('FALSE'), false);
  assert.equal(parseTrustProxy('0'), false);

  const hop1 = parseTrustProxy('1');
  assert.strictEqual(typeof hop1, 'number');
  assert.strictEqual(hop1, 1);

  const quotedHop1 = parseTrustProxy('"1"');
  assert.strictEqual(typeof quotedHop1, 'number');
  assert.strictEqual(quotedHop1, 1);

  const hop2 = parseTrustProxy(' 2 ');
  assert.strictEqual(typeof hop2, 'number');
  assert.strictEqual(hop2, 2);

  assert.equal(parseTrustProxy('loopback'), 'loopback');
  assert.equal(parseTrustProxy('172.16.0.0/12'), '172.16.0.0/12');
  assert.equal(parseTrustProxy('loopback, uniquelocal'), 'loopback, uniquelocal');

  const captured = captureConsole('warn');
  try {
    assert.equal(parseTrustProxy('true'), true);
    assert.equal(captured.calls.length, 1);
  } finally {
    captured.restore();
  }
});

test('express-rate-limit accepts X-Forwarded-For without ValidationError when trust proxy is 1', async () => {
  const server = await startApp(parseTrustProxy('1'));
  const { port } = server.address();
  const captured = captureConsole('error');

  try {
    const proxied = await httpGet(port, { 'X-Forwarded-For': '203.0.113.42' });
    assert.equal(proxied.status, 200);
    assert.equal(proxied.body.ip, '203.0.113.42');

    const direct = await httpGet(port);
    assert.equal(direct.status, 200);

    const errorText = captured.calls.flat().map(String).join('\n');
    assert.equal(errorText.includes('ERR_ERL_UNEXPECTED_X_FORWARDED_FOR'), false);
    assert.equal(errorText.includes('ERR_ERL_PERMISSIVE_TRUST_PROXY'), false);
  } finally {
    captured.restore();
    await closeServer(server);
  }
});

test('express-rate-limit emits ERR_ERL_UNEXPECTED_X_FORWARDED_FOR when trust proxy is false', async () => {
  const server = await startApp(parseTrustProxy(undefined));
  const { port } = server.address();
  const captured = captureConsole('error');

  try {
    const res = await httpGet(port, { 'X-Forwarded-For': '203.0.113.42' });
    assert.equal(res.status, 200);

    const errorText = captured.calls.flat().map(String).join('\n');
    assert.equal(errorText.includes('ERR_ERL_UNEXPECTED_X_FORWARDED_FOR'), true);
  } finally {
    captured.restore();
    await closeServer(server);
  }
});
