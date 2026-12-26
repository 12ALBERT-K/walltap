// Tests for notification helpers using a fake @supabase/supabase-js via Module._load.
const assert = require('assert/strict');
const Module = require('module');

function makeFakeSupabase(state) {
  state.tables = state.tables || {
    notification_prefs: [],
    push_subscriptions: [],
    profiles: [],
    posts: [],
    events: []
  };
  state.sent = state.sent || [];

  function table(name) {
    const t = state.tables[name] || (state.tables[name] = []);
    const q = { _table: name, _filters: [], _in: null, _order: null, _limit: null, _count: false, _head: false };
    q.select = function(cols, opts) { q._cols = cols; q._count = !!(opts && opts.count); q._head = !!(opts && opts.head); return q; };
    q.eq = function(k,v){ q._filters.push([k,'eq',v]); return q; };
    q.is = function(k,v){ q._filters.push([k,'is',v]); return q; };
    q.in = function(k,vals){ q._in = {k, vals}; return q; };
    q.gt = function(k,v){ q._filters.push([k,'gt',v]); return q; };
    q.order = function(k,opts){ q._order = {k, asc: !!(opts && opts.ascending)}; return q; };
    q.maybeSingle = async function(){
      const rows = apply();
      return { data: rows[0] || null, error: null };
    };
    q.single = async function(){
      const rows = apply();
      return { data: rows[0] || null, error: rows[0] ? null : { message: 'not found' } };
    };
    q.insert = async function(row){
      const rows = Array.isArray(row) ? row : [row];
      for (const r of rows) {
        const rec = { ...r };
        if (name === 'push_subscriptions' && rec.id == null) rec.id = (state._id = (state._id||0)+1);
        // Monotonic clock: ties in created_at make the fake DB's stable-sort
        // assertion flaky when several inserts share the same millisecond.
        if (rec.created_at == null) rec.created_at = new Date(state._clock = (state._clock || Date.now()) + 1).toISOString();
        t.push(rec);
      }
      return { data: rows, error: null };
    };
    q.upsert = function(row, opts){
      const onConflict = (opts && opts.onConflict) || 'id';
      const rows = Array.isArray(row) ? row : [row];
      for (const r of rows) {
        const existing = t.find(x => x[onConflict] === r[onConflict]);
        if (existing) Object.assign(existing, r);
        else {
          const rec = { ...r };
          if (name === 'push_subscriptions' && rec.id == null) rec.id = (state._id = (state._id||0)+1);
          // Monotonic clock: ties in created_at make the fake DB's stable-sort
        // assertion flaky when several inserts share the same millisecond.
        if (rec.created_at == null) rec.created_at = new Date(state._clock = (state._clock || Date.now()) + 1).toISOString();
          t.push(rec);
        }
      }
      return {
        select(){ return { single: async () => ({ data: rows[0], error: null }), maybeSingle: async () => ({ data: rows[0], error: null }) }; },
        then: (res, rej) => Promise.resolve({ data: rows, error: null }).then(res, rej)
      };
    };
    q.delete = function(){
      const dq = { _filters: [] };
      dq.eq = function(k,v){ dq._filters.push([k,'eq',v]); return dq; };
      dq.then = (res, rej) => {
        const before = t.length;
        for (let i=t.length-1;i>=0;i--){
          if (dq._filters.every(([k,op,v]) => op==='eq' ? t[i][k]===v : true)) t.splice(i,1);
        }
        return Promise.resolve({ data: null, error: null, count: before - t.length }).then(res, rej);
      };
      return dq;
    };
    function apply(){
      let rows = t.slice();
      for (const [k,op,v] of q._filters) {
        if (op==='eq') rows = rows.filter(r => r[k] === v);
        if (op==='is') rows = rows.filter(r => r[k] === v);
        if (op==='gt') rows = rows.filter(r => (r[k]||0) > v);
      }
      if (q._in) rows = rows.filter(r => q._in.vals.includes(r[q._in.k]));
      if (q._order) rows.sort((a,b)=> (a[q._order.k] > b[q._order.k] ? 1 : -1) * (q._order.asc?1:-1));
      return rows;
    }
    // make awaitable for select/count
    q.then = (res, rej) => {
      const rows = apply();
      if (q._count && q._head) return Promise.resolve({ count: rows.length, data: null, error: null }).then(res, rej);
      return Promise.resolve({ data: rows, error: null, count: rows.length }).then(res, rej);
    };
    return q;
  }

  return { from: (name) => table(name), state };
}

