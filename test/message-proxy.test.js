import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import axios from 'axios';

const root = mkdtempSync(path.join(os.tmpdir(), 'lark-message-proxy-'));
test.after(() => rmSync(root, { recursive: true, force: true }));
process.env.ZYLOS_DIR = root;
process.env.LARK_APP_ID = 'fixture-app';
process.env.LARK_APP_SECRET = 'fixture-secret';

const { CONFIG_PATH, loadConfig } = await import('../src/lib/config.js');
const { downloadFile, uploadImage } = await import('../src/lib/message.js');
mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
const attachment = path.join(root, 'attachment.png');
writeFileSync(attachment, 'fixture image');

const explicitProxy = { host: '127.0.0.1', port: 3128 };
for (const { name, proxy, expected } of [
  { name: 'missing component proxy', proxy: undefined, expected: undefined },
  { name: 'disabled component proxy', proxy: { enabled: false, ...explicitProxy }, expected: undefined },
  { name: 'incomplete component proxy', proxy: { enabled: true, host: explicitProxy.host }, expected: undefined },
  { name: 'enabled component proxy', proxy: { enabled: true, ...explicitProxy }, expected: explicitProxy },
]) {
  test(`token, image upload, and file download use the expected axios proxy with ${name}`, async (t) => {
    writeFileSync(CONFIG_PATH, JSON.stringify({ proxy }));
    loadConfig();

    const requests = [];
    const originalAdapter = axios.defaults.adapter;
    t.after(() => { axios.defaults.adapter = originalAdapter; });
    const responses = [
      { tenant_access_token: 'fixture-token' },
      { code: 0, data: { image_key: 'fixture-image' } },
      { tenant_access_token: 'fixture-token' },
      Buffer.from('fixture file'),
    ];
    axios.defaults.adapter = async (config) => {
      requests.push(config);
      return { data: responses[requests.length - 1] };
    };

    assert.equal((await uploadImage(attachment)).success, true);
    assert.equal((await downloadFile('message-id', 'file-key', path.join(root, 'download'))).success, true);
    assert.deepEqual(requests.map(({ method, url }) => [method, new URL(url).pathname]), [
      ['post', '/open-apis/auth/v3/tenant_access_token/internal'],
      ['post', '/open-apis/im/v1/images'],
      ['post', '/open-apis/auth/v3/tenant_access_token/internal'],
      ['get', '/open-apis/im/v1/messages/message-id/resources/file-key'],
    ]);
    for (const request of requests) {
      assert.deepEqual(request.proxy, expected, request.url);
    }
  });
}
