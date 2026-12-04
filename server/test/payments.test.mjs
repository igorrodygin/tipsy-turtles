import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { tmpdir } from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { callback, identify, item, openOrders, readConfig, shopStatus } from '../payments.mjs';
import { makeServer } from '../main.mjs';

const now = Math.floor(Date.now() / 1000);
const config = readConfig({
  VK_APP_ID: '111',
  VK_APP_SECRET: 'fixture-vk',
  OK_APP_ID: '222',
  OK_APP_SECRET: 'fixture-ok',
  OK_APP_PUBLIC_KEY: 'OKPUBLIC',
  PUBLIC_BASE_URL: 'https://game.example',
  VK_TEST_USER_IDS: '777',
  OK_TEST_USER_IDS: '999'
});
const digest = (alg, s) => createHash(alg).update(s).digest('hex');
function signed(values, key) {
  const pairs = Object.entries(values).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return new URLSearchParams({
    ...values,
    sig: digest('md5', pairs.map(([k, v]) => k + '=' + v).join('') + key)
  });
}
function vk(extra = {}) {
  return signed(
    {
      app_id: '111',
      user_id: '123',
      receiver_id: '456',
      order_id: '41',
      item: item.sku,
      item_id: item.sku,
      notification_type: 'order_status_change',
      status: 'chargeable',
      item_price: '3',
      ...extra
    },
    config.vkSecret
  );
}
function ok(extra = {}) {
  return signed(
    {
      application_key: 'OKPUBLIC',
      uid: '456',
      transaction_id: '41',
      transaction_time: '2026-12-01 10:05:02',
      product_code: item.sku,
      amount: '9',
      method: 'callbacks.payment',
      ...extra
    },
    config.okSecret
  );
}
function launch(extra = {}, secret = config.vkSecret) {
  const p = { vk_ts: String(now), vk_platform: 'desktop_web', vk_app_id: '111', vk_user_id: '456', ...extra };
  const canonical = Object.keys(p)
    .sort()
    .map((k) => k + '=' + encodeURIComponent(p[k]))
    .join('&');
  return new URLSearchParams({
    ...p,
    sign: createHmac('sha256', secret).update(canonical).digest('base64url')
  });
}
function legacyOK(uid = '456') {
  const key = 'ok-fixture-session';
  return new URLSearchParams({
    logged_user_id: uid,
    application_id: '222',
    session_key: key,
    auth_sig: digest('md5', uid + key + config.okSecret)
  });
}
function memory(t) {
  const store = openOrders(':memory:');
  t.after(() => store.close());
  return store;
}
const owns = (store, platform, uid = '456', cfg = config) => shopStatus({ platform, uid }, cfg, store).owned;
const send = (store, provider, params, cfg = config) => callback(provider, params, cfg, store);

test('signed launches identify the recipient on each platform; duplicates, wrong apps, expired and modified fields fail', () => {
  const encoded = launch({ vk_ref: 'соль & море+%', vk_access_token_settings: '' });
  assert.deepEqual(identify(encoded, config), { platform: 'vk', uid: '456' });
  assert.deepEqual(identify(launch({ vk_client: 'ok' }), config), { platform: 'ok', uid: '456' });
  assert.deepEqual(identify(legacyOK(), config), { platform: 'ok', uid: '456' });
  assert.equal(identify(launch({ vk_ts: String(now - 90000) }), config), null);
  assert.equal(identify(launch({ vk_app_id: '999' }), config), null);
  const q = launch();
  q.set('vk_user_id', '123');
  assert.equal(identify(q, config), null);
  const other = legacyOK();
  other.set('logged_user_id', '123');
  assert.equal(identify(other, config), null);
  const dup = launch();
  dup.append('vk_user_id', '123');
  assert.throws(() => identify(dup, config));
});

test('VK catalog returns the configured price, item, image and the same details in test mode', (t) => {
  const store = memory(t);
  for (const event of ['get_item', 'get_item_test']) {
    const result = send(store, 'vk', vk({ notification_type: event })).body.response;
    assert.deepEqual(result, {
      item_id: item.sku,
      title: 'Лунная бухта',
      price: 3,
      photo_url: 'https://game.example/assets/moon-bay-item.jpg'
    });
  }
  assert.equal(
    send(store, 'vk', vk({ notification_type: 'get_item', item: 'missing' })).body.error.error_code,
    20
  );
  assert.equal(owns(store, 'vk'), false);
});

