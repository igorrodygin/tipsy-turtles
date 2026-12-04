(() => {
  'use strict';
  const id = (key) => document.getElementById(key);
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  function read(key) {
    try {
      return localStorage.getItem('turtles.shop.' + key);
    } catch {
      return null;
    }
  }
  function write(key, value) {
    try {
      if (value === null) localStorage.removeItem('turtles.shop.' + key);
      else localStorage.setItem('turtles.shop.' + key, value);
    } catch {
      /* Server ownership remains authoritative. */
    }
  }
  function timeout(promise, ms) {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Timeout')), ms);
      })
    ]).finally(() => clearTimeout(timer));
  }

  function launchInfo() {
    const query = new URLSearchParams(location.search),
      auth = new URLSearchParams();
    if (query.has('sign') && query.has('vk_user_id')) {
      for (const [key, value] of query) if (key === 'sign' || key.startsWith('vk_')) auth.append(key, value);
    } else if (query.has('auth_sig') && query.has('session_key') && query.has('logged_user_id')) {
      for (const key of ['auth_sig', 'session_key', 'logged_user_id', 'application_id']) {
        for (const value of query.getAll(key)) auth.append(key, value);
      }
    }
    return {
      query,
      auth,
      embedded: (auth.has('sign') || auth.has('auth_sig')) && /^https?:$/.test(location.protocol)
    };
  }

  // FAPI is used on OK launches that supply its connection parameters. Its script is
  // requested only after the server authenticates that OK user.
  function okTransport(query) {
    let initialising;
    const rawServer = query.get('api_server'),
      connection = query.get('apiconnection');
    if (!rawServer || !connection) return null;
    let server;
    try {
      server = new URL(rawServer);
    } catch {
      return null;
    }
    if (
      !['http:', 'https:'].includes(server.protocol) ||
      server.username ||
      server.password ||
      !(
        server.hostname === 'ok.ru' ||
        server.hostname.endsWith('.ok.ru') ||
        server.hostname === 'odnoklassniki.ru' ||
        server.hostname.endsWith('.odnoklassniki.ru')
      )
    )
      return null;
    server.protocol = 'https:';
    function prepare() {
      if (initialising) return initialising;
      initialising = timeout(
        new Promise((resolve, reject) => {
          function init() {
            if (!window.FAPI?.init || !window.FAPI?.UI?.showPayment) return reject(Error('FAPI unavailable'));
            try {
              window.FAPI.init(
                server.href,
                connection,
                () => resolve(true),
                () => reject(Error('FAPI init failed'))
              );
            } catch (e) {
              reject(e);
            }
          }
          if (window.FAPI) {
            init();
            return;
          }
          const script = document.createElement('script');
          script.src = 'https://api.ok.ru/js/fapi5.js';
          script.referrerPolicy = 'no-referrer';
          script.onload = init;
          script.onerror = () => {
            script.remove();
            reject(Error('FAPI unavailable'));
          };
          document.head.append(script);
        }),
        6000
      ).catch(() => {
        initialising = null;
        return false;
      });
      return initialising;
    }
    function show(product) {
      return new Promise((resolve, reject) => {
        const previous = window.API_callback;
        const handler = (method, status, data) => {
          if (method !== 'showPayment') {
            if (typeof previous === 'function') previous(method, status, data);
            return;
          }
          if (window.API_callback === handler) window.API_callback = previous;
          if (status === 'ok') resolve('success');
          else if (status === 'cancel' || data === 'cancel') resolve('cancel');
          else resolve('fail');
        };
        window.API_callback = handler;
        try {
          window.FAPI.UI.showPayment(
            product.title,
            product.description,
            product.sku,
            product.price,
            null,
            null,
            'ok',
            'true',
            JSON.stringify({ 'popLayer.payment.productHash': product.productHash })
          );
        } catch (error) {
          window.API_callback = previous;
          reject(error);
        }
      });
    }
    return { prepare, show };
  }

  window.createTurtleShop = function () {
    const dialog = id('shop-dialog'),
      launch = launchInfo(),
      legacy = okTransport(launch.query);
    const buy = id('shop-buy'),
      equip = id('shop-equip'),
      refreshButton = id('shop-refresh');
    const sample = dialog.querySelector('.shop-postcard');
    let bridge = null,
      product = null,
      transport = null,
      currentRead = null,
      discovering = null;
    let selected = 'day',
      preview = 'moon',
      pending = false,
      opening = false,
      message = '',
      pollId = 0,
      formAttempt = 0;
    const accountKey = (kind) => product.account + (product.test ? '.test.' : '.live.') + kind;

    function theme() {
      document.documentElement.dataset.bay = dialog.open ? preview : product?.owned ? selected : 'day';
    }
    function render() {
      theme();
      if (!dialog.open) return;
      const moon = preview === 'moon';
      sample.dataset.sample = preview;
      sample.setAttribute(
        'aria-label',
        moon
          ? 'Лунная бухта, месяц над светящимися волнами и фонари бара'
          : 'Закат, солнце над морем и пальмы'
      );
      for (const b of dialog.querySelectorAll('[data-theme-pick]'))
        b.setAttribute('aria-pressed', String(b.dataset.themePick === preview));
      id('shop-detail').textContent = moon
        ? 'Лунная дорожка на воде, янтарные фонари и ночная доска в обоих режимах.'
        : 'Тёплый закат и зелёная доска. Это оформление доступно всем.';
      buy.hidden = !moon || !product?.enabled || product.owned || !transport || pending || opening;
      if (!buy.hidden) {
        const votes = { one: 'голос', few: 'голоса', many: 'голосов', other: 'голоса' };
        const unit =
          product.platform === 'vk' ? votes[new Intl.PluralRules('ru').select(product.price)] : 'ОК';
        buy.textContent = 'Купить навсегда · ' + product.price + ' ' + unit;
      }
      equip.hidden = moon && !product?.owned;
      equip.textContent = selected === preview ? 'Оставить это оформление' : 'Выбрать оформление';
      const canCheck = launch.embedded && !product?.owned;
      refreshButton.hidden = !moon || !canCheck || !(pending || (!transport && !discovering && !currentRead));
      id('shop-reset').hidden = !moon || !pending || opening || !product;
      let status = '';
      if (moon) {
        if (product?.owned) status = 'Оформление куплено на этом аккаунте.';
        else if (pending)
          status = 'Проверяем оплату. Повторно платить не нужно. Можно закрыть это окно и играть.';
        else if (opening) status = 'Проверяем покупку перед открытием оплаты…';
        else if (message) status = message;
        else if (!launch.embedded)
          status = 'Это примерка. Покупка доступна при запуске из VK или Одноклассников.';
        else if (transport && product?.enabled)
          status = 'Одна покупка для всех шести уровней на этом аккаунте.';
        else if (currentRead || discovering) status = 'Проверяем доступность покупки…';
        else status = 'Оплата сейчас недоступна. Можно примерить оформление и продолжить игру.';
      }
      id('shop-status').textContent = status;
    }
    function rememberPending(value) {
      pending = value;
      if (product) write(accountKey('pending'), value ? 'yes' : null);
    }
    function applyProduct(next) {
      if (
        !next ||
        next.sku !== 'moon_bay' ||
        !['vk', 'ok'].includes(next.platform) ||
        typeof next.owned !== 'boolean' ||
        typeof next.enabled !== 'boolean' ||
        !Number.isSafeInteger(next.price) ||
        next.price < 1 ||
        typeof next.account !== 'string'
      )
        throw Error('Unexpected catalog');
      const sameAccount = product?.account === next.account && product?.test === next.test;
      product = next;
      if (!sameAccount) pending = read(accountKey('pending')) === 'yes';
      if (product.owned) {
        selected = read(accountKey('choice')) === 'day' ? 'day' : 'moon';
        if (pending) {
          selected = 'moon';
          write(accountKey('choice'), 'moon');
        }
        rememberPending(false);
        opening = false;
        pollId++;
      } else selected = 'day';
      message = '';
    }
    function sync() {
      if (!launch.embedded) return Promise.resolve(false);
      if (currentRead) return currentRead;
      const abort = new AbortController(),
        deadline = setTimeout(() => abort.abort(), 5000);
      currentRead = (async () => {
        const response = await fetch('/api/shop/state', {
          method: 'POST',
          body: launch.auth,
          cache: 'no-store',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          signal: abort.signal
        });
        if (!response.ok) throw Error('Shop unavailable');
        applyProduct(await response.json());
        return true;
      })()
        .catch(() => {
          message =
            'Не удалось проверить покупку. Попробуй ещё раз или открой игру заново из своей платформы.';
          return false;
        })
        .finally(() => {
          clearTimeout(deadline);
          currentRead = null;
          render();
        });
      render();
      return currentRead;
    }
    async function discover() {
      if (!product || !product.enabled || product.owned || transport) return;
      if (discovering) return discovering;
      discovering = (async () => {
        if (product.platform === 'ok' && legacy && (await legacy.prepare())) {
          transport = legacy;
          return;
        }
        if (!bridge || !(await timeout(bridge.supportsAsync('VKWebAppShowOrderBox'), 2500))) return;
        transport = {
          show: async (p) =>
            (await bridge.send('VKWebAppShowOrderBox', { type: 'item', item: p.sku }))?.status
        };
      })()
        .catch(() => {})
        .finally(() => {
          discovering = null;
          render();
        });
      render();
      return discovering;
    }
    function followPayment() {
      const id = ++pollId;
      (async () => {
        for (const ms of [0, 700, 1500, 3000, 6000, 12000]) {
          if (ms) await wait(ms);
          if (id !== pollId || !pending) return;
          await sync();
        }
        render();
      })();
    }
    async function check() {
      await sync();
      if (dialog.open) await discover();
    }
    async function purchase() {
      if (opening || pending || !transport || !product?.enabled || product.owned || preview !== 'moon')
        return;
      opening = true;
      const attempt = ++formAttempt;
      // One more ownership check before showing a form, e.g. after purchase on another device.
      render();
      if (!(await sync()) || product.owned || !product.enabled || !dialog.open || preview !== 'moon') {
        opening = false;
        render();
        return;
      }
      rememberPending(true);
      message = '';
      render();
      const guard = setTimeout(() => {
        if (attempt === formAttempt && pending) {
          opening = false;
          render();
        }
      }, 12000);
      followPayment();
      let result;
      try {
        result = await transport.show(product);
      } catch (error) {
        // User denial is definitive. A transport failure can also follow a successful charge.
        result = error?.error_data?.error_code === 4 ? 'cancel' : 'unknown';
      } finally {
        clearTimeout(guard);
      }
      if (attempt !== formAttempt) return;
      opening = false;
      if (result === 'cancel' || result === 'fail') {
        pollId++;
        rememberPending(false);
        await sync();
        if (!product.owned)
          message = result === 'cancel' ? 'Покупка отменена.' : 'Платформа не завершила покупку.';
      } else if (pending) {
        followPayment();
      }
      render();
    }
    function open() {
      preview = product?.owned ? selected : 'moon';
      if (!dialog.open) dialog.showModal();
      render();
      check();
      id('shop-close').focus({ preventScroll: true });
    }
    function close() {
      dialog.close();
      theme();
    }
    function select() {
      if (preview === 'moon' && !product?.owned) return;
      selected = preview;
      if (product) write(accountKey('choice'), selected);
      close();
    }
    id('shop-open').addEventListener('click', open);
    id('shop-close').addEventListener('click', close);
    dialog.addEventListener('close', theme);
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      close();
    });
    dialog.querySelector('.theme-picker').addEventListener('click', (e) => {
      const button = e.target.closest('[data-theme-pick]');
      if (button) {
        preview = button.dataset.themePick;
        render();
      }
    });
    buy.addEventListener('click', purchase);
    equip.addEventListener('click', select);
    refreshButton.addEventListener('click', check);
    id('shop-reset').addEventListener('click', async () => {
      if (!pending || opening) return;
      if (!(await sync()) || product.owned) return;
      formAttempt++;
      pollId++;
      rememberPending(false);
      message = '';
      render();
    });
    function resume() {
      if (launch.embedded && !document.hidden) {
        check();
        if (pending) followPayment();
      }
    }
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', resume);
    if (launch.embedded)
      sync().then(() => {
        if (pending) followPayment();
      });
    let invited = !!read('invited');
    return {
      resume,
      setBridge(value) {
        bridge = value;
        if (dialog.open && launch.embedded) check();
      },
      inviteAfterWin(container) {
        if (invited || product?.owned) return;
        invited = true;
        write('invited', '1');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'dialog-alt shop-invitation';
        button.dataset.action = 'theme-shop';
        button.textContent = 'Примерить «Лунную бухту»';
        button.addEventListener('click', open);
        container.append(button);
      }
    };
  };
})();
