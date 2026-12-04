(() => {
  'use strict';
  const R = window.TurtleRules;
  const $ = id => document.getElementById(id);
  const board = $('board'), panel = document.querySelector('.play-area'), dialog = $('dialog');
  const prefix = 'turtles.beach.v1.';
  const modeNames = { classic: 'Три в ряд', tray: 'За стойкой' };
  const modeIntro = {
    classic: 'Меняй соседних черепашек местами и собирай по три одинаковых в ряд.',
    tray: 'Зови черепашек из первого ряда к стойке. Три одинаковых гостя вместе уедут домой.'
  };
  const quirks = ['✦', '♪', '♫', '?', 'z', '♥'];
  const descriptions = [
    'Капитан в белой фуражке отдаёт честь',
    'Караокер в соломенной шляпе поёт в стакан',
    'Танцор в гавайской рубашке ловит равновесие',
    'Философ в круглых очках задумался',
    'Соня в жёлтом колпаке засыпает на ходу',
    'Романтик в очках-сердечках обнимает кокос'
  ];
  function read(key) {
    try {
      return JSON.parse(localStorage.getItem(prefix + key));
    } catch{
      return null;
    }
  }
  function write(key, value) {
    try {
      localStorage.setItem(prefix + key, JSON.stringify(value));
    } catch{
    /* The game also works without storage. */
    }
  }
  const oldPrefs = read('settings') || {};
  const prefs = {
    mode: oldPrefs.mode === 'tray' ? 'tray' : 'classic',
    level: Number.isInteger(oldPrefs.level) && R.levels[oldPrefs.level] ? oldPrefs.level : 0,
    sound: oldPrefs.sound !== false,
    guest: Number.isInteger(oldPrefs.guest) && oldPrefs.guest >= 0 && oldPrefs.guest < 6 ? oldPrefs.guest : 0
  };
  let state, busy = false, epoch = 0, selected = -1, focusCell = 0, pointer = null, eatClickUntil = 0, toastTimer = 0, toneContext = null, dialogKind = '';
  let hiddenByVK = false, adOnScreen = false, ads = null, finishedHere = false;
  const shop = window.createTurtleShop();
  const activeTones = new Set();
  connectVK();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const beat = ms => new Promise(resolve => setTimeout(resolve, reduced.matches ? 0 : ms));
  const icon = (name, cls='') => `<svg class="ico ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const face = t => 'assets/face-' + R.crew[t].id + '.webp';
  const level = () => R.levels[prefs.level];
  const classic = () => prefs.mode === 'classic';
  const activeKey = () => prefs.mode + '-' + prefs.level;
  const capacity = (attempt = state) => (level().seats || R.trayCapacity) + (attempt?.rewardUsed === true ? 1 : 0);
  const fmt = n => n.toLocaleString('ru-RU');
  function save() {
    write(activeKey(), state);
    if (state.status === 'won') write('won-' + activeKey(), true);
    write('settings', prefs);
  }
  function freshState() {
    const conf = level();
    return classic() ? { grid: R.newGrid(conf), score: 0, moves: conf.moves, mission: R.newMission(conf), status: 'playing' } : { ...R.newTray(conf), status: 'playing' };
  }
  function validMission(mission, cfg) {
    if (!mission) return !!cfg.goal;
    const orders = cfg.orders || [], lamps = cfg.lamps || [];
    return Array.isArray(mission.caught) && mission.caught.length === orders.length &&
      mission.caught.every((n, i) => Number.isInteger(n) && n >= 0 && n <= orders[i].count) &&
      Array.isArray(mission.lit) && mission.lit.every(i => lamps.includes(i)) &&
      new Set(mission.lit).size === mission.lit.length;
  }
  function valid(saved) {
    if (!saved || !['playing', 'won', 'lost'].includes(saved.status) ||
        (saved.rewardUsed !== undefined && typeof saved.rewardUsed !== 'boolean')) return false;
    const cfg = level(), integers = list => list.every(Number.isInteger);
    if (classic()) {
      if (!Array.isArray(saved.grid) || saved.grid.length !== cfg.size ** 2 || !saved.grid.every(x => cfg.types.includes(x)) || !integers([saved.score, saved.moves]) || saved.score < 0 || saved.moves < 0 || saved.moves > cfg.moves || R.matches(saved.grid, cfg.size).length) return false;
      if (!validMission(saved.mission, cfg)) return false;
      const met = R.goalMet(cfg, saved.score, saved.mission || R.newMission(cfg));
      if (saved.status === 'won') return met;
      if (saved.status === 'lost') return !met && saved.moves === 0;
      return !met && saved.moves > 0 && R.moves(saved.grid, cfg.size).length > 0;
    }
    const seats = capacity(saved);
    if (!Array.isArray(saved.piles) || saved.piles.length !== cfg.lanes || !Array.isArray(saved.tray) || saved.tray.length > seats || !integers([saved.total, saved.cleared]) || saved.total !== cfg.groups * 3 || saved.cleared < 0 || saved.cleared % 3 !== 0) return false;
    if (!saved.piles.every(p => Array.isArray(p) && p.length <= Math.ceil(saved.total / cfg.lanes))) return false;
    const left = saved.piles.flat();
    if (![...left, ...saved.tray].every(t => cfg.trayTypes.includes(t)) || left.length + saved.tray.length + saved.cleared !== saved.total) return false;
    if (saved.status === 'won') return saved.cleared === saved.total;
    if (saved.status === 'lost') return saved.tray.length === seats;
    return left.length > 0 && saved.tray.length < seats;
  }
  function syncSound() {
    const el = $('sound');
    el.setAttribute('aria-pressed', String(prefs.sound));
    el.title = prefs.sound ? 'Выключить звук' : 'Включить звук';
    el.querySelector('use').setAttribute('href', prefs.sound ? '#i-sound' : '#i-mute');
  }
  function connectVK() {
    const bridge = window.vkBridge;
    if (!bridge) return;
    const hasLaunchParams = new URLSearchParams(location.search).has('vk_platform');
    const hasNativeTransport = typeof window.ReactNativeWebView?.postMessage === 'function';
    if (!bridge.isEmbedded() && !hasLaunchParams && !hasNativeTransport) return;

    // Subscribe before init: a client can send its initial configuration immediately.
    bridge.subscribe(({ detail }) => {
      if (!detail) return;
      switch (detail.type) {
        case 'VKWebAppBannerAdClosedByUser':
          ads?.bannerClosed();
          break;
        case 'VKWebAppUpdateConfig':
        case 'VKWebAppUpdateInsets':
          applyVKInsets(detail.data?.insets);
          break;
        case 'VKWebAppViewHide':
          hiddenByVK = true;
          stopNotes();
          break;
        case 'VKWebAppViewRestore':
          hiddenByVK = false;
          shop.resume();
          break;
      }
    });

    // The board can render while VK acknowledges initialization.
    bridge.send('VKWebAppInit').then(() => {
      if (!(hasLaunchParams || hasNativeTransport || bridge.isWebView())) return;
      shop.setBridge(bridge);
      ads = window.createTurtleAds(bridge, {
        visible: () => !hiddenByVK && !document.hidden,
        onFullscreen: active => {
          adOnScreen = active;
          if (active) stopNotes();
        }
      });
      ads.setMenu(dialog.open && dialogKind === 'levels');
      prepareResultAds();
    }).catch(error => {
      console.warn('VKWebAppInit: ошибка инициализации', error?.error_data?.error_code ?? '');
    });
  }
  function applyVKInsets(insets) {
    if (!insets) return;
    for (const side of ['top', 'right', 'bottom', 'left']) {
      const pixels = insets[side];
      if (Number.isFinite(pixels) && pixels >= 0) {
        document.documentElement.style.setProperty(`--vk-inset-${side}`, `${pixels}px`);
      }
    }
  }
  function canPlaySound() {
    return prefs.sound && !hiddenByVK && !adOnScreen && !document.hidden;
  }
  function stopNotes() {
    for (const oscillator of activeTones) oscillator.stop();
    activeTones.clear();
  }
  function unlockSound() {
    if (!canPlaySound()) return;
    try {
      if (!toneContext) toneContext = new (window.AudioContext || window.webkitAudioContext)();
      if (toneContext.state === 'suspended') toneContext.resume().catch (() => {
      });
    } catch {
    /* Optional audio. */
    }
  }
  function playNotes(notes, volume=.045, space=.075) {
    if (!canPlaySound() || !toneContext || toneContext.state !== 'running') return;
    const ctx = toneContext;
    notes.forEach((hz, i) => {
      const t = ctx.currentTime + i * space, osc = ctx.createOscillator(), g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(hz, t);
      g.gain.setValueAtTime(.001, t);
      g.gain.exponentialRampToValueAtTime(volume, t + .009);
      g.gain.exponentialRampToValueAtTime(.001, t + .19);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + .2);
      activeTones.add(osc);
      osc.onended = () => {
        activeTones.delete(osc);
        osc.disconnect();
        g.disconnect();
      };
    });
  }
  document.addEventListener('pointerdown', unlockSound, { passive: true });
  document.addEventListener('keydown', unlockSound);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopNotes();
  });
  $('sound').addEventListener('click', () => {
    prefs.sound = !prefs.sound;
    syncSound();
    write('settings', prefs);
    if (prefs.sound) {
      unlockSound();
      playNotes([440, 660]);
    } else {
      stopNotes();
    }
  });
  function say(msg) {
    $('announce').textContent = msg;
  }
  function notify(msg) {
    clearTimeout(toastTimer);
    $('toast').textContent = msg;
    $('toast').classList.add('show');
    say(msg);
    toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2450);
  }
  function clearToast() {
    clearTimeout(toastTimer);
    $('toast').classList.remove('show');
  }
  function burst(msg) {
    const b = $('burst');
    b.classList.remove('pop');
    b.textContent = msg;
    void b.offsetWidth;
    b.classList.add('pop');
  }
  function gallery(index, animate=false) {
    prefs.guest = (index + R.crew.length ) %R.crew.length;
    const h = R.crew[prefs.guest], img = $('guest-art');
    img.src = 'assets/' + h.id + '.webp';
    img.alt = descriptions[prefs.guest];
    $('parasol').hidden = prefs.guest !== 0;
    img.classList.remove('enter');
    if (animate) {
      void img.offsetWidth;
      img.classList.add('enter');
    }
    $('guest-name').textContent = h.name;
    $('guest-quote').textContent = h.line;
    $('guest-index').textContent = String(prefs.guest + 1).padStart(2, '0') + ' / 06';
    write('settings', prefs);
  }
  $('guest-prev').addEventListener('click', () => gallery(prefs.guest - 1, true));
  $('guest-next').addEventListener('click', () => gallery(prefs.guest + 1, true));
  function setBusy(value) {
    busy = value;
    board.setAttribute('aria-busy', String(value));
    $('hint').disabled = value || state.status !== 'playing';
  }
  function objectives(cfg, mission) {
    const rows = (cfg.orders || []).map(({ guest, count }, i) => ({
      name: R.crew[guest].name, count: mission.caught[i], target: count,
      picture: `<img src="${face(guest)}" alt="">`
    }));
    if (cfg.lamps) rows.push({ name: 'Фонари', count: mission.lit.length, target: cfg.lamps.length, picture: icon('lamp') });
    return rows;
  }
  function updateStats(visibleScore, visibleMission) {
    const ln = level(), isClassic = classic(), mission = visibleMission || state.mission;
    const rows = isClassic && !ln.goal ? objectives(ln, mission) : [];
    const score = rows.length ? rows.reduce((sum, row) => sum + row.count, 0) : isClassic ? (visibleScore ?? state.score) : state.cleared / 3;
    const goal = rows.length ? rows.reduce((sum, row) => sum + row.target, 0) : isClassic ? ln.goal : ln.groups;
    $('level-name').textContent = ln.title;
    $('level-number').textContent = `Уровень ${prefs.level + 1} / ${R.levels.length}`;
    $('stat-label').textContent = isClassic ? 'Ходы' : 'Места';
    $('stat').textContent = isClassic ? state.moves : capacity() - state.tray.length;
    $('stat-icon').setAttribute('href', isClassic ? '#i-swap' : '#i-tray');
    document.querySelector('.moves-badge').classList.toggle('low', isClassic ? state.moves <= 3 : capacity() - state.tray.length <= 2);
    $('ordinary-goal').hidden = !!rows.length;
    $('mission-goals').hidden = !rows.length;
    $('mission-goals').innerHTML = rows.map(row => `<span class="mission-item${row.count === row.target ? ' done' : ''}">${row.picture}<span>${row.name}</span><b>${row.count} / ${row.target}</b>${row.count === row.target ? icon('check') : ''}</span>`).join('');
    $('goal-label').textContent = isClassic ? 'Очки' : 'Собрано троек';
    $('goal-icon').setAttribute('href', isClassic ? '#i-star' : '#i-flag');
    $('score').textContent = fmt(score);
    $('goal').textContent = fmt(goal);
    $('progress').setAttribute('aria-valuemax', goal);
    $('progress').setAttribute('aria-valuenow', Math.min(score, goal));
    $('progress').setAttribute('aria-valuetext', rows.length ? rows.map(r => `${r.name}: ${r.count} из ${r.target}`).join(', ') : `${fmt(score)} из ${fmt(goal)}`);
    $('progress').querySelector('i').style.width = Math.min(100, 100 * score / goal) + '%';
    $('waiting').hidden = isClassic;
    panel.classList.toggle('tray-mode', !isClassic);
    $('mode-name').textContent = modeNames[prefs.mode];
    $('mode-glyph').setAttribute('href', isClassic ? '#i-grid' : '#i-tray');
    $('intro').textContent = isClassic ? (ln.brief || modeIntro.classic) :
      state.rewardUsed ? 'У стойки открыто дополнительное место до конца этой попытки.' :
      ln.seats ? 'За одним местом бронь. Собирай гостей по трое, пока у стойки есть свободные места.' : modeIntro.tray;
    if (!isClassic) renderSeats();
  }
  function renderSeats() {
    $('tray-count').textContent = `${state.tray.length} / ${capacity()}`;
    const seatCount = Math.max(R.trayCapacity, capacity());
    $('seats').style.setProperty('--seat-count', seatCount);
    $('seats').innerHTML = Array.from({ length: seatCount }, (_, i) => {
      if (i >= capacity()) return `<div class="seat reserved" role="listitem" aria-label="Место забронировано">${icon('lock')}</div>`;
      const t = state.tray[i];
      return t === undefined ? '<div class="seat" role="listitem" aria-label="Свободно"></div>' : `<div class="seat occupied t${t}" role="listitem" aria-label="${R.crew[t].name}"><img src="${face(t)}" alt=""></div>`;
    }).join('');
  }
  function tile(t, i, n, front=true, lane=-1, fall=0, lamp=false) {
    if (t === undefined) return '<div class="empty-cell" aria-hidden="true"></div>';
    const img = `<img src="${face(t)}" alt="" draggable="false">`;
    if (!front) return `<div class="tile buried t${t}" data-buried="true" aria-hidden="true">${img}</div>`;
    const row = Math.floor(i / n) + 1, col = i % n + 1, isSelected = selected === i;
    const aria = classic() ? `${R.crew[t].name}, ряд ${row}, столбец ${col}${lamp ? ', фонарь' : ''}` : `${R.crew[t].name}, очередь ${col}`;
    return `<button type="button" class="tile t${t}${isSelected ? ' selected' : ''}${fall ? ' dropping' : ''}${lamp ? ' with-lamp' : ''}" ${fall ? `style="--fall:-${fall * 105}%"` : ''} tabindex="${i === focusCell ? 0 : -1}" data-index="${i}" data-lane="${lane}" data-type="${t}" data-quirk="${quirks[t]}" aria-label="${aria}"${classic() ? ` aria-pressed="${isSelected}"` : ''}>${img}${lamp ? `<span class="lamp-mark">${icon('lamp')}</span>` : ''}</button>`;
  }
  function renderBoard(grid=null, fall=[], mission=state.mission) {
    const cfg = level(), n = classic() ? cfg.size : cfg.lanes;
    board.style.setProperty('--n', n);
    if (classic()) board.innerHTML = (grid || state.grid).map((t, i) =>
      tile(t, i, n, true, -1, fall[i], cfg.lamps?.includes(i) && !mission.lit.includes(i))).join('');
    else {
      const lowest = (n - 1 ) *n;
      if (!state.piles[focusCell % n]?.length || focusCell < lowest) {
        const col = state.piles.findIndex(p => p.length);
        focusCell = col >= 0 ? lowest + col : 0;
      }
      const cells = [];
      for (let row = 0; row < n; row++) for (let col = 0; col < n; col++) {
        const depth = n - 1 - row;
        cells.push(tile(state.piles[col][depth], row * n + col, n, depth === 0, col));
      }
      board.innerHTML = cells.join('');
    }
  }
  const elementAt = i => board.querySelector(`[data-index="${i}"]`);
  function restoreFocus(wasBoard) {
    if (wasBoard && !dialog.open && (document.activeElement === document.body || board.contains(document.activeElement)))elementAt(focusCell)?.focus({ preventScroll: true });
  }
  function choose(i) {
    const before = elementAt(selected);
    before?.classList.remove('selected');
    before?.setAttribute('aria-pressed', 'false');
    selected = i;
    const after = elementAt(i);
    after?.classList.add('selected');
    after?.setAttribute('aria-pressed', 'true');
  }
  function clearHints() {
    board.querySelectorAll('.hinted').forEach(el => el.classList.remove('hinted'));
  }
  function start(mode, index, { fresh=false, replayFinished=false }={}) {
    epoch++;
    finishedHere = false;
    ads?.setMenu(false);
    pointer = null;
    selected = -1;
    focusCell = 0;
    clearToast();
    $('burst').classList.remove('pop');
    if (dialog.open) dialog.close();
    dialogKind = '';
    dialog.classList.remove('end-dialog');
    prefs.mode = mode;
    prefs.level = index;
    const saved = read(activeKey());
    if (saved?.status === 'won') write('won-' + activeKey(), true);
    state = !fresh && valid(saved) && !(replayFinished && saved.status !== 'playing') ? saved : freshState();
    if (classic() && !state.mission) state.mission = R.newMission(level());
    updateStats();
    renderBoard();
    setBusy(false);
    save();
    if (state.status !== 'playing') endDialog();
  }
  function motion(el, keyframes, duration) {
    if (!el || reduced.matches || !el.animate) return Promise.resolve();
    return el.animate(keyframes, { duration, easing: 'cubic-bezier(.32,.02,.35,1)', fill: 'none' }).finished.catch (() => {
    });
  }
  function slide(a, b, ok) {
    const A = elementAt(a), B = elementAt(b);
    if (!A || !B)return Promise.resolve();
    const ra = A.getBoundingClientRect(), rb = B.getBoundingClientRect(), dx = rb.left - ra.left, dy = rb.top - ra.top;
    A.style.zIndex = '4';
    B.style.zIndex = '3';
    function frames(x, y) {
      const start = { transform: 'translate(0,0)' }, end = { transform: `translate(${x}px,${y}px)` };
      return ok ? [start, end] : [start, { ...end, offset:.43 }, { ...end, offset:.58 }, start];
    }
    return Promise.all([motion(A, frames(dx, dy), ok ? 160 : 320), motion(B, frames(-dx, -dy), ok ? 160 : 320)]).then(() => {
      A.style.zIndex = '';
      B.style.zIndex = '';
    });
  }
  async function swap(a, b) {
    if (busy || !classic() || state.status !== 'playing' || !R.neighbors(a, b, level().size))return;
    const turn = epoch, wasBoard = board.contains(document.activeElement), conf = level(), ok = R.isMove(state.grid, conf.size, a, b);
    clearToast();
    clearHints();
    choose(-1);
    focusCell = b;
    setBusy(true);
    if (!ok) {
      playNotes([177, 144], .026);
      await slide(a, b, false);
      if (turn !== epoch)return;
      setBusy(false);
      notify('Ряд не собрался. Ход сохранён.');
      restoreFocus(wasBoard);
      return;
    }
    const startScore = state.score;
    const result = R.resolveTurn(state, conf, a, b), { waves, stuck } = result;
    state = { ...state, ...result.state };
    save();
    updateStats(startScore, waves[0].before);
    playNotes([320], .024);
    await slide(a, b, true);
    if (turn !== epoch)return;
    let shown = startScore;
    for (let w = 0; w < waves.length; w++) {
      const wave = waves[w];
      renderBoard(wave.grid, [], wave.before);
      wave.hits.forEach(i => elementAt(i)?.classList.add('matched'));
      const newLights = wave.mission.lit.filter(cell => !wave.before.lit.includes(cell));
      newLights.forEach(i => elementAt(i)?.classList.add('lighting'));
      burst(newLights.length ? `Фонари +${newLights.length}` : (w ? `Каскад ×${Math.min(w + 1, 4)}  ` : '') + `+${wave.earned}`);
      playNotes([440 + w * 62, 554 + w * 80, 660 + w * 94], .042, .048);
      shown += wave.earned;
      updateStats(shown, wave.mission);
      await beat(230);
      if (turn !== epoch)return;
      renderBoard(wave.next.grid, wave.next.fall, wave.mission);
      await beat(295);
      if (turn !== epoch)return;
    }
    renderBoard();
    updateStats();
    setBusy(false);
    restoreFocus(wasBoard);
    if (state.status !== 'playing') {
      finishedHere = true;
      endDialog();
      return;
    }
    if (stuck) notify('Ходов больше не было. Черепашки поменялись местами.');
    else say(`${$('progress').getAttribute('aria-valuetext')}. Осталось ходов: ${state.moves}.`);
  }
  async function takeFromLane(lane, index) {
    if (busy || classic() || state.status !== 'playing' || !state.piles[lane]?.length)return;
    const turn = epoch, wasBoard = board.contains(document.activeElement);
    clearToast();
    clearHints();
    setBusy(true);
    focusCell = index;
    const el = elementAt(index), chip = el?.querySelector('img'), from = chip?.getBoundingClientRect();
    const before = state.tray.slice();
    const { t, triple } = R.take(state, lane, capacity());
    state.status = state.cleared === state.total ? 'won' : state.tray.length === capacity() ? 'lost' : 'playing';
    save();
    const last = before.lastIndexOf(t), target = Math.min(last < 0 ? before.length : last + 1, capacity() - 1), seat = $('seats').children[target];
    if (chip && from && seat) {
      const to = seat.getBoundingClientRect();
      const ghost = chip.cloneNode();
      ghost.className = 'flying-guest';
      Object.assign(ghost.style, { position: 'fixed', left: from.left + 'px', top: from.top + 'px', width: from.width + 'px', height: from.height + 'px', zIndex: 12, pointerEvents: 'none' });
      document.body.append(ghost);
      chip.style.visibility = 'hidden';
      playNotes([360], .025);
      await motion(ghost, [
        { transform: 'translate(0,0) rotate(-5deg)' },
        {
          transform: `translate(${to.left + (to.width - from.width ) /2 - from.left}px,${to.top + (to.height - from.height ) /2 - from.top}px) scale(.7) rotate(8deg)`
        }
      ], 225);
      ghost.remove();
    }
    if (turn !== epoch)return;
    renderBoard();
    updateStats();
    setBusy(false);
    restoreFocus(wasBoard);
    if (triple) {
      burst('Тройка!');
      playNotes([440, 554, 740]);
      say('Тройка уехала! Места освободились.');
    } else say(`У стойки ${state.tray.length} из ${capacity()}.`);
    if (state.status !== 'playing') {
      finishedHere = true;
      endDialog();
    }
  }
  function tap(el) {
    if (!el || busy || state.status !== 'playing')return;
    const i = Number(el.dataset.index);
    focusCell = i;
    clearHints();
    clearToast();
    if (!classic()) {
      takeFromLane(Number(el.dataset.lane), i);
      return;
    }
    if (i === selected) {
      choose(-1);
      return;
    }
    if (selected >= 0 && R.neighbors(selected, i, level().size)) {
      swap(selected, i);
      return;
    }
    choose(i);
    playNotes([345], .018);
  }
  board.addEventListener('click', e => {
    if (e.detail !== 0 && Date.now() < eatClickUntil)return;
    if (e.target.closest('[data-buried]') && !busy) {
      notify('Сначала позови гостя из нижнего ряда.');
      return;
    }
    tap(e.target.closest('button.tile'));
  });
  board.addEventListener('pointerdown', e => {
    const el = e.target.closest('button.tile');
    if (!el || !classic() || busy || !e.isPrimary || e.button !== 0)return;
    pointer = { i: Number(el.dataset.index), x: e.clientX, y: e.clientY, id: e.pointerId };
  });
  window.addEventListener('pointerup', e => {
    if (!pointer || pointer.id !== e.pointerId)return;
    const p = pointer;
    pointer = null;
    const dx = e.clientX - p.x, dy = e.clientY - p.y, n = level().size;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < Math.max(13, board.clientWidth / n * .22))return;
    eatClickUntil = Date.now() + 280;
    const b = p.i + (Math.abs(dx) > Math.abs(dy) ? Math.sign(dx) : Math.sign(dy) * n);
    if (R.neighbors(p.i, b, n))swap(p.i, b);
  });
  window.addEventListener('pointercancel', () => {
    pointer = null;
  });
  board.addEventListener('focusin', e => {
    const el = e.target.closest('button.tile');
    if (!el)return;
    const old = board.querySelector('[tabindex="0"]');
    if (old && old !== el)old.tabIndex = -1;
    el.tabIndex = 0;
    focusCell = Number(el.dataset.index);
  });
  board.addEventListener('keydown', e => {
    const el = e.target.closest('button.tile');
    if (!el)return;
    if (e.key === 'Escape') {
      choose(-1);
      clearHints();
      return;
    }
    if (!e.key.startsWith('Arrow'))return;
    e.preventDefault();
    if (busy)return;
    const n = classic() ? level().size : level().lanes, i = Number(el.dataset.index), delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -n, ArrowDown: n }[e.key];
    if (!delta)return;
    let next = i + delta;
    if (!R.neighbors(i, next, n))return;
    if (!classic() && Math.abs(delta) === 1) {
      while (!elementAt(next) && next >= 0 && next < n * n && Math.floor(i / n) === Math.floor(next / n))next += delta;
    }
    if (Math.abs(delta) === 1 && Math.floor(i / n) !== Math.floor(next / n))return;
    elementAt(next)?.focus({ preventScroll: true });
  });
  $('hint').addEventListener('click', () => {
    if (busy || state.status !== 'playing')return;
    clearHints();
    choose(-1);
    if (classic()) {
      const best = R.bestMove(state, level());
      if (best) {
        best.forEach(i => elementAt(i)?.classList.add('hinted'));
        notify('Поменяй подсвеченных соседей местами.');
      }
    } else {
      const lane = R.trayHint(state, capacity());
      if (lane >= 0) {
        board.querySelector(`[data-lane="${lane}"]`)?.classList.add('hinted');
        notify('Позови подсвеченную черепашку к стойке.');
      }
    }
  });
  function show(kind, content) {
    dialogKind = kind;
    ads?.setMenu(kind === 'levels');
    dialog.classList.toggle('end-dialog', kind === 'result');
    $('dialog-body').innerHTML = content;
    if (!dialog.open)dialog.showModal();
    const target = kind === 'result' ? dialog.querySelector('.dialog-main') : dialog.querySelector('.choice.active') || $('dialog-close');
    target?.focus({ preventScroll: true });
  }
  function kicker(ic, txt) {
    return `<div class="dialog-kicker">${icon(ic)}${txt}</div>`;
  }
  function button(action, label, main=true) {
    return `<button type="button" class="${main ? 'dialog-main' : 'dialog-alt'}" data-action="${action}">${label}</button>`;
  }
  function howTo() {
    const rules = classic() ? [
      'Нажми на двух соседей или смахни черепашку в сторону соседа.',
      'Собери линию из трёх или больше одинаковых героев по горизонтали или вертикали. Обмен без совпадения вернётся обратно и сохранит ход.',
      'Каждая черепашка приносит 20 очков. Если после падения фишек собирается новая линия, она приносит вдвое больше очков. Следующий каскад даёт множитель ×3, дальше действует ×4.'
    ] : [
      'Нажми на доступную черепашку в нижнем ряду любой очереди. Следующий гость сразу подойдёт ближе.',
      'Три одинаковых героя у стойки уезжают домой и освобождают три места.',
      `Отправь домой всех. Доступно мест: ${capacity()}. Если они закончатся раньше, чем соберётся тройка, смена закончится.`
    ];
    if (classic() && level().brief) rules.push(level().brief);
    const sampleTile = `<span class="sample-tile t0"><img src="${face(0)}" alt=""></span>`;
    show('help', kicker('help', modeNames[prefs.mode]) + '<h2 id="dialog-title">Как играть</h2><div class="help-triple" aria-hidden="true">' + sampleTile.repeat(3) + '</div><ol class="help-list">' + rules.map(x => `<li>${x}</li>`).join('') + '</ol>' + button('close', 'Понятно'));
  }
  function modesDialog() {
    show('modes', kicker('grid', 'Правила игры') + '<h2 id="dialog-title">Режим игры</h2><div class="choices">' + Object.entries(modeNames).map(([mode, name]) => `<button class="choice ${mode === prefs.mode ? 'active' : ''}" data-action="mode" data-value="${mode}"><span class="choice-title">${icon(mode === 'classic' ? 'swap' : 'tray')}${name}</span><span class="choice-desc">${mode === 'classic' ? 'Меняй соседей местами и собирай линии.' : 'Выбирай гостей из очередей и собирай тройки у стойки.'}</span></button>`).join('') + '</div>');
  }
  function levelsDialog() {
    const cards = R.levels.map((cfg, i) => {
      const key = prefs.mode + '-' + i;
      const won = read('won-' + key) || read(key)?.status === 'won';
      const targets = cfg.goal ? fmt(cfg.goal) + ' очков' :
        objectives(cfg, R.newMission(cfg)).map(o => o.name + ' ×' + o.target).join(' · ');
      const desc = classic() ? `${targets} · Ходы: ${cfg.moves}` : `Тройки: ${cfg.groups} · Очереди: ${cfg.lanes} · Места: ${cfg.seats || R.trayCapacity}`;
      return `<button class="choice ${i === prefs.level ? 'active' : ''}" data-action="level" data-value="${i}"${i === prefs.level ? ' aria-current="true"' : ''}><span class="choice-tag">Уровень ${i + 1}${won ? ' · Пройден' : ''}</span><span class="choice-title">${cfg.title}</span><span class="choice-desc">${desc}</span></button>`;
    });
    show('levels', kicker('flag', modeNames[prefs.mode]) + '<h2 id="dialog-title">Выбери уровень</h2><div class="choices level-choices">' + cards.join('') + '</div>');
  }
  function restartDialog() {
    show('restart', kicker('reset', level().title) + '<h2 id="dialog-title">Сыграть заново?</h2><p>Черепашки займут новые места. Текущая попытка начнётся сначала.</p>' + button('fresh', 'Начать заново') + button('close', 'Продолжить игру', false));
  }
  function endDialog() {
    const won = state.status === 'won', next = won && prefs.level < R.levels.length - 1;
    const title = won ? (next ? 'Уровень пройден!' : 'Рассвет в бухте!') : (classic() ? 'Ходы закончились' : 'Стойка заполнена');
    let message, score;
    if (!classic()) {
      message = 'Все свободные места заняты. Попробуй раньше освободить пару, позвав третьего гостя.';
      score = `Тройки: ${state.cleared / 3} / ${level().groups}`;
    } else if (level().goal) {
      message = `До цели осталось ${fmt(Math.max(0, level().goal - state.score))} очков.`;
      score = `${fmt(state.score)} / ${fmt(level().goal)} очков`;
    } else {
      const rows = objectives(level(), state.mission);
      message = 'Осталось собрать: ' + rows.filter(r => r.count < r.target).map(r => r.name + ' ×' + (r.target - r.count)).join(', ') + '.';
      score = rows.map(r => r.name + ' ' + r.count + '/' + r.target).join(' · ');
    }
    if (won) message = next ? `Впереди «${R.levels[prefs.level + 1].title}».` : 'Последние гости разошлись, и над бухтой встаёт солнце. Смена окончена!';
    const adControls = '<div id="result-ads">' +
      '<button type="button" class="dialog-alt reward-button" data-action="reward" hidden>' +
      (classic() ? 'Посмотреть рекламу и получить 3 хода' : 'Посмотреть рекламу и открыть ещё одно место') + '</button>' +
      '<p class="ad-status" role="status"></p>' +
      '<button type="button" class="dialog-alt" data-action="skip-wait" hidden>Продолжить без ожидания</button></div>';
    show('result', `<img class="result-art" src="${face(won ? (next ? 0 : 2) : 4)}" alt="">` + kicker(won ? 'star' : 'flag', `Уровень ${prefs.level + 1} / ${R.levels.length}`) + `<h2 id="dialog-title">${title}</h2><p>${message}</p><div class="result-score">${icon('star')}${score}</div>` + button(next ? 'next' : 'fresh', next ? 'Следующий уровень' : won ? 'Сыграть ещё раз' : 'Попробовать ещё') + adControls + button('levels', 'Выбрать уровень', false));
    prepareResultAds();
    if (won && finishedHere) shop.inviteAfterWin($('dialog-body'));
    playNotes(won ? [440, 554, 660, 880] : [330, 293, 220], .04, .1);
  }
  async function prepareResultAds() {
    const slot = $('result-ads');
    if (!ads || !slot || !dialog.open || dialogKind !== 'result' || slot.dataset.checked) return;
    slot.dataset.checked = 'true';
    if (state.status === 'lost' && !state.rewardUsed && await ads.available('reward') && slot.isConnected) {
      slot.querySelector('[data-action="reward"]').hidden = false;
    }
    if (finishedHere && slot.isConnected && await ads.available('interstitial') && slot.isConnected) {
      slot.dataset.interstitial = 'ready';
    }
  }
  async function rewardAttempt() {
    const slot = $('result-ads');
    if (!ads || !slot || state.status !== 'lost' || state.rewardUsed) return;
    const offer = slot.querySelector('[data-action="reward"]'), status = slot.querySelector('.ad-status');
    if (offer.disabled || offer.hidden) return;
    const attempt = state, turn = epoch;
    offer.disabled = true;
    slot.dataset.interstitial = 'used';
    status.textContent = 'Открываем рекламу…';
    // Recheck on tap. Stock can change while the result dialog is open.
    const ready = await ads.available('reward');
    if (turn !== epoch || attempt !== state || !slot.isConnected) return;
    const completed = ready && await ads.present('reward');
    if (turn !== epoch || attempt !== state || !slot.isConnected || state.status !== 'lost') return;
    if (!completed) {
      offer.hidden = true;
      status.textContent = ready ? 'VK не подтвердил просмотр. Можно начать новую попытку.' : 'Реклама сейчас недоступна. Можно начать новую попытку.';
      if (ready && await ads.available('reward') && turn === epoch && slot.isConnected && dialog.open && dialogKind === 'result') {
        offer.disabled = false;
        offer.hidden = false;
        status.textContent = 'VK не подтвердил просмотр. Можно повторить или начать новую попытку.';
      }
      return;
    }
    state.rewardUsed = true;
    state.status = 'playing';
    if (classic()) {
      state.moves = 3;
      if (!R.moves(state.grid, level().size).length) state.grid = R.remix(state.grid, level());
    }
    const message = classic() ? 'Ещё 3 хода. Продолжаем!' : 'Дополнительное место открыто до конца попытки.';
    // Persist the bonus and the claim together before returning control to the board.
    finishedHere = false;
    save();
    dismiss();
    updateStats();
    renderBoard();
    setBusy(false);
    const activeTile = classic() ? elementAt(focusCell) : board.querySelector('[data-lane]');
    activeTile?.focus({ preventScroll: true });
    notify(message);
  }
  function leaveResult(action) {
    ads?.abandon();
    if (action === 'levels') levelsDialog();
    else if (action === 'next') start(prefs.mode, prefs.level + 1, { replayFinished: true });
    else start(prefs.mode, prefs.level, { fresh: true });
  }
  function finishRound(action) {
    const slot = $('result-ads');
    if (!ads || slot?.dataset.interstitial !== 'ready' || slot.querySelector('[data-action="reward"]').disabled) {
      leaveResult(action);
      return;
    }
    slot.dataset.interstitial = 'used';
    const buttons = dialog.querySelectorAll('[data-action]:not([data-action="skip-wait"])');
    buttons.forEach(b => { b.disabled = true; });
    slot.querySelector('.ad-status').textContent = 'Открываем рекламу…';
    const fallback = slot.querySelector('[data-action="skip-wait"]');
    const waiting = setTimeout(() => { fallback.hidden = false; }, 1500);
    const proceed = () => {
      clearTimeout(waiting);
      if (slot.isConnected && dialogKind === 'result') leaveResult(action);
    };
    fallback.addEventListener('click', proceed, { once: true });
    ads.present('interstitial').then(proceed);
  }
  function dismiss() {
    ads?.setMenu(false);
    dialogKind = '';
    dialog.close();
    if (state.status !== 'playing')endDialog();
  }
  $('dialog-close').addEventListener('click', dismiss);
  dialog.addEventListener('cancel', e => {
    e.preventDefault();
    if (dialogKind !== 'result')dismiss();
  });
  dialog.addEventListener('click', e => {
    if (e.target === dialog) {
      const r = dialog.getBoundingClientRect();
      if ((e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom ) &&dialogKind !== 'result')dismiss();
      return;
    }
    const el = e.target.closest('[data-action]');
    if (!el || el.disabled || el.hidden)return;
    const act = el.dataset.action;
    if (act === 'reward') {
      rewardAttempt();
      return;
    }
    if (dialogKind === 'result' && ['fresh', 'next', 'levels'].includes(act)) {
      finishRound(act);
      return;
    }
    if (act === 'close') {
      dismiss();
      return;
    }
    if (act === 'mode') {
      start(el.dataset.value, prefs.level, { replayFinished: true });
      return;
    }
    if (act === 'level') {
      start(prefs.mode, Number(el.dataset.value), { replayFinished: true });
      return;
    }
    if (act === 'fresh')start(prefs.mode, prefs.level, { fresh: true });
  });
  $('help').addEventListener('click', howTo);
  $('mode-button').addEventListener('click', modesDialog);
  $('level-button').addEventListener('click', levelsDialog);
  $('restart').addEventListener('click', restartDialog);
  syncSound();
  gallery(prefs.guest);
  start(prefs.mode, prefs.level);
})();