test('VK duplicate delivery, second bill, recipient ownership and deterministic order receipt', (t) => {
  const store = memory(t);
  const charge = send(store, 'vk', vk()).body;
  assert.equal(charge.response.order_id, 41);
  assert.ok(charge.response.app_order_id > 0);
  assert.deepEqual(send(store, 'vk', vk()).body, charge);
  assert.equal(owns(store, 'vk'), true);
  assert.equal(owns(store, 'vk', '123'), false);
  assert.equal(send(store, 'vk', vk({ order_id: '42' })).body.error.critical, true);
  assert.equal(send(store, 'vk', vk({ receiver_id: '999' })).body.error.critical, true);
  assert.equal(owns(store, 'vk', '999'), false);
});

test('VK invalid signature, app, recipient, status, discount, price and product cannot grant', (t) => {
  const s = memory(t),
    bad = vk();
  bad.set('sig', '0'.repeat(32));
  assert.equal(send(s, 'vk', bad).body.error.error_code, 10);
  for (const diff of [
    { app_id: '222' },
    { receiver_id: '0' },
    { item_price: '2' },
    { item_discount: '2' },
    { item: 'bogus' },
    { item: '', item_id: 'bogus' },
    { status: 'unknown' },
    { order_id: 'bad' }
  ])
    assert.ok(send(s, 'vk', vk(diff)).body.error);
  const duplicate = vk();
  duplicate.append('receiver_id', '2');
  assert.ok(send(s, 'vk', duplicate).body.error);
  assert.equal(owns(s, 'vk'), false);
});

test('VK refunds are idempotent, handle out-of-order delivery and preserve a later purchase', (t) => {
  const s = memory(t);
  const refund = vk({ status: 'refunded' });
  const paid = send(s, 'vk', vk()).body;
  assert.deepEqual(send(s, 'vk', refund).body, paid);
  assert.equal(owns(s, 'vk'), false);
  assert.ok(send(s, 'vk', vk({ order_id: '42' })).body.response);
  assert.deepEqual(send(s, 'vk', refund).body, paid);
  assert.equal(owns(s, 'vk'), true);
  const before = signed(
    { app_id: '111', notification_type: 'order_status_change', status: 'refunded', order_id: '40' },
    config.vkSecret
  );
  assert.ok(send(s, 'vk', before).body.response);
  assert.ok(send(s, 'vk', vk({ order_id: '40', receiver_id: '900' })).body.error);
  assert.equal(owns(s, 'vk', '900'), false);
});

test('VK and OK use separate prices, IDs, applications and test partitions', (t) => {
  const s = memory(t);
  assert.ok(
    send(s, 'vk', vk({ notification_type: 'order_status_change_test', receiver_id: '777' })).body.response
  );
  assert.equal(owns(s, 'vk', '777'), true);
  assert.equal(s.owns('vk', '111', 0, '777'), false);
  assert.equal(owns(s, 'vk', '777', { ...config, testUsers: new Set() }), false);
  assert.ok(send(s, 'vk', vk()).body.response);
  assert.equal(owns(s, 'ok'), false);
  assert.equal(send(s, 'ok', ok()).body, true);
  assert.equal(owns(s, 'ok'), true);
  assert.equal(send(s, 'ok', ok({ uid: '999', transaction_id: 'ok-test-901' })).body, true);
  assert.equal(s.owns('ok', '222', 0, '999'), false);
  assert.equal(owns(s, 'ok', '999'), true);
  const formerTester = { ...config, okTestUsers: new Set() };
  assert.equal(send(s, 'ok', ok({ uid: '999', transaction_id: 'ok-test-901' }), formerTester).body, true);
  assert.equal(owns(s, 'ok', '999', formerTester), false);
  const second = { ...config, vkId: '112' };
  assert.equal(owns(s, 'vk', '456', second), false);
  assert.ok(send(s, 'vk', vk({ app_id: '112' }), second).body.response);
});

test('historical price is valid for redelivery or refund of the same receipt; new orders use the current price', (t) => {
  const s = memory(t);
  const oldId = s.record({
    platform: 'vk',
    app: '111',
    sandbox: 0,
    order: '60',
    uid: '456',
    sku: item.sku,
    amount: 2,
    catalogPrice: 2
  });
  const historical = vk({ order_id: '60', item_price: '2' });
  assert.equal(send(s, 'vk', historical).body.response.app_order_id, oldId);
  assert.ok(send(s, 'vk', vk({ order_id: '61', item_price: '2', receiver_id: '700' })).body.error);
  assert.ok(send(s, 'vk', vk({ order_id: '60', item_price: '3', status: 'refunded' })).body.error);
  assert.equal(
    send(s, 'vk', vk({ order_id: '60', item_price: '2', status: 'refunded' })).body.response.app_order_id,
    oldId
  );
  assert.equal(owns(s, 'vk'), false);
});

