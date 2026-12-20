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

// Strict ids and complete deletion: all files for that id go, retired ids cannot come back, other chats stay.
const sessDir = path.join(dir, 'sessions');
assert.equal(S.isSessionId('20000101-000001-aaaaaa'), true);
assert.equal(S.isSessionId('../evil'), false);
assert.equal(S.isSessionId('20000101-000001-AAAAAA'), false, 'uppercase is not a session id');
const old = { ...S.newSession('local', 'qwen'), id: '20000101-000001-aaaaaa', title: 'Old chat', messages: [{ role: 'user', content: 'old' }] };
await S.saveSession(old);
await S.archiveFolded(old.id, old.messages);
await S.flushWrites();
for (const n of [`${old.id}.json.bak`, `${old.id}.json.123.abc.tmp`, `${old.id}.folded.jsonl.bak`]) fs.writeFileSync(path.join(sessDir, n), 'stale');
const keepBefore = fs.existsSync(path.join(sessDir, `${b.id}.json`));
const removed = await S.deleteSessionCompletely(old.id);
assert.ok(removed.includes(`${old.id}.json`) && removed.includes(`${old.id}.folded.jsonl`) && removed.includes(`${old.id}.json.bak`) && removed.includes(`${old.id}.folded.jsonl.bak`), 'all files for the chat are removed');
assert.equal(fs.existsSync(path.join(sessDir, `${old.id}.json`)), false);
assert.equal(fs.existsSync(path.join(sessDir, `${old.id}.folded.jsonl`)), false);
assert.equal(S.loadSession(old.id), null);
assert.ok(!(await S.listSessions()).some((s) => s.id === old.id));
assert.equal(fs.existsSync(path.join(sessDir, `${b.id}.json`)), keepBefore, 'other chats are untouched');
await S.saveSession(old); await S.archiveFolded(old.id, old.messages); await S.flushWrites();
assert.equal(fs.existsSync(path.join(sessDir, `${old.id}.json`)), false, 'a stale save cannot recreate a deleted chat');
assert.equal(fs.existsSync(path.join(sessDir, `${old.id}.folded.jsonl`)), false, 'a stale fold cannot recreate a deleted archive');
await assert.rejects(() => S.deleteSessionCompletely('../evil'), /Invalid chat id/);