// stub web-push and @supabase/supabase-js before requiring notify
const realLoad = Module._load;
const fakeWebPush = {
  setVapidDetails() {},
  async sendNotification(sub, payload) { fakeWebPush._sent.push({ sub, payload: JSON.parse(payload) }); return { statusCode: 201 }; },
  _sent: []
};
Module._load = function(request, parent, isMain) {
  if (request === 'web-push') return fakeWebPush;
  if (request === '@supabase/supabase-js') return { createClient: () => makeFakeSupabase({}) };
  return realLoad.apply(this, arguments);
};

process.env.VAPID_PUBLIC_KEY = 'test-public';
process.env.VAPID_PRIVATE_KEY = 'test-private';
process.env.VAPID_SUBJECT = 'mailto:test@example.com';

const notify = require('../lib/notify');
const alive = require('../lib/alive');

async function test(name, fn) {
  try {
    await fn();
    console.log('ok -', name);
  } catch (err) {
    console.error('FAIL -', name);
    console.error(err && err.stack || err);
    process.exitCode = 1;
  }
}

(async () => {
  await test('normalizePrefs validates and defaults', async () => {
    const p = notify.normalizePrefs({ messages:false, mentions:true, calls:false, digest:true, quiet_start:22, quiet_end:7, tz:'America/New_York' }, 'u1');
    assert.equal(p.messages, false);
    assert.equal(p.mentions, true);
    assert.equal(p.calls, false);
    assert.equal(p.digest, true);
    assert.equal(p.quiet_start, 22);
    assert.equal(p.quiet_end, 7);
    assert.equal(p.tz, 'America/New_York');

    const bad = notify.normalizePrefs({ quiet_start: 25 }, 'u1');
    assert.equal(bad.error, 'Invalid quiet hours.');

    const half = notify.normalizePrefs({ quiet_start: 9 }, 'u1');
    assert.equal(half.error, 'Quiet hours need start and end.');
  });

  await test('extractMentions finds case-insensitive unique usernames', async () => {
    const m = notify.extractMentions('hey @Alice and @bob and @ALICE and @a_1-b.c!');
    assert.deepEqual(m.sort(), ['a_1-b.c','alice','bob']);
    assert.deepEqual(notify.extractMentions('no mentions here'), []);
  });

  await test('isQuietHours handles normal and wraparound ranges', async () => {
    // 23:00 UTC
    const late = new Date('2026-01-01T23:30:00Z');
    const early = new Date('2026-01-01T02:30:00Z');
    const noon = new Date('2026-01-01T12:00:00Z');
    const wrap = { quiet_start: 22, quiet_end: 7, tz: 'UTC' };
    assert.equal(notify.isQuietHours(wrap, late), true);
    assert.equal(notify.isQuietHours(wrap, early), true);
    assert.equal(notify.isQuietHours(wrap, noon), false);

    const normal = { quiet_start: 9, quiet_end: 17, tz: 'UTC' };
    assert.equal(notify.isQuietHours(normal, noon), true);
    assert.equal(notify.isQuietHours(normal, late), false);
    assert.equal(notify.isQuietHours({ quiet_start:null, quiet_end:null }, noon), false);
  });

  await test('saveSubscription enforces allowlist and caps at 10 per user', async () => {
    const state = {};
    const sb = makeFakeSupabase(state);
    // bad endpoint
    const bad = await notify.saveSubscription(sb, 'u1', { endpoint:'http://evil.example.com', keys:{p256dh:'p', auth:'a'} });
    assert.equal(bad.error, 'Invalid subscription.');
    // good endpoints
    for (let i=0;i<12;i++) {
      const r = await notify.saveSubscription(sb, 'u1', { endpoint: 'https://fcm.googleapis.com/fcm/send/' + i, keys:{p256dh:'p'+i, auth:'a'+i} });
      assert.equal(r.error, null);
    }
    const subs = await notify.listSubscriptions(sb, 'u1');
    assert.equal(subs.length, 10);
    // newest kept (cap keeps most recent MAX-1 then inserts new => 10)
    const endpoints = subs.map(s=>s.endpoint);
    assert(endpoints.includes('https://fcm.googleapis.com/fcm/send/11'));
    assert(!endpoints.includes('https://fcm.googleapis.com/fcm/send/0'));
  });

  await test('batching collapses to one notification per type and skips author/seen', async () => {
    fakeWebPush._sent.length = 0;
    const state = {};
    const sb = makeFakeSupabase(state);
    // two users with subscriptions
    for (const uid of ['author','u2','u3']) {
      await sb.from('push_subscriptions').insert({ user_id: uid, endpoint: 'https://fcm.googleapis.com/fcm/send/'+uid, p256dh:'p', auth:'a' });
    }
    // u3 recently seen => skipped
    await sb.from('notification_prefs').insert({ user_id:'u3', messages:true, mentions:true, calls:true, digest:true, tz:'UTC', last_seen_at: new Date().toISOString() });
    // u2 prefs default (allow)

    const events = [];
    const logEvent = async (type, userId, meta) => { events.push({type,userId,meta}); };

    // enqueue 3 messages for u2
    notify.enqueueNotification(sb, logEvent, 'u2', { kind:'message', author:'alice' });
    notify.enqueueNotification(sb, logEvent, 'u2', { kind:'message', author:'bob' });
    notify.enqueueNotification(sb, logEvent, 'u2', { kind:'message', author:'alice' });
    // flush directly
    await notify.flushQueue(sb, logEvent, 'u2');

    // should send 1 push for u2
    const sentToU2 = fakeWebPush._sent.filter(x => x.sub.endpoint.endsWith('/u2'));
    assert.equal(sentToU2.length, 1);
    assert.equal(sentToU2[0].payload.type, 'message');
    assert.match(sentToU2[0].payload.body, /3 new messages/);
    assert.equal(sentToU2[0].payload.tag, 'walltap-messages');

    // u3 was recently seen: flush should skip
    notify.enqueueNotification(sb, logEvent, 'u3', { kind:'message', author:'alice' });
    await notify.flushQueue(sb, logEvent, 'u3');
    const sentToU3 = fakeWebPush._sent.filter(x => x.sub.endpoint.endsWith('/u3'));
    assert.equal(sentToU3.length, 0);
  });

  await test('notifyNewPost mentions bypass messages-off but respect mentions-off and skip author', async () => {
    fakeWebPush._sent.length = 0;
    const state = {};
    const sb = makeFakeSupabase(state);
    // profiles
    await sb.from('profiles').insert({ id:'u1', username:'alice' });
    await sb.from('profiles').insert({ id:'u2', username:'bob' });
    await sb.from('profiles').insert({ id:'author', username:'carol' });
    // subs
    for (const uid of ['u1','u2','author']) {
      await sb.from('push_subscriptions').insert({ user_id: uid, endpoint: 'https://fcm.googleapis.com/fcm/send/'+uid, p256dh:'p', auth:'a' });
    }
    // u1 has messages off but mentions on
    await sb.from('notification_prefs').insert({ user_id:'u1', messages:false, mentions:true, calls:true, digest:true, tz:'UTC' });
    // u2 has mentions off
    await sb.from('notification_prefs').insert({ user_id:'u2', messages:false, mentions:false, calls:true, digest:true, tz:'UTC' });

    const events = [];
    const logEvent = async (type, userId, meta) => { events.push({type,userId,meta}); };

    await notify.notifyNewPost(sb, logEvent, { id:'p1', author_id:'author', text:'hi @Alice and @bob' }, 'carol');
    // flush queues
    await notify.flushQueue(sb, logEvent, 'u1');
    await notify.flushQueue(sb, logEvent, 'u2');
    await notify.flushQueue(sb, logEvent, 'author');

    const u1 = fakeWebPush._sent.filter(x => x.sub.endpoint.endsWith('/u1'));
    const u2 = fakeWebPush._sent.filter(x => x.sub.endpoint.endsWith('/u2'));
    const author = fakeWebPush._sent.filter(x => x.sub.endpoint.endsWith('/author'));
    assert.equal(u1.length, 1); // mention despite messages off
    assert.equal(u1[0].payload.type, 'mention');
    assert.equal(u2.length, 0); // mentions off
    assert.equal(author.length, 0); // author skipped
  });

  await test('runDigestOnce respects 24h gap, 3-ignored stop, and marks digest', async () => {
    fakeWebPush._sent.length = 0;
    const state = {};
    const sb = makeFakeSupabase(state);
    const now = new Date('2026-01-03T12:00:00Z');
    const oldSeen = new Date('2026-01-01T00:00:00Z').toISOString(); // 60h ago

    await sb.from('push_subscriptions').insert({ user_id:'u1', endpoint:'https://fcm.googleapis.com/fcm/send/u1', p256dh:'p', auth:'a' });
    await sb.from('notification_prefs').insert({ user_id:'u1', messages:true, mentions:true, calls:true, digest:true, tz:'UTC', last_seen_at: oldSeen, ignored_digests:0, last_digest_at:null });
    // posts newer than last_seen
    await sb.from('posts').insert({ id:'p1', timestamp: Date.parse('2026-01-02T00:00:00Z'), deleted_at: null });
    await sb.from('posts').insert({ id:'p2', timestamp: Date.parse('2026-01-02T01:00:00Z'), deleted_at: null });

    const events = [];
    const logEvent = async (type, userId, meta) => { events.push({type,userId,meta}); };

    const r1 = await notify.runDigestOnce(sb, logEvent, now);
    assert.equal(r1.sent, 1);
    assert.equal(fakeWebPush._sent.length, 1);
    assert.match(fakeWebPush._sent[0].payload.body, /2 new messages/);

    const pref1 = (await sb.from('notification_prefs').select('*').eq('user_id','u1').maybeSingle()).data;
    assert.equal(pref1.ignored_digests, 1);
    assert.ok(pref1.last_digest_at);

    // running again same day should not send (last_digest_at within 24h)
    const r2 = await notify.runDigestOnce(sb, logEvent, new Date('2026-01-03T13:00:00Z'));
    assert.equal(r2.sent, 0);

    // simulate 3 ignored already
    await sb.from('notification_prefs').upsert({ user_id:'u1', ignored_digests:3, last_digest_at: null, last_seen_at: oldSeen, digest:true, tz:'UTC' }, { onConflict:'user_id' });
    fakeWebPush._sent.length = 0;
    const r3 = await notify.runDigestOnce(sb, logEvent, new Date('2026-01-05T12:00:00Z'));
    assert.equal(r3.sent, 0);
    assert.equal(fakeWebPush._sent.length, 0);
  });

  await test('markSeen resets ignored_digests and throttles last_seen_at', async () => {
    const state = {};
    const sb = makeFakeSupabase(state);
    await sb.from('notification_prefs').insert({ user_id:'u1', ignored_digests:3, last_seen_at: new Date().toISOString(), tz:'UTC', messages:true,mentions:true,calls:true,digest:true });
    // not forced, recent -> should not write
    await notify.markSeen(sb, 'u1');
    let pref = (await sb.from('notification_prefs').select('*').eq('user_id','u1').maybeSingle()).data;
    assert.equal(pref.ignored_digests, 3);

    // forced (explicit visit) -> resets
    await notify.markSeen(sb, 'u1', { force: true });
    pref = (await sb.from('notification_prefs').select('*').eq('user_id','u1').maybeSingle()).data;
    assert.equal(pref.ignored_digests, 0);
    assert.ok(pref.last_seen_at);
  });

  await test('room notifications only go to room members and use room urls', async () => {
    fakeWebPush._sent.length = 0;
    const state = {};
    const sb = makeFakeSupabase(state);
    await sb.from('profiles').insert({ id:'author', username:'alice' });
    await sb.from('profiles').insert({ id:'u1', username:'bob' });
    await sb.from('profiles').insert({ id:'u2', username:'carol' });
    await sb.from('push_subscriptions').insert({ user_id:'u1', endpoint:'https://fcm.googleapis.com/fcm/send/u1', p256dh:'p', auth:'a' });
    await sb.from('push_subscriptions').insert({ user_id:'u2', endpoint:'https://fcm.googleapis.com/fcm/send/u2', p256dh:'p', auth:'a' });
    await sb.from('room_members').insert({ room_id:'r1', user_id:'author', role:'owner' });
    await sb.from('room_members').insert({ room_id:'r1', user_id:'u1', role:'member' });
    // u2 is NOT a member
    const events = [];
    const logEvent = async () => {};
    await notify.notifyNewPost(sb, logEvent, { id:'p1', author_id:'author', text:'hello', room_id:'r1' }, 'alice', { roomId:'r1', roomName:'Squad' });
    await notify.flushQueue(sb, logEvent, 'u1');
    await notify.flushQueue(sb, logEvent, 'u2');
    const u1 = fakeWebPush._sent.filter(x => x.sub.endpoint.endsWith('/u1'));
    const u2 = fakeWebPush._sent.filter(x => x.sub.endpoint.endsWith('/u2'));
    assert.equal(u1.length, 1);
    assert.equal(u2.length, 0);
    assert.match(u1[0].payload.url, /room=r1/);
    assert.match(u1[0].payload.title, /Squad/);
  });

  await test('digest counts only public and member-room posts', async () => {
    fakeWebPush._sent.length = 0;
    const state = {};
    const sb = makeFakeSupabase(state);
    const now = new Date('2026-01-03T12:00:00Z');
    const oldSeen = new Date('2026-01-01T00:00:00Z').getTime();
    await sb.from('push_subscriptions').insert({ user_id:'u1', endpoint:'https://fcm.googleapis.com/fcm/send/u1', p256dh:'p', auth:'a' });
    await sb.from('notification_prefs').insert({ user_id:'u1', messages:true, mentions:true, calls:true, digest:true, tz:'UTC', last_seen_at: oldSeen, ignored_digests:0, last_digest_at:null });
    await sb.from('room_members').insert({ room_id:'r1', user_id:'u1', role:'member' });
    // public post -> counts
    await sb.from('posts').insert({ id:'p1', author_id:'other', room_id:null, timestamp: Date.parse('2026-01-02T00:00:00Z'), deleted_at: null });
    // member room post -> counts
    await sb.from('posts').insert({ id:'p2', author_id:'other', room_id:'r1', timestamp: Date.parse('2026-01-02T00:00:00Z'), deleted_at: null });
    // other room post -> should NOT count
    await sb.from('posts').insert({ id:'p3', author_id:'other', room_id:'r2', timestamp: Date.parse('2026-01-02T00:00:00Z'), deleted_at: null });
    // own post -> should NOT count
    await sb.from('posts').insert({ id:'p4', author_id:'u1', room_id:null, timestamp: Date.parse('2026-01-02T00:00:00Z'), deleted_at: null });

    const events = [];
    const logEvent = async () => {};
    const r1 = await notify.runDigestOnce(sb, logEvent, now);
    assert.equal(r1.sent, 1);
    assert.equal(fakeWebPush._sent.length, 1);
    assert.match(fakeWebPush._sent[0].payload.body, /2 new messages/);
  });

  await test('muted room sends no message push; mentions break through when enabled', async () => {
    fakeWebPush._sent.length = 0;
    const state = {};
    const sb = makeFakeSupabase(state);
    const forever = alive.MUTE_FOREVER_UNTIL;
    const future = new Date(Date.now() + 3600_000).toISOString();
    const expired = '2020-01-01T00:00:00.000Z';
    await sb.from('profiles').insert({ id:'author', username:'alice' });
    await sb.from('profiles').insert({ id:'muted1', username:'bob' });
    await sb.from('profiles').insert({ id:'muted2', username:'carol' });
    await sb.from('profiles').insert({ id:'unmuted', username:'dave' });
    await sb.from('profiles').insert({ id:'expired', username:'eve' });
    for (const uid of ['muted1','muted2','unmuted','expired']) {
      await sb.from('push_subscriptions').insert({ user_id:uid, endpoint:'https://fcm.googleapis.com/fcm/send/'+uid, p256dh:'p', auth:'a' });
    }
    await sb.from('room_members').insert({ room_id:'r1', user_id:'author', role:'owner' });
    await sb.from('room_members').insert({ room_id:'r1', user_id:'muted1', role:'member', muted_until:forever });
    await sb.from('room_members').insert({ room_id:'r1', user_id:'muted2', role:'member', muted_until:future });
    await sb.from('room_members').insert({ room_id:'r1', user_id:'unmuted', role:'member' });
    await sb.from('room_members').insert({ room_id:'r1', user_id:'expired', role:'member', muted_until:expired });
    // muted2 has mentions off so even a mention must not break through
    await sb.from('notification_prefs').insert({ user_id:'muted2', messages:true, mentions:false, calls:true, digest:true, tz:'UTC' });
    const logEvent = async () => {};

    // plain message: only unmuted and expired-pretend-muted members get push
    await notify.notifyNewPost(sb, logEvent, { id:'p1', author_id:'author', text:'hello everyone', room_id:'r1' }, 'alice', { roomId:'r1', roomName:'Squad' });
    for (const uid of ['muted1','muted2','unmuted','expired']) await notify.flushQueue(sb, logEvent, uid);
    const pushed = fakeWebPush._sent.map(x => x.sub.endpoint.split('/').pop());
    assert.deepEqual(pushed.sort(), ['expired','unmuted']);

    // mention breaks through mute when mentions enabled (muted1), but not when off (muted2)
    fakeWebPush._sent.length = 0;
    await notify.notifyNewPost(sb, logEvent, { id:'p2', author_id:'author', text:'hey @bob and @carol', room_id:'r1' }, 'alice', { roomId:'r1', roomName:'Squad' });
    for (const uid of ['muted1','muted2','unmuted','expired']) await notify.flushQueue(sb, logEvent, uid);
    const mentionPushed = fakeWebPush._sent.filter(x => x.payload.type === 'mention').map(x => x.sub.endpoint.split('/').pop());
    assert.deepEqual(mentionPushed, ['muted1']);
    const msgPushed = fakeWebPush._sent.filter(x => x.payload.type === 'message').map(x => x.sub.endpoint.split('/').pop());
    assert.deepEqual(msgPushed.sort(), ['expired','unmuted']);
  });

})();
