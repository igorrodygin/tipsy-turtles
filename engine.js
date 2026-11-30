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
      if (moves(grid, n).length) return grid;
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
  function newTray(level, random = Math.random) {
    const groups = shuffled(Array.from({ length: level.groups }, (_, i) => level.trayTypes[i % level.trayTypes.length]), random);
    const solution = [];
    // Interleave at most three triples at once. Even in the worst order the certified path uses seven seats.
    for (let i = 0; i < groups.length; i += level.window) {
      const batch = groups.slice(i, i + level.window).flatMap(t => [t, t, t]);
      solution.push(...shuffled(batch, random));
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
  function take(state, lane) {
    if (!state.piles[lane]?.length || state.tray.length >= trayCapacity) return null;
    const t = state.piles[lane][0], result = seat(state.tray, t);
    state.piles[lane].shift();
    state.tray = result.tray;
    if (result.triple) state.cleared += 3;
    return { t, triple: result.triple };
  }
  function trayHint(state) {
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
        if (seated.length >= trayCapacity) continue;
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
      if (seated.length >= trayCapacity) continue;
      pos[col]++;
      const ok = solve(pos, seated);
      pos[col]--;
      if (ok) return col;
    }
    return available[0]?.col ?? -1;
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
    newTray,
    seat,
    take,
    trayHint
  };
  globalThis.TurtleRules = rules;
  if (typeof module !== 'undefined' && module.exports) module.exports = rules;
})();
