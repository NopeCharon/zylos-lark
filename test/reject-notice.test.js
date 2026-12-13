import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseRejectTarget, deliverRejectNotice } from '../src/lib/reject-notice.js';

function deps({ replyOk = true, replyThrows = false } = {}) {
  const calls = [];
  return {
    calls,
    replyToMessage: async (target, text, msgType, opts) => {
      calls.push(['reply', target, text, msgType, opts]);
      if (replyThrows) throw new Error('boom');
      return { success: replyOk };
    },
    sendMessage: async (chatId, text) => {
      calls.push(['send', chatId, text]);
      return { success: true };
    },
  };
}

test('DM quote-reply (parent, no thread) replies to the quoted message, not in-thread', async () => {
  const d = deps();
  const ok = await deliverRejectNotice({ chatId: 'oc_dm', text: 'later', parentId: 'om_p', rootId: 'om_r', messageId: 'om_m' }, d);
  assert.equal(ok, true);
  assert.deepEqual(d.calls, [['reply', 'om_p', 'later', 'text', { replyInThread: false }]]);
});

test('topic thread replies in-thread to parent||root', async () => {
  const d = deps();
  await deliverRejectNotice({ chatId: 'oc_dm', text: 'later', parentId: 'om_p', rootId: 'om_r', threadId: 'omt_1', messageId: 'om_m' }, d);
  assert.deepEqual(d.calls, [['reply', 'om_p', 'later', 'text', { replyInThread: true }]]);
});

test('plain message (no parent/root/thread) base-sends', async () => {
  const d = deps();
  await deliverRejectNotice({ chatId: 'oc_dm', text: 'later', messageId: 'om_m' }, d);
  assert.deepEqual(d.calls, [['send', 'oc_dm', 'later']]);
});

test('failed or throwing reply falls back to base send', async () => {
  for (const opt of [{ replyOk: false }, { replyThrows: true }]) {
    const d = deps(opt);
    const ok = await deliverRejectNotice({ chatId: 'oc_dm', text: 'x', rootId: 'om_r', threadId: 'omt_1' }, d);
    assert.equal(ok, true);
    assert.deepEqual(d.calls.map(c => c[0]), ['reply', 'send']);
  }
});

test('reply targets match the pre-#119 rule', () => {
  assert.equal(chooseRejectTarget({ parentId: 'om_p', rootId: 'om_r' }), 'om_p');
  assert.equal(chooseRejectTarget({ rootId: 'om_r' }), 'om_r');
  assert.equal(chooseRejectTarget({ threadId: 'omt_1', messageId: 'om_m' }), 'om_m');
  assert.equal(chooseRejectTarget({ messageId: 'om_m' }), null);
});

test('index.js wires both reject paths through sendRejectNotice -> deliverRejectNotice', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.equal((src.match(/deliver: \(errMsg\) => sendRejectNotice\(/g) || []).length, 2);
  assert.match(src, /import \{ deliverRejectNotice \} from '\.\/lib\/reject-notice\.js';/);
  assert.match(src, /deliverRejectNotice\(\s*\{ chatId, text: errMsg, rootId, parentId, threadId, messageId \}/);
});