test('OK checksum, application, currency, price and opaque transaction ID; duplicate does not charge again', (t) => {
  const s = memory(t),
    first = ok({ transaction_id: '98765432109876543210-OK' });
  const hash = shopStatus({ platform: 'ok', uid: '456' }, config, s).productHash;
  assert.equal(hash, digest('sha256', 'moon_bay:9:' + config.okSecret));
  const bad = ok();
  bad.set('amount', '8');
  assert.deepEqual(send(s, 'ok', bad).headers, { 'Invocation-error': '104' });
  for (const diff of [
    { amount: '3' },
    { currency: 'RUB' },
    { product_code: 'wrong' },
    { application_key: 'other' },
    { app_id: '333' },
    { uid: '-4' },
    { transaction_time: '' },
    { method: 'callbacks.subscribe' }
  ]) {
    assert.equal(send(s, 'ok', ok(diff)).body.error_code, 1001);
  }
  assert.equal(owns(s, 'ok'), false);
  assert.equal(send(s, 'ok', first).body, true);
  assert.equal(send(s, 'ok', first).body, true);
  assert.equal(send(s, 'ok', ok({ transaction_id: 'new' })).body.error_code, 1001);
});

async function http(t, store, cfg = config) {
  const server = makeServer(cfg, store);
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}
test('parallel HTTP callbacks on two connections share one durable receipt; relaunch and restore after server restart', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'turtles-db-')),
    file = path.join(dir, 'orders.sqlite');
  t.after(() => rm(dir, { force: true, recursive: true }));
  const a = openOrders(file),
    b = openOrders(file),
    u = await http(t, a),
    v = await http(t, b);
  const events = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      fetch((i % 2 ? u : v) + '/api/payments/vk', { method: 'POST', body: vk() }).then((r) => r.json())
    )
  );
  assert.ok(events[0].response);
  for (const e of events) assert.deepEqual(e, events[0]);
  assert.equal(await (await fetch(u + '/api/payments/ok?' + ok())).json(), true);
  const before = await (await fetch(u + '/api/shop/state', { method: 'POST', body: launch() })).json();
  assert.equal(before.owned, true);
  a.close();
  b.close();
  const reopened = openOrders(file);
  try {
    assert.equal(owns(reopened, 'vk'), true);
    assert.equal(owns(reopened, 'ok'), true);
    assert.deepEqual(send(reopened, 'vk', vk()).body, events[0]);
  } finally {
    reopened.close();
  }
});

test('temporary SQLite write failure returns retryable errors and redelivery fulfills once', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'turtles-fail-')),
    file = path.join(dir, 'orders.sqlite');
  try {
    const s = openOrders(file),
      control = new DatabaseSync(file);
    try {
      control.exec(
        "CREATE TRIGGER test_write_fault BEFORE INSERT ON orders BEGIN SELECT RAISE(ABORT,'temporary test failure'); END"
      );
      assert.deepEqual(send(s, 'vk', vk()).body.error, {
        error_code: 2,
        error_msg: 'Temporary database error',
        critical: false
      });
      assert.equal(send(s, 'ok', ok()).headers['Invocation-error'], '2');
      assert.equal(owns(s, 'vk'), false);
      assert.equal(owns(s, 'ok'), false);
      control.exec('DROP TRIGGER test_write_fault');
      assert.ok(send(s, 'vk', vk()).body.response);
      assert.equal(send(s, 'ok', ok()).body, true);
    } finally {
      s.close();
      control.close();
    }
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});

test('HTTP methods, OK JSON/Invocation-error, private files and unauthenticated state', async (t) => {
  const s = memory(t),
    u = await http(t, s);
  assert.equal((await fetch(u + '/api/payments/vk')).status, 405);
  assert.equal((await fetch(u + '/api/payments/ok', { method: 'POST', body: ok() })).status, 405);
  const invalid = ok();
  invalid.set('sig', 'invalid');
  const response = await fetch(u + '/api/payments/ok?' + invalid);
  assert.match(response.headers.get('content-type'), /application\/json/);
  assert.equal(response.headers.get('invocation-error'), '104');
  assert.equal((await response.json()).error_code, 104);
  const denied = await fetch(u + '/api/shop/state', {
    method: 'POST',
    body: new URLSearchParams({ uid: '456' })
  });
  assert.equal(denied.status, 401);
  for (const p of ['/.env', '/server/main.mjs', '/data/orders.sqlite', '/server/test/payments.test.mjs'])
    assert.equal((await fetch(u + p)).status, 404);
  for (const p of ['/', '/shop.js', '/assets/moon-bay.webp', '/assets/moon-bay-item.jpg'])
    assert.equal((await fetch(u + p)).status, 200);
});