// Scrubbing removes literal words and characters from the session and its folded archive, keeping structure.
const scr = {
  ...S.newSession('local', 'qwen'),
  id: '20000101-000003-cccccc',
  title: "Sam's secret plan",
  messages: [
    { role: 'user', content: 'Sam wrote Sam a note' },
    { role: 'assistant', content: [
      { type: 'thinking', text: 'Think about Sam.', signature: 'sig-Sam' },
      { type: 'tool_call', id: 'call-Sam', name: 'write_file', args: { path: 'Sam.txt', content: { nested: 'Sam' } } },
      { type: 'text', text: 'Done Sam.' },
    ] },
    { role: 'tool', content: [
      { type: 'tool_result', toolCallId: 'call-Sam', content: [
        { type: 'text', text: 'Wrote Sam.txt' },
        { type: 'image', mediaType: 'image/png', data: 'BASE64SamDATA' },
      ], isError: false },
    ] },
    { role: 'user', content: 'sample folded' },
  ],
};
await S.saveSession(scr);
await S.archiveFolded(scr.id, [{ role: 'user', content: 'folded Sam archive' }]);
await S.flushWrites();
const stats = await S.scrubChatFiles(scr.id, ['Sam', 'folded'], { caseSensitive: true });
assert.ok(stats.replacements > 0 && stats.foldedReplacements > 0, 'both chat files are scrubbed');
const disk = JSON.parse(fs.readFileSync(path.join(sessDir, `${scr.id}.json`), 'utf8'));
const foldText = fs.readFileSync(path.join(sessDir, `${scr.id}.folded.jsonl`), 'utf8');
assert.equal(disk.title, "'s secret plan");
assert.equal(disk.messages[0].content, ' wrote  a note');
assert.equal(disk.messages[1].content[0].text, 'Think about .');
assert.equal(disk.messages[1].content[0].signature, 'sig-Sam', 'structural signature kept');
assert.equal(disk.messages[1].content[1].id, 'call-Sam', 'tool call id kept');
assert.equal(disk.messages[1].content[1].name, 'write_file', 'tool name kept');
assert.deepEqual(disk.messages[1].content[1].args, { path: '.txt', content: { nested: '' } });
assert.equal(disk.messages[1].content[2].text, 'Done .');
assert.equal(disk.messages[2].content[0].toolCallId, 'call-Sam', 'tool result id kept');
assert.equal(disk.messages[2].content[0].content[0].text, 'Wrote .txt');
assert.deepEqual(disk.messages[2].content[0].content[1], { type: 'image', mediaType: 'image/png', data: 'BASE64SamDATA' }, 'image data kept');
assert.equal(disk.messages[3].content, 'sample ', 'case-sensitive matching leaves lowercase text alone');
assert.doesNotMatch(foldText, /Sam|folded/, 'folded archive scrubbed');
const words = { messages: [{ role: 'user', content: 'Sam sam SAM Samuel sample C++ c++' }] };
const wStats = S.scrubSession(words, ['sam'], { wholeWord: true });
assert.equal(words.messages[0].content, '   Samuel sample C++ c++', 'whole-word matching leaves longer words and is case-insensitive by default');
assert.equal(wStats.replacements, 3);
const chars = { messages: [{ role: 'user', content: 'a.b aXb [Sam] C++ c++' }] };
S.scrubSession(chars, ['.', '[', ']', 'C++'], { caseSensitive: true });
assert.equal(chars.messages[0].content, 'ab aXb Sam  c++', 'literal characters only; regex syntax is not interpreted');
assert.throws(() => S.scrubSession({ messages: [] }, []), /1 to 20 terms/);
assert.throws(() => S.scrubSession({ messages: [] }, ['']), /non-empty/);
assert.throws(() => S.scrubSession({ messages: [] }, Array(21).fill('x')), /at most 20/);
await assert.rejects(() => S.scrubChatFiles('20000101-000004-dddddd', ['x']), /No readable chat/);
const broken = { ...S.newSession('local', 'qwen'), id: '20000101-000005-eeeeee', title: 'keep x', messages: [{ role: 'user', content: 'keep x' }] };
await S.saveSession(broken); await S.flushWrites();
fs.writeFileSync(path.join(sessDir, `${broken.id}.folded.jsonl`), '{not json\n');
await assert.rejects(() => S.scrubChatFiles(broken.id, ['x']), /unreadable/);
assert.equal(JSON.parse(fs.readFileSync(path.join(sessDir, `${broken.id}.json`), 'utf8')).title, 'keep x', 'nothing is changed when the archive is unreadable');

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
    remove: (args) => { calls.push(['delete', args]); return 'Deleted chat chat-1 permanently. Reason: old.'; },
    scrub: (args) => { calls.push(['scrub', args]); return 'Scrubbed chat chat-1: removed 2 occurrences.'; },
  },
});
const listTool = tools.find((t) => t.name === 'list_chats');
const peekTool = tools.find((t) => t.name === 'peek_chat');
const newTool = tools.find((t) => t.name === 'new_chat');
const switchTool = tools.find((t) => t.name === 'switch_chat');
const deleteTool = tools.find((t) => t.name === 'chat_delete');
const scrubTool = tools.find((t) => t.name === 'chat_scrub');
assert.ok(listTool && peekTool && newTool && switchTool && deleteTool && scrubTool, 'all six chat tools exist');
assert.match(listTool.description, /List all saved chats/);
assert.match(peekTool.description, /last few messages/);
assert.match(newTool.description, /topic clearly changes/);
assert.match(switchTool.description, /returns to a topic/);
assert.match(deleteTool.description, /Permanently delete a saved chat/);
assert.match(deleteTool.description, /confirm: true and a reason/);
assert.match(scrubTool.description, /remove all 1 to 20 literal terms/);
assert.equal(await listTool.execute({}), 'chat-1 [current]: Trip');
assert.equal(await peekTool.execute({ id: 'chat-1', limit: 5 }), 'Chat chat-1: Trip\nUser: Hi');
assert.equal(await newTool.execute({ title: 'Gardening' }), 'Started a new chat.');
assert.equal(await switchTool.execute({ id: 'chat-1' }), 'Switching.');
const delArgs = { id: 'chat-1', confirm: true, reason: 'old' };
const scrubArgs = { id: 'chat-1', terms: ['secret'], confirm: true, reason: 'privacy' };
assert.equal(await deleteTool.execute(delArgs), 'Deleted chat chat-1 permanently. Reason: old.');
assert.equal(await scrubTool.execute(scrubArgs), 'Scrubbed chat chat-1: removed 2 occurrences.');
assert.deepEqual(calls, [['list'], ['peek', 'chat-1', 5], ['new', 'Gardening'], ['switch', 'chat-1'], ['delete', delArgs], ['scrub', scrubArgs]]);
assert.equal(peekTool.parameters.safeParse({ id: 'chat-1', limit: 0 }).success, false, 'limit must be 1 to 20');
assert.equal(peekTool.parameters.safeParse({ id: 'chat-1', limit: 21 }).success, false, 'limit must be 1 to 20');
assert.equal(deleteTool.parameters.safeParse({ id: 'chat-1', confirm: true }).success, false, 'delete requires a reason');
assert.equal(scrubTool.parameters.safeParse({ id: 'chat-1', terms: [], confirm: true, reason: 'x' }).success, false, 'scrub needs at least one term');
assert.equal(scrubTool.parameters.safeParse({ id: 'chat-1', terms: Array(21).fill('x'), confirm: true, reason: 'x' }).success, false, 'scrub takes at most 20 terms');

