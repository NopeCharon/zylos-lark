import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { createWebSocketTransport } from '../src/lib/transport/websocket.js';

const require = createRequire(import.meta.url);
const WebSocket = createRequire(require.resolve('@larksuiteoapi/node-sdk'))('ws');
const supportsProxy = process.allowedNodeEnvironmentFlags.has('--use-env-proxy');

function setEnv(t, name, value) {
  const previous = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  t.after(() => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  });
}

async function startTransport(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'lark-ws-proxy-'));
  const warnings = [];
  class FakeWSClient {
    constructor(options) {
      this.options = options;
    }
    async start() {}
    handleControlData() {}
    close() {}
  }
  const transport = createWebSocketTransport({
    WSClient: FakeWSClient,
    stateFile: path.join(dir, 'state.json'),
    log: { log() {}, error() {}, warn: (message) => warnings.push(message) },
  });
  t.after(async () => {
    transport.stop();
    await rm(dir, { recursive: true });
  });
  await transport.start({}, { app_id: 'fixture-app', app_secret: 'fixture-only' }, () => {}, () => false);
  const { options } = transport._getClient();
  t.after(() => options.agent?.destroy());
  return { options, warnings };
}

async function listen(t, server) {
  const sockets = new Set();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

test('WSClient receives an agent that tunnels the WSS connection through CONNECT', {
  skip: !supportsProxy,
  timeout: 5000,
}, async (t) => {
  let tlsRecordType;
  const target = net.createServer((socket) => {
    // Observe the TLS handshake at the far end of the tunnel, then close it.
    socket.once('data', (data) => {
      tlsRecordType = data[0];
      socket.end();
    });
  });
  const targetPort = await listen(t, target);
  const authority = `127.0.0.1:${targetPort}`;
  const connectRequests = [];
  const proxy = http.createServer((_req, res) => res.writeHead(405).end());
  proxy.on('connect', (req, socket, head) => {
    connectRequests.push(req.url);
    if (req.url !== authority) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const upstream = net.connect(targetPort, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    upstream.on('error', () => socket.destroy());
    socket.once('close', () => upstream.destroy());
  });
  const proxyPort = await listen(t, proxy);
  const proxyUrl = `http://127.0.0.1:${proxyPort}`;
  setEnv(t, 'NODE_USE_ENV_PROXY', '1');
  setEnv(t, 'HTTPS_PROXY', proxyUrl);
  setEnv(t, 'https_proxy', proxyUrl);
  setEnv(t, 'NO_PROXY', '');
  setEnv(t, 'no_proxy', '');

  const { options } = await startTransport(t);
  const ws = new WebSocket(`wss://${authority}/ws`, {
    agent: options.agent,
    handshakeTimeout: 2000,
  });
  // The fixture ends the connection after observing TLS ClientHello.
  await once(ws, 'error');
  assert.deepEqual(connectRequests, [authority]);
  assert.equal(tlsRecordType, 0x16);
});

test('Host mode leaves the WSClient agent unset even with a proxy configured', async (t) => {
  setEnv(t, 'HTTPS_PROXY', 'http://127.0.0.1:1');
  for (const flag of [undefined, '0']) {
    await t.test(flag === undefined ? 'flag unset' : 'flag is 0', async (subtest) => {
      setEnv(subtest, 'NODE_USE_ENV_PROXY', flag);
      const { options, warnings } = await startTransport(subtest);
      assert.equal(Object.hasOwn(options, 'agent'), false);
      assert.deepEqual(warnings, []);
    });
  }
});

test('older Node warns and preserves the default WSClient path when proxying is requested', {
  skip: supportsProxy,
}, async (t) => {
  setEnv(t, 'NODE_USE_ENV_PROXY', '1');
  const { options, warnings } = await startTransport(t);
  assert.equal(Object.hasOwn(options, 'agent'), false);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /proxyEnv.*22\.21\.0.*24\.5\.0/);
});
