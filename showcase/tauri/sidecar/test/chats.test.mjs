// Chats the model manages itself: list_chats, peek_chat, new_chat and switch_chat. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'roamies-chats-test-'));
process.env.HOME = TMP; process.env.USERPROFILE = TMP;
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));
const S = await import('../store.mjs');
const dir = S.DIR;
assert.ok(dir.startsWith(TMP), 'store lives under the test HOME');

// Listing: newest active first, intro chats hidden, titles from the first real request.
const a = S.newSession('local', 'qwen');
a.messages = [{ role: 'user', content: '[Sat 7 Nov 10:00] Plan a trip to Rome' }, { role: 'assistant', content: 'Sure.' }];
a.lastActiveAt = 1000;
const b = S.newSession('local', 'qwen');
b.messages = [{ role: 'user', content: 'Fix my taxes' }, { role: 'assistant', content: 'ok' }];
b.lastActiveAt = 3000;
await S.saveSession(a); await S.saveSession(b);
const intro = { ...S.newSession('local', 'qwen'), id: '29991230-000000-intro1', kind: 'intro', messages: [{ role: 'user', content: 'hi' }] };
await S.saveSession(intro); await S.flushWrites();
let list = await S.listSessions();
assert.deepEqual(list.map((s) => s.id), [b.id, a.id], 'newest active first, intro chat not listed');
assert.equal(S.sessionTitle(a), 'Plan a trip to Rome', 'timestamp and brackets are not part of the title');
assert.equal(S.sessionTitle({ title: '  My   chat ', messages: [] }), 'My chat', 'own title wins, whitespace collapsed');
assert.equal(S.sessionTitle({ messages: [{ role: 'user', content: `${S.SUMMARY_HEAD}\nold stuff` }, { role: 'user', content: 'Real question' }] }), 'Real question', 'summary is skipped for the title');
assert.equal(S.sessionTitle({ messages: [] }), 'Untitled chat');

// Peeking at a chat: only the last N user and assistant text lines, no tool traffic, each line clipped.
const pk = { title: 'Trip', messages: [
  { role: 'user', content: 'Plan Rome' },
  { role: 'assistant', content: [{ type: 'tool_call', id: 'x', name: 'web_search', args: {} }, { type: 'text', text: 'Here is a plan.' }] },
  { role: 'tool', content: [{ type: 'tool_result', toolCallId: 'x', content: 'search result' }] },
  { role: 'user', content: [{ type: 'text', text: 'Add food' }] },
  { role: 'assistant', content: 'Done: pasta.' },
] };
const peeked = S.chatPreview(pk);
assert.equal(peeked.total, 4, 'tool results and tool-only messages are not counted');
assert.deepEqual(peeked.lines.slice(-2), ['User: Add food', 'Assistant: Done: pasta.']);
assert.equal(S.chatPreview(pk, 1).lines[0], 'Assistant: Done: pasta.', 'limit keeps the newest messages');
assert.ok(!peeked.lines.join('\n').includes('search result'), 'tool results stay out of the peek');
assert.equal(S.chatPreview(pk, 100).lines.length, 4, 'limit is bounded');
const long = S.chatPreview({ messages: [{ role: 'user', content: 'x'.repeat(1000) }] }, 3).lines[0];
assert.ok(long.length < 420 && long.endsWith('…'), 'long message is clipped');
assert.equal(S.chatPreview({ messages: [{ role: 'user', content: `${S.SUMMARY_HEAD}\nold topic` }, { role: 'assistant', content: 'hi' }] }, 2).lines[0], 'Summary: old topic');

// Loading by id: only real session ids name a file.
assert.equal(S.loadSession(a.id).messages.length, 2);
assert.equal(S.loadSession('../evil'), null, 'path tricks refused');
assert.equal(S.loadSession('29991231-235959-zzzzzz'), null, 'missing chat is null');
fs.writeFileSync(path.join(dir, 'sessions', '20200101-000000-aaaaaa.json'), '{broken');
list = await S.listSessions();
assert.ok(!list.some((s) => s.id === '20200101-000000-aaaaaa'), 'a corrupt file is skipped, not listed');
assert.ok(list.some((s) => s.id === a.id), 'other chats still load');

// The chat used most recently resumes, not the one created last (switching to an old chat and restarting).
a.lastActiveAt = 5000; await S.saveSession(a); await S.flushWrites();
assert.equal((await S.loadLatestSession()).id, a.id, 'resume follows last activity');

// The exchange a chat tool moves starts at the newest user request.
const msgs = [
  { role: 'user', content: 'old' }, { role: 'assistant', content: 'old reply' },
  { role: 'user', content: 'new' },
  { role: 'assistant', content: [{ type: 'tool_call', id: 't1', name: 'new_chat', args: {} }] },
  { role: 'tool', content: [{ type: 'tool_result', toolCallId: 't1', content: 'Started a new chat.' }] },
  { role: 'assistant', content: 'done' },
];
assert.equal(S.exchangeStart(msgs), 2, 'the newest exchange starts at its user message');
assert.equal(S.exchangeStart([{ role: 'user', content: 'q1' }, { role: 'assistant', content: 'a1' }, { role: 'user', content: 'q2' }]), 2);
assert.equal(S.exchangeStart([{ role: 'assistant', content: 'only' }]), -1);