// Without a chats controller (background agents, schema tests) the tools are not offered.
const bare = (await import('../tools.mjs')).createTools({ allowActions: false, ui: () => {}, ask: async () => false, openUrl: async () => {}, onCommitments: () => {}, showList: () => {}, fmtWhen: String, commitmentsText: () => '', userName: 'Sam' }).tools;
assert.ok(!bare.some((t) => ['list_chats', 'peek_chat', 'new_chat', 'switch_chat', 'chat_delete', 'chat_scrub'].includes(t.name)), 'no chat tools outside the chat');

// Lite mode keeps the chat tools and tells small models about them.
const { LITE_TOOLS, liteSystem } = await import('../lite.mjs');
for (const n of ['list_chats', 'peek_chat', 'new_chat', 'switch_chat', 'chat_delete', 'chat_scrub']) assert.ok(LITE_TOOLS.has(n), `${n} is a Lite tool`);
const litePrompt = liteSystem({ name: 'JARVIS', body: 'a buddy', user: 'Sam', version: '0.1.65', panel: 'the panel', voice: false });
assert.match(litePrompt, /list_chats.*peek_chat.*new_chat.*switch_chat/);
assert.match(litePrompt, /chat_delete.*chat_scrub/);

// The sidecar wires the real controller in, moves the exchange after the reply is saved, and tells the model in every chat.
const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
assert.match(side, /chats: \{ list: chatList, peek: chatPeek, switchTo: switchChat, create: newChat, remove: chatDelete, scrub: chatScrub \},/, 'tools are wired to the chat controller');
assert.ok(side.includes('Chats: saved chats keep their own history'), 'the system prompt names chat tools');
assert.match(side, /peek_chat reads the last few messages/, 'the system prompt tells the model to peek first');
assert.match(side, /chat_delete with its exact id, confirm: true and a short reason/, 'the system prompt explains safe chat delete');
assert.match(side, /chat_scrub with its id, 1 to 20 literal terms, confirm: true and a short reason/, 'the system prompt explains chat scrub');
assert.match(side, /function chatPeek\([\s\S]*?\n}/, 'the peek handler exists');
const peekFn = side.match(/function chatPeek\([\s\S]*?\n}/)[0];
assert.doesNotMatch(peekFn, /pendingChat|saveSession|deleteSession|session\s*=|pruneSessions/, 'peek_chat only reads and never changes chats');
const applyAt = side.indexOf('applyPendingChat(); // a chat tool ran');
assert.ok(applyAt > 0, 'the pending chat move runs after a reply');
assert.ok(side.lastIndexOf('syncSession();', applyAt) > 0, 'the reply is saved before the exchange moves');
assert.ok(side.indexOf('menu();', applyAt) > applyAt, 'the move happens before the menu refreshes');
assert.match(side, /function applyPendingChat\(\)[\s\S]{0,1200}cur\.messages = from >= 0 \? msgs\.slice\(0, from\) : \[\];[\s\S]{0,600}session = target;/, 'the exchange moves out of the current chat into the target');
assert.match(side, /pendingChat = \{ kind: 'switch', id: target \}/, 'switch_chat records the target id');
assert.match(side, /pendingChat = \{ kind: 'new'/, 'new_chat records a new chat');
assert.match(side, /pendingChat = \{ kind: 'delete', id: target, reason: why \}/, 'deleting the current chat records a forced switch and reason');
assert.match(side, /function chatDelete\([\s\S]*?chatConfirm\(confirm, reason[\s\S]*?if \(!isSessionId\(target\)\)[\s\S]*?Cannot delete an intro chat[\s\S]*?pendingChat = \{ kind: 'delete'/, 'chat_delete checks confirmation, reason, id, intro and forced switch');
assert.match(side, /chatGuard\('deleting a chat'\)|chatGuard\('switching chats'\)|chatGuard\('starting a new chat'\)/, 'chat changes cannot overlap');
assert.match(side, /function chatScrub\([\s\S]*?chatConfirm\(confirm, reason[\s\S]*?makeScrubber\(terms, opts\)[\s\S]*?Cannot edit an intro chat[\s\S]*?pendingScrub = \{ id: target/, 'chat_scrub checks confirmation, terms and intro chats');
assert.match(side, /if \(pendingChat\?\.kind === 'delete' && pendingChat\.id === session\.id\) return;/, 'the chat being deleted is never written');
assert.match(side, /if \(pendingScrub\?\.id === session\.id\) \{ pendingFold = null; return; \}/, 'an unscrubbed current chat is never written');
assert.match(side, /if \(p\.kind === 'delete' && p\.id === cur\.id\)[\s\S]{0,500}retireSession\(cur\.id\)[\s\S]{0,1000}await deleteSessionCompletely\(cur\.id\)/, 'deleting the current chat moves to a new chat and purges the old one');
assert.match(side, /async function applyPendingScrub\(\)[\s\S]{0,500}scrubSession\(session, p\.terms, p\.options\)[\s\S]{0,400}agent = null;/, 'the current chat is scrubbed after its reply and the agent is rebuilt');
assert.match(side, /await applyPendingScrub\(\);/, 'the pending scrub runs in the request cleanup');
const { redactArgs } = await import('../safety.mjs');
const red = redactArgs('chat_scrub', { id: 'chat-1', terms: ['secret-word'], confirm: true, reason: 'privacy' });
assert.ok(!JSON.stringify(red).includes('secret-word'), 'scrub terms are not written to the activity log');
assert.match(JSON.stringify(red), /\[11 chars\]/);
console.log('chat tools tests: passed');
