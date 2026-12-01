/* Rules shared by the two beach-bar puzzles. Cell indices run left-to-right, top-to-bottom. */
(() => {
  'use strict';
  const crew = [
    { id: 'captain', name: 'Капитан', line: 'Отдаёт честь пляжному зонту.' },
    { id: 'singer', name: 'Караокер', line: 'Поёт в пустой стакан на бис.' },
    { id: 'dancer', name: 'Танцор', line: 'Ловит ритм и равновесие.' },
    { id: 'sage', name: 'Философ', line: 'Пытается вспомнить, куда несёт свой дом.' },
    { id: 'sleepy', name: 'Соня', line: 'Засыпает между двумя зевками.' },
    { id: 'romantic', name: 'Романтик', line: 'Признаётся в любви кокосу.' }
  ];
  const levels = [
    {
      title: 'Разминка у бара',
      size: 6,
      types: [0, 1, 2, 3, 5],
      moves: 16,
      goal: 600,
      lanes: 5,
      groups: 8,
      trayTypes: [0, 1, 2, 5],
      window: 2
    },
    {
      title: 'Последний заказ',
      size: 7,
      types: [0, 1, 2, 3, 4, 5],
      moves: 14,
      goal: 1500,
      lanes: 6,
      groups: 12,
      trayTypes: [0, 1, 2, 3, 4, 5],
      window: 3
    },
    {
      title: 'Караоке на бис',
      size: 7, types: [0, 1, 2, 3, 5], moves: 14, guideOpening: true,
      orders: [{ guest: 1, count: 12 }],
      brief: 'Собери 12 Караокеров в линиях. Караокеры в каскадах тоже идут в зачёт.',
      lanes: 6, groups: 10, trayTypes: [0, 1, 2, 3, 5], window: 3
    },
    {
      title: 'Огни на палубе',
      size: 7, types: [0, 1, 2, 3, 5], moves: 12, guideOpening: true,
      lamps: [15, 17, 19, 29, 31, 33],
      brief: 'Зажги шесть фонарей, собирая ряды на отмеченных клетках. Линия из четырёх или длиннее зажигает и соседние фонари.',
      lanes: 6, groups: 12, trayTypes: [0, 1, 2, 4, 5], window: 3, seats: 6
    },
    {
      title: 'Дуэт на закате',
      size: 7, types: [0, 1, 2, 3, 4, 5], moves: 15,
      orders: [{ guest: 2, count: 9 }, { guest: 5, count: 9 }],
      brief: 'Собери девять Танцоров и девять Романтиков. Можно вести оба заказа одновременно.',
      lanes: 7, groups: 14, trayTypes: [0, 1, 2, 3, 4, 5], window: 3
    },
    {
      title: 'До рассвета',
      size: 7, types: [0, 1, 2, 3, 4, 5], moves: 15,
      orders: [{ guest: 4, count: 9 }], lamps: [9, 12, 24, 36, 39],
      brief: 'Собери девять Сонь и зажги пять фонарей. Если Соня попала в ряд на фонаре, один ход продвинет обе цели.',
      lanes: 7, groups: 16, trayTypes: [0, 1, 2, 3, 4, 5], window: 3, seats: 6
    }
  ];
  const trayCapacity = 7;
  const sample = (values, random) => values[Math.floor(random() * values.length)];
  function shuffled(values, random) {
    const out = values.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
  function neighbors(a, b, n) {
    return Number.isInteger(a) && Number.isInteger(b) && a >= 0 && b >= 0 && a < n * n && b < n * n &&
    Math.abs(Math.floor(a / n) - Math.floor(b / n)) + Math.abs(a % n - b % n) === 1;
  }
  function exchange(grid, a, b) {
    [grid[a], grid[b]] = [grid[b], grid[a]];
  }
  function matches(grid, n) {
    const hits = new Set();
    function scan(start, step) {
      let run = 1;
      for (let j = 1; j <= n; j++) {
        const last = start + (j - 1 ) *step;
        if (j < n && grid[last] >= 0 && grid[last] === grid[last + step]) {
          run++;
          continue;
        }
        if (run >= 3) for (let k = 0; k < run; k++) hits.add(last - k * step);
        run = 1;
      }
    }
    for (let i = 0; i < n; i++) {
      scan(i * n, 1);
      scan(i, n);
    }
    return [...hits];
  }
  function lineAt(grid, index, n) {
    const color = grid[index];
    const row = Math.floor(index / n), col = index % n;
    let horiz = 1, vert = 1;
    for (let c = col - 1; c >= 0 && grid[row * n + c] === color; c--) horiz++;
    for (let c = col + 1; c < n && grid[row * n + c] === color; c++) horiz++;
    for (let r = row - 1; r >= 0 && grid[r * n + col] === color; r--) vert++;
    for (let r = row + 1; r < n && grid[r * n + col] === color; r++) vert++;
    return horiz >= 3 || vert >= 3;
  }
  function isMove(grid, n, a, b) {
    if (!neighbors(a, b, n) || grid[a] === grid[b]) return false;
    exchange(grid, a, b);
    const ok = lineAt(grid, a, n) || lineAt(grid, b, n);
    exchange(grid, a, b);
    return ok;
  }
  function moves(grid, n) {
    const out = [];
    for (let i = 0; i < grid.length; i++) {
      if (i % n < n - 1 && isMove(grid, n, i, i + 1)) out.push([i, i + 1]);
      if (i < grid.length - n && isMove(grid, n, i, i + n)) out.push([i, i + n]);
    }
    return out;
  }
  function newGrid(level, random = Math.random) {
    const { size: n, types } = level;
    while (true) {
      const grid = [];
      for (let i = 0; i < n * n; i++) {
        const options = types.filter(t => !(i % n >= 2 && grid[i - 1] === t && grid[i - 2] === t) && !(i >= 2 * n && grid[i - n] === t && grid[i - 2 * n] === t));
        grid.push(sample(options, random));
      }
      const legal = moves(grid, n);
      if (!legal.length) continue;
      if (!level.guideOpening || legal.some(([a, b]) => {
        exchange(grid, a, b);
        const progress = advanceMission(level, newMission(level), grid, matches(grid, n));
        exchange(grid, a, b);
        return progress.lit.length || progress.caught.some(count => count > 0);
      })) return grid;
    }
  }
  function refill(grid, level, hits, random = Math.random) {
    const n = level.size, removed = new Set(hits), result = grid.slice(), fall = Array(grid.length).fill(0);
    for (let c = 0; c < n; c++) {
      let target = n - 1;
      for (let row = n - 1; row >= 0; row--) {
        const index = row * n + c;
        if (removed.has(index)) continue;
        const dest = target * n + c;
        result[dest] = grid[index];
        fall[dest] = target - row;
        target--;
      }
      const missing = target + 1;
      for (let row = target; row >= 0; row--) {
        result[row * n + c] = sample(level.types, random);
        fall[row * n + c] = missing;
      }
    }
    return { grid: result, fall };
  }
  function remix(grid, level, random = Math.random) {
    for (let i = 0; i < 160; i++) {
      const next = shuffled(grid, random);
      if (!matches(next, level.size).length && moves(next, level.size).length) return next;
    }
    return newGrid(level, random);
  }
  function points(count, chain) {
    return count * 20 * Math.min(chain, 4);
  }
  function newMission(level) {
    return { caught: (level.orders || []).map(() => 0), lit: [] };
  }
  function lampReach(grid, n, hits) {
    const reached = new Set(hits);
    for (const index of hits) {
      const row = Math.floor(index / n), col = index % n;
      for (const [dr, dc] of [[0, 1], [1, 0]]) {
        if ((dr ? row : col) > 0 && grid[index - dr * n - dc] === grid[index]) continue;
        const run = [];
        for (let r = row, c = col; r < n && c < n && grid[r * n + c] === grid[index]; r += dr, c += dc) {
          run.push(r * n + c);
        }
        if (run.length < 4) continue;
        for (const cell of run) {
          for (const adjacent of [cell - n, cell + n, cell - 1, cell + 1]) {
            if (neighbors(cell, adjacent, n)) reached.add(adjacent);
          }
        }
      }
    }
    return reached;
  }
  function advanceMission(level, mission, grid, hits) {
    const caught = (level.orders || []).map(({ guest, count }, i) => {
      const collected = hits.filter(cell => grid[cell] === guest).length;
      return Math.min(count, mission.caught[i] + collected);
    });
    const reached = level.lamps ? lampReach(grid, level.size, hits) : null;
    const lit = level.lamps ? level.lamps.filter(cell => mission.lit.includes(cell) || reached.has(cell)) : [];
    return { caught, lit };
  }
  function goalMet(level, score, mission) {
    if (level.goal) return score >= level.goal;
    return (level.orders || []).every((order, i) => mission.caught[i] >= order.count) &&
      mission.lit.length === (level.lamps?.length || 0);
  }
  // The caller has validated the swap. Each wave retains the board and objective progress for its animation.
  function resolveTurn(current, level, a, b, random = Math.random) {
    let grid = current.grid.slice(), score = current.score;
    let mission = current.mission || newMission(level);
    exchange(grid, a, b);
    const waves = [];
    let hits = matches(grid, level.size);
    while (hits.length) {
      const earned = points(hits.length, waves.length + 1);
      const before = mission;
      mission = advanceMission(level, before, grid, hits);
      const next = refill(grid, level, hits, random);
      waves.push({ grid, hits, next, earned, before, mission });
      score += earned;
      grid = next.grid;
      hits = matches(grid, level.size);
    }
    const left = current.moves - 1;
    const status = goalMet(level, score, mission) ? 'won' : left === 0 ? 'lost' : 'playing';
    const stuck = status === 'playing' && !moves(grid, level.size).length;
    if (stuck) grid = remix(grid, level, random);
    return { state: { grid, score, moves: left, mission, status }, waves, stuck };
  }
  function bestMove(state, level) {
    const mission = state.mission || newMission(level);
    let best = null, bestValue = -1;
    for (const pair of moves(state.grid, level.size)) {
      const [a, b] = pair;
      exchange(state.grid, a, b);
      const hits = matches(state.grid, level.size);
      const after = advanceMission(level, mission, state.grid, hits);
      exchange(state.grid, a, b);
      const guests = after.caught.reduce((sum, count, i) => sum + count - mission.caught[i], 0);
      const lamps = after.lit.length - mission.lit.length;
      // When no lamp can be lit yet, clear below it to bring new guests into that column.
      const unsettled = (level.lamps || []).filter(cell => !mission.lit.includes(cell) &&
        hits.some(hit => hit > cell && hit % level.size === cell % level.size)).length;
      const value = lamps * 32 + guests * 12 + hits.length + unsettled * 2;
      if (value > bestValue) {
        bestValue = value;
        best = pair;
      }
    }
    return best;
  }
  function newTray(level, random = Math.random) {
    const groups = shuffled(Array.from({ length: level.groups }, (_, i) => level.trayTypes[i % level.trayTypes.length]), random);
    const solution = [];
    // Deal a playable sequence, then split it into queues without changing that solution's order.
    const capacity = level.seats || trayCapacity;
    for (let i = 0; i < groups.length; i += level.window) {
      const batch = shuffled(groups.slice(i, i + level.window).flatMap(t => [t, t, t]), random);
      let held = [];
      while (batch.length) {
        // With at most three active kinds, five waiting guests always include a pair we can finish.
        const index = batch.findIndex(t => seat(held, t).tray.length < capacity);
        const [guest] = batch.splice(index, 1);
        held = seat(held, guest).tray;
        solution.push(guest);
      }
    }
    const piles = Array.from({ length: level.lanes }, () => []);
    const order = shuffled(solution.map((_, i) => i % level.lanes), random);
    solution.forEach((t, i) => piles[order[i]].push(t));
    return { piles, tray: [], cleared: 0, total: solution.length };
  }
  function seat(tray, t) {
    const next = tray.slice();
    const last = next.lastIndexOf(t);
    next.splice(last === -1 ? next.length : last + 1, 0, t);
    const triple = next.filter(x => x === t).length === 3;
    return { tray: triple ? next.filter(x => x !== t) : next, triple };
  }
  function take(state, lane, capacity = trayCapacity) {
    if (!state.piles[lane]?.length || state.tray.length >= capacity) return null;
    const t = state.piles[lane][0], result = seat(state.tray, t);
    state.piles[lane].shift();
    state.tray = result.tray;
    if (result.triple) state.cleared += 3;
    return { t, triple: result.triple };
  }
  function trayHint(state, capacity = trayCapacity) {
    // With fixed piles the remaining positions uniquely determine the contents of the tray modulo three.
    const piles = state.piles, seen = new Set();
    let examined = 0;
    function options(pos, tray) {
      return piles.map((pile, col) => ({ col, t: pile[pos[col]] })).filter(v => v.t !== undefined)
      .sort((a, b) => tray.filter(x => x === b.t).length - tray.filter(x => x === a.t).length);
    }
    function solve(pos, tray) {
      if (++examined > 22000) return false;
      const key = pos.join(',');
      if (seen.has(key)) return false;
      seen.add(key);
      const opts = options(pos, tray);
      if (!opts.length) return true;
      for (const { col, t } of opts) {
        const seated = seat(tray, t).tray;
        if (seated.length >= capacity) continue;
        pos[col]++;
        const ok = solve(pos, seated);
        pos[col]--;
        if (ok) return true;
      }
      return false;
    }
    const pos = piles.map(() => 0), available = options(pos, state.tray);
    for (const { col, t } of available) {
      const seated = seat(state.tray, t).tray;
      if (seated.length >= capacity) continue;
      pos[col]++;
      const ok = solve(pos, seated);
      pos[col]--;
      if (ok) return col;
    }
    return available.find(({ t }) => seat(state.tray, t).tray.length < capacity)?.col ?? available[0]?.col ?? -1;
  }
  const rules = {
    crew,
    levels,
    trayCapacity,
    neighbors,
    exchange,
    matches,
    isMove,
    moves,
    newGrid,
    refill,
    remix,
    points,
    newMission,
    advanceMission,
    goalMet,
    resolveTurn,
    bestMove,
    newTray,
    seat,
    take,
    trayHint
  };
  globalThis.TurtleRules = rules;
  if (typeof module !== 'undefined' && module.exports) module.exports = rules;
})();