// Housekeeping delete: only session files.
const temp = S.newSession('local', 'qwen'); temp.messages = [{ role: 'user', content: 'x' }];
await S.saveSession(temp); await S.flushWrites();
assert.equal(await S.deleteSession('../evil'), false);
assert.equal(await S.deleteSession(temp.id), true);
assert.equal(S.loadSession(temp.id), null);

// The chat tools are always loaded in every full-mode request (not behind load_tools), so a direct call runs.
const { CHAT_TOOLS } = await import('../chat.mjs');
for (const n of ['list_chats', 'peek_chat', 'new_chat', 'switch_chat']) assert.ok(CHAT_TOOLS.has(n), `${n} is always available in full mode`);

// The tools are always there when the sidecar gives them a chats controller, and call it.
const calls = [];
const { tools } = (await import('../tools.mjs')).createTools({
  allowActions: false, ui: () => {}, ask: async () => false, openUrl: async () => {}, onCommitments: () => {}, showList: () => {},
  fmtWhen: String, commitmentsText: () => '', userName: 'Sam',
  chats: {
    list: async () => { calls.push(['list']); return 'chat-1 [current]: Trip'; },
    peek: (id, limit) => { calls.push(['peek', id, limit]); return 'Chat chat-1: Trip\nUser: Hi'; },
    create: (title) => { calls.push(['new', title]); return 'Started a new chat.'; },
    switchTo: (id) => { calls.push(['switch', id]); return 'Switching.'; },
  },
});
const listTool = tools.find((t) => t.name === 'list_chats');
const peekTool = tools.find((t) => t.name === 'peek_chat');
const newTool = tools.find((t) => t.name === 'new_chat');
const switchTool = tools.find((t) => t.name === 'switch_chat');
assert.ok(listTool && peekTool && newTool && switchTool, 'all four chat tools exist');
assert.match(listTool.description, /List all saved chats/);
assert.match(peekTool.description, /last few messages/);
assert.match(newTool.description, /topic clearly changes/);
assert.match(switchTool.description, /returns to a topic/);
assert.equal(await listTool.execute({}), 'chat-1 [current]: Trip');
assert.equal(await peekTool.execute({ id: 'chat-1', limit: 5 }), 'Chat chat-1: Trip\nUser: Hi');
assert.equal(await newTool.execute({ title: 'Gardening' }), 'Started a new chat.');
assert.equal(await switchTool.execute({ id: 'chat-1' }), 'Switching.');
assert.deepEqual(calls, [['list'], ['peek', 'chat-1', 5], ['new', 'Gardening'], ['switch', 'chat-1']]);
assert.equal(peekTool.parameters.safeParse({ id: 'chat-1', limit: 0 }).success, false, 'limit must be 1 to 20');
assert.equal(peekTool.parameters.safeParse({ id: 'chat-1', limit: 21 }).success, false, 'limit must be 1 to 20');

// Without a chats controller (background agents, schema tests) the tools are not offered.
const bare = (await import('../tools.mjs')).createTools({ allowActions: false, ui: () => {}, ask: async () => false, openUrl: async () => {}, onCommitments: () => {}, showList: () => {}, fmtWhen: String, commitmentsText: () => '', userName: 'Sam' }).tools;
assert.ok(!bare.some((t) => ['list_chats', 'peek_chat', 'new_chat', 'switch_chat'].includes(t.name)), 'no chat tools outside the chat');

// Lite mode keeps the chat tools and tells small models about them.
const { LITE_TOOLS, liteSystem } = await import('../lite.mjs');
for (const n of ['list_chats', 'peek_chat', 'new_chat', 'switch_chat']) assert.ok(LITE_TOOLS.has(n), `${n} is a Lite tool`);
assert.match(liteSystem({ name: 'JARVIS', body: 'a buddy', user: 'Sam', version: '0.1.65', panel: 'the panel', voice: false }), /list_chats.*peek_chat.*new_chat.*switch_chat/);

// The sidecar wires the real controller in, moves the exchange after the reply is saved, and tells the model in every chat.
const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
assert.match(side, /chats: \{ list: chatList, peek: chatPeek, switchTo: switchChat, create: newChat \},/, 'tools are wired to the chat controller');
assert.ok(side.includes('Chats: saved chats keep their own history'), 'the system prompt names chat tools');
assert.match(side, /peek_chat reads the last few messages/, 'the system prompt tells the model to peek first');
assert.match(side, /function chatPeek\([\s\S]*?\n}/, 'the peek handler exists');
const peekFn = side.match(/function chatPeek\([\s\S]*?\n}/)[0];
assert.doesNotMatch(peekFn, /pendingChat|saveSession|deleteSession|session\s*=|pruneSessions/, 'peek_chat only reads and never changes chats');
const applyAt = side.indexOf('applyPendingChat(); // a chat tool ran');
assert.ok(applyAt > 0, 'the pending chat move runs after a reply');
assert.ok(side.lastIndexOf('syncSession();', applyAt) > 0, 'the reply is saved before the exchange moves');
assert.ok(side.indexOf('menu();', applyAt) > applyAt, 'the move happens before the menu refreshes');
assert.match(side, /function applyPendingChat\(\)[\s\S]{0,1200}cur\.messages = msgs\.slice\(0, from\);[\s\S]{0,600}session = target;/, 'the exchange moves out of the current chat into the target');
assert.match(side, /pendingChat = \{ kind: 'switch', id: target \}/, 'switch_chat records the target id');
assert.match(side, /pendingChat = \{ kind: 'new'/, 'new_chat records a new chat');
console.log('chat tools tests: passed');
