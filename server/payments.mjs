import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export const item = Object.freeze({
  sku: 'moon_bay',
  title: 'Лунная бухта',
  description: 'Ночное оформление игровой доски и пляжа в обоих режимах.',
  vkPrice: 3,
  okPrice: 9
});

const md5 = (text) => createHash('md5').update(text, 'utf8').digest('hex');
const positiveId = (value) => typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value);
const equal = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const amountOf = (value) =>
  typeof value === 'string' && /^\d{1,9}(?:\.0{1,2})?$/.test(value) ? Number(value) : null;

class PaymentError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}
function reject(kind, message) {
  throw new PaymentError(kind, message);
}
export function fields(params) {
  const out = Object.create(null);
  for (const [k, v] of params) {
    if (Object.hasOwn(out, k)) reject('invalid', 'Duplicate parameter');
    out[k] = v;
  }
  return out;
}
function verifyCallback(p, secret) {
  if (!secret) reject('temporary', 'Payments are not configured');
  const canonical = Object.keys(p)
    .filter((k) => k !== 'sig')
    .sort()
    .map((k) => k + '=' + p[k])
    .join('');
  if (!equal(md5(canonical + secret), p.sig?.toLowerCase())) reject('signature', 'Invalid signature');
}

// Only identification fields from launch are accepted. No client-supplied ownership or price.
export function identify(params, config, now = Date.now()) {
  const p = fields(params);
  if (p.sign) {
    const ok = p.vk_client === 'ok';
    const appId = ok ? config.okLaunchId : config.vkId;
    const secret = ok ? config.okLaunchSecret : config.vkSecret;
    if (!secret || !appId || p.vk_app_id !== appId || !positiveId(p.vk_user_id)) return null;
    const seconds = Number(p.vk_ts),
      current = Math.floor(now / 1000);
    if (!Number.isSafeInteger(seconds) || seconds < current - 86400 || seconds > current + 300) return null;
    const signed = Object.keys(p)
      .filter((k) => k.startsWith('vk_'))
      .sort()
      .map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(p[k]))
      .join('&');
    const signature = createHmac('sha256', secret).update(signed).digest('base64url');
    if (!equal(signature, p.sign)) return null;
    return { platform: ok ? 'ok' : 'vk', uid: p.vk_user_id };
  }
  if (
    !config.okSecret ||
    !config.okId ||
    !positiveId(p.logged_user_id) ||
    !p.session_key ||
    !p.auth_sig ||
    (p.application_id && p.application_id !== config.okId)
  )
    return null;
  if (!equal(md5(p.logged_user_id + p.session_key + config.okSecret), p.auth_sig.toLowerCase())) return null;
  return { platform: 'ok', uid: p.logged_user_id };
}

