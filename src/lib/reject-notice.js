/**
 * Choose the message a C4 rejection notice (TRY_LATER / MAYBE_LOST) replies to.
 *
 * Same for p2p and group: reply to parent||root, or to the triggering message
 * when it is in a topic thread; otherwise null (base send to the chat).
 * A reply-to in a p2p DM quote-reply is shown in the main DM view with its quote
 * (live-checked on Lark 2026-12-13), so the notice stays a reply there too.
 *
 * @param {object} msg
 * @param {string} [msg.rootId]
 * @param {string} [msg.parentId]
 * @param {string} [msg.threadId]
 * @param {string} [msg.messageId]
 * @returns {string|null}
 */
export function chooseRejectTarget({ rootId, parentId, threadId, messageId } = {}) {
  return parentId || rootId || (threadId ? messageId : null);
}

/**
 * Deliver a C4 rejection notice into the conversation the triggering message
 * came from. Inside a topic thread (`threadId` set) the reply carries
 * `reply_in_thread: true`, as outbound sends do (scripts/send.js), so it lands
 * in the thread the user is reading. A failed or throwing reply falls back to
 * a base send to the chat.
 *
 * @param {object} msg
 * @param {string} msg.chatId
 * @param {string} msg.text
 * @param {string} [msg.rootId]
 * @param {string} [msg.parentId]
 * @param {string} [msg.threadId]
 * @param {string} [msg.messageId]
 * @param {object} deps
 * @param {(target: string, text: string, msgType?: string, opts?: { replyInThread?: boolean }) => Promise<{ success?: boolean }>} deps.replyToMessage
 * @param {(chatId: string, text: string) => Promise<{ success?: boolean }>} deps.sendMessage
 * @returns {Promise<boolean>} whether the notice was delivered
 */
export async function deliverRejectNotice(
  { chatId, text, rootId, parentId, threadId, messageId } = {},
  { replyToMessage, sendMessage } = {},
) {
  const target = chooseRejectTarget({ rootId, parentId, threadId, messageId });
  if (target) {
    try {
      const r = await replyToMessage(target, text, 'text', { replyInThread: Boolean(threadId) });
      if (r && r.success) return true;
    } catch {
      // fall through to the base send below
    }
  }
  const result = await sendMessage(chatId, text);
  return !!(result && result.success);
}