export function readConfig(env) {
  let base = '';
  if (env.PUBLIC_BASE_URL) {
    const u = new URL(env.PUBLIC_BASE_URL);
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || u.pathname !== '/') {
      throw new Error('PUBLIC_BASE_URL must be the HTTPS origin serving the game');
    }
    base = u.origin;
  }
  return {
    publicBase: base,
    vkId: env.VK_APP_ID,
    vkSecret: env.VK_APP_SECRET,
    okId: env.OK_APP_ID,
    okSecret: env.OK_APP_SECRET,
    okKey: env.OK_APP_PUBLIC_KEY,
    okLaunchId: env.OK_LAUNCH_APP_ID || env.VK_APP_ID || env.OK_APP_ID,
    okLaunchSecret: env.OK_LAUNCH_SECRET || env.VK_APP_SECRET || env.OK_APP_SECRET,
    testUsers: new Set(
      (env.VK_TEST_USER_IDS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    ),
    okTestUsers: new Set(
      (env.OK_TEST_USER_IDS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    )
  };
}

export function openOrders(file) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=4000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY, platform TEXT NOT NULL, app TEXT NOT NULL, sandbox INTEGER NOT NULL,
      external_id TEXT NOT NULL, uid TEXT, sku TEXT, amount INTEGER,
      state TEXT NOT NULL CHECK(state IN ('paid', 'refunded')),
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(platform, app, sandbox, external_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS owned_item ON orders(platform, app, sandbox, uid, sku) WHERE state='paid';`);
  const get = db.prepare('SELECT * FROM orders WHERE platform=? AND app=? AND sandbox=? AND external_id=?');
  const owned = db.prepare(
    "SELECT id FROM orders WHERE platform=? AND app=? AND sandbox=? AND uid=? AND sku=? AND state='paid'"
  );
  const insert = db.prepare(
    'INSERT INTO orders(platform,app,sandbox,external_id,uid,sku,amount,state) VALUES(?,?,?,?,?,?,?,?)'
  );
  const refund = db.prepare("UPDATE orders SET state='refunded' WHERE id=?");
  function record({ platform, app, sandbox, order, uid, sku, amount, catalogPrice, refunded = false }) {
    // Serializes callbacks across processes. The receipt and the entitlement are the same row.
    db.exec('BEGIN IMMEDIATE');
    try {
      let existing = get.get(platform, app, sandbox, order);
      // OK signs a unique transaction ID but sends no test flag. A redelivery after
      // a tester changes roles still refers to the first receipt for this application.
      if (!existing && platform === 'ok') existing = get.get(platform, app, 1 - sandbox, order);
      let id;
      if (existing) {
        for (const [field, value] of Object.entries({ uid, sku, amount })) {
          if (existing[field] !== null && value !== null && value !== existing[field])
            reject('invalid', 'Order details changed');
        }
        if (!refunded && existing.state === 'refunded') reject('invalid', 'Order was already refunded');
        if (refunded && existing.state === 'paid') refund.run(existing.id);
        id = existing.id;
      } else {
        if (!refunded && amount !== catalogPrice) reject('invalid', 'Unexpected price');
        if (!refunded && owned.get(platform, app, sandbox, uid, sku))
          reject('owned', 'This item is already owned');
        id = Number(
          insert.run(platform, app, sandbox, order, uid, sku, amount, refunded ? 'refunded' : 'paid')
            .lastInsertRowid
        );
      }
      db.exec('COMMIT');
      return id;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return {
    record,
    owns: (platform, app, sandbox, uid) => !!owned.get(platform, app, sandbox, uid, item.sku),
    close: () => db.close()
  };
}

export function shopStatus(identity, config, store) {
  const { platform, uid } = identity,
    vk = platform === 'vk';
  const sandbox = (vk ? config.testUsers : config.okTestUsers).has(uid);
  const app = vk ? config.vkId : config.okId;
  const owned =
    !!app && (store.owns(platform, app, 0, uid) || (sandbox && store.owns(platform, app, 1, uid)));
  const price = vk ? item.vkPrice : item.okPrice;
  const enabled = vk ? !!(config.vkId && config.vkSecret) : !!(config.okId && config.okSecret);
  return {
    sku: item.sku,
    title: item.title,
    description: item.description,
    platform,
    price,
    owned,
    enabled,
    account: [platform, app, uid].join('-'),
    test: sandbox,
    ...(enabled && !vk
      ? {
          productHash: createHash('sha256').update([item.sku, price, config.okSecret].join(':')).digest('hex')
        }
      : {})
  };
}

function vkCallback(p, config, store) {
  verifyCallback(p, config.vkSecret);
  if (!config.vkId || p.app_id !== config.vkId) reject('invalid', 'Wrong application');
  const event = p.notification_type || '';
  const sandbox = event.endsWith('_test') ? 1 : 0;
  const type = sandbox ? event.slice(0, -5) : event;
  if (type === 'get_item') {
    if (p.item !== item.sku) reject('item', 'Unknown item');
    return {
      response: {
        item_id: item.sku,
        title: item.title,
        price: item.vkPrice,
        ...(config.publicBase ? { photo_url: config.publicBase + '/assets/moon-bay-item.jpg' } : {})
      }
    };
  }
  if (
    type !== 'order_status_change' ||
    !positiveId(p.order_id) ||
    !Number.isSafeInteger(Number(p.order_id))
  ) {
    reject('invalid', 'Invalid order notification');
  }
  const refunded = p.status === 'refunded';
  if (!refunded && p.status !== 'chargeable') reject('invalid', 'Unsupported order state');
  if (p.user_id !== undefined && !positiveId(p.user_id)) reject('invalid', 'Invalid payer');
  const sku = p.item ?? p.item_id;
  if ((!refunded || sku !== undefined) && sku !== item.sku) reject('item', 'Unknown item');
  const amount = amountOf(p.item_price);
  if ((!refunded || p.item_price !== undefined) && !(amount > 0)) reject('invalid', 'Invalid price');
  if (!refunded && p.item_discount && amountOf(p.item_discount) !== 0)
    reject('invalid', 'Unexpected discount');
  if ((!refunded || p.receiver_id !== undefined) && !positiveId(p.receiver_id))
    reject('invalid', 'Invalid recipient');
  const id = store.record({
    platform: 'vk',
    app: config.vkId,
    sandbox,
    order: p.order_id,
    uid: p.receiver_id || null,
    sku: sku ?? null,
    amount,
    catalogPrice: item.vkPrice,
    refunded
  });
  return { response: { order_id: Number(p.order_id), app_order_id: id } };
}

function okCallback(p, config, store) {
  verifyCallback(p, config.okSecret);
  if (!config.okId) reject('temporary', 'Payments are not configured');
  if (
    (p.method && p.method !== 'callbacks.payment') ||
    (p.application_id && p.application_id !== config.okId) ||
    (p.app_id && p.app_id !== config.okId) ||
    (p.application_key && config.okKey && p.application_key !== config.okKey)
  )
    reject('invalid', 'Wrong application or method');
  if (p.product_code !== item.sku) reject('item', 'Unknown product');
  const amount = amountOf(p.amount);
  if (!(amount > 0) || (p.currency && p.currency.toLowerCase() !== 'ok'))
    reject('invalid', 'Unexpected amount or currency');
  if (
    !positiveId(p.uid) ||
    !/^[^\s\x00-\x1f\x7f]{1,128}$/u.test(p.transaction_id || '') ||
    !p.transaction_time
  )
    reject('invalid', 'Invalid transaction');
  const sandbox = config.okTestUsers.has(p.uid) ? 1 : 0;
  store.record({
    platform: 'ok',
    app: config.okId,
    sandbox,
    order: p.transaction_id,
    uid: p.uid,
    sku: item.sku,
    amount,
    catalogPrice: item.okPrice
  });
  return true;
}

export function callback(platform, params, config, store) {
  try {
    const p = fields(params);
    const body = platform === 'vk' ? vkCallback(p, config, store) : okCallback(p, config, store);
    return { body, headers: {} };
  } catch (error) {
    const kind = error instanceof PaymentError ? error.kind : 'temporary';
    const message = error instanceof PaymentError ? error.message : 'Temporary database error';
    if (platform === 'vk') {
      const code = { signature: 10, invalid: 11, item: 20, owned: 21, temporary: 2 }[kind];
      return {
        body: { error: { error_code: code, error_msg: message, critical: kind !== 'temporary' } },
        headers: {}
      };
    }
    const code = kind === 'signature' ? 104 : kind === 'temporary' ? 2 : 1001;
    return {
      body: { error_code: code, error_msg: message, error_data: null },
      headers: { 'Invocation-error': String(code) }
    };
  }
}
