export const DEFAULT_SCORE_LIMIT = 100;
export const CHARACTER_COUNT = 12;
export const COLOR_CHAR_OFFSET = 100;
export const RARE_COLOR_CHANCE = 0.01;

// 6 masculinos (0, 2, 4, 6, 8, 9) e 6 femininos (1, 3, 5, 7, 10, 11)
export const CHARACTER_GENDERS = ['M', 'F', 'M', 'F', 'M', 'F', 'M', 'F', 'M', 'M', 'F', 'F'];

export function isColoredCharIdx(colorIdx) {
  return (
    Number.isInteger(colorIdx) &&
    colorIdx >= COLOR_CHAR_OFFSET &&
    colorIdx < COLOR_CHAR_OFFSET + CHARACTER_COUNT
  );
}

export function getBaseCharIndex(colorIdx) {
  if (isColoredCharIdx(colorIdx)) {
    return colorIdx - COLOR_CHAR_OFFSET;
  }
  const safe = Number.isInteger(colorIdx) ? colorIdx : 0;
  return Math.abs(safe) % CHARACTER_COUNT;
}

export function getCharacterGender(colorIdx) {
  return CHARACTER_GENDERS[getBaseCharIndex(colorIdx)] || 'M';
}

export function getCharacterIndicesByGender(gender = null) {
  const result = [];
  for (let i = 0; i < CHARACTER_COUNT; i += 1) {
    if (!gender || CHARACTER_GENDERS[i] === gender) {
      result.push(i);
    }
  }
  return result;
}

export function getAvailableCharacterIds(otherColorIndices = [], gender = null) {
  const pool = getCharacterIndicesByGender(gender);
  const usedByOthers = new Set(otherColorIndices.map((n) => getBaseCharIndex(Number(n))));
  const unused = pool.filter((id) => !usedByOthers.has(id));
  return {
    pool,
    usedByOthers,
    unused,
    hasOverflow: unused.length === 0
  };
}

export function canSelectCharacterBase(baseId, otherColorIndices = [], gender = null) {
  const { pool, usedByOthers, hasOverflow } = getAvailableCharacterIds(otherColorIndices, gender);
  if (!pool.includes(baseId)) return false;
  return hasOverflow || !usedByOthers.has(baseId);
}

function pickFromCandidates(candidates, rng = Math.random) {
  const pick = Math.floor(rng() * candidates.length);
  return candidates[Math.min(candidates.length - 1, Math.max(0, pick))];
}

function pickLeastUsedFromPool(pool, otherColorIndices = [], avoidBaseIdx = null, rng = Math.random) {
  const counts = new Map();
  pool.forEach((id) => counts.set(id, 0));
  otherColorIndices.forEach((raw) => {
    const base = getBaseCharIndex(Number(raw));
    if (counts.has(base)) counts.set(base, counts.get(base) + 1);
  });

  let minCount = Infinity;
  counts.forEach((c) => {
    if (c < minCount) minCount = c;
  });

  let candidates = pool.filter((id) => counts.get(id) === minCount);
  if (avoidBaseIdx !== null && candidates.length > 1) {
    const filtered = candidates.filter((id) => id !== avoidBaseIdx);
    if (filtered.length > 0) candidates = filtered;
  }
  return pickFromCandidates(candidates, rng);
}

export function pickBlueCharacterIndex(excludeIndices = [], optionsOrRng = {}) {
  const opts = typeof optionsOrRng === 'function' ? { rng: optionsOrRng } : (optionsOrRng || {});
  const { gender = null, avoidBaseIdx = null, rng = Math.random } = opts;

  const { pool, unused, hasOverflow } = getAvailableCharacterIds(excludeIndices, gender);
  if (!hasOverflow) {
    let candidates = unused;
    if (avoidBaseIdx !== null && candidates.length > 1) {
      const filtered = candidates.filter((id) => id !== avoidBaseIdx);
      if (filtered.length > 0) candidates = filtered;
    }
    return pickFromCandidates(candidates, rng);
  }
  return pickLeastUsedFromPool(pool, excludeIndices, avoidBaseIdx, rng);
}

export function rollNextCharacterIndex({
  currentColorIdx = 0,
  otherColorIndices = [],
  isWinner = false,
  gender = null,
  forceRare = false,
  rng = Math.random
} = {}) {
  const currentIsRare = isColoredCharIdx(currentColorIdx);
  const currentBase = getBaseCharIndex(currentColorIdx);
  const { pool, unused, hasOverflow } = getAvailableCharacterIds(otherColorIndices, gender);

  if (isWinner && (forceRare || rng() < RARE_COLOR_CHANCE)) {
    if (!hasOverflow) {
      let candidates = unused;
      if (currentIsRare && candidates.length > 1) {
        const filtered = candidates.filter((id) => id !== currentBase);
        if (filtered.length > 0) candidates = filtered;
      }
      return COLOR_CHAR_OFFSET + pickFromCandidates(candidates, rng);
    }

    // Overflow (mais jogadores do que personagens disponíveis): evita repetir o mesmo raro se possível
    const usedRareExact = new Set(otherColorIndices.filter((n) => isColoredCharIdx(Number(n))));
    let rarePool = pool.filter((id) => !usedRareExact.has(COLOR_CHAR_OFFSET + id));
    if (rarePool.length === 0) rarePool = pool;
    const chosen = pickLeastUsedFromPool(rarePool, otherColorIndices, currentIsRare ? currentBase : null, rng);
    return COLOR_CHAR_OFFSET + chosen;
  }

  if (!hasOverflow) {
    let candidates = unused;
    if (!currentIsRare && candidates.length > 1) {
      const filtered = candidates.filter((id) => id !== currentBase);
      if (filtered.length > 0) candidates = filtered;
    }
    return pickFromCandidates(candidates, rng);
  }

  return pickLeastUsedFromPool(pool, otherColorIndices, currentIsRare ? null : currentBase, rng);
}

export function evaluateRoundEnd(playersList = [], limit = DEFAULT_SCORE_LIMIT) {
  const safeLimit = Number.isFinite(Number(limit)) && Number(limit) >= 1 ? Number(limit) : DEFAULT_SCORE_LIMIT;
  const list = Array.isArray(playersList) ? playersList : [];
  const bustedPlayers = list.filter((p) => Number(p?.score) >= safeLimit);
  const hasBusted = bustedPlayers.length > 0;

  if (list.length === 0) {
    return {
      bustedPlayers,
      hasBusted: false,
      maxRounds: 0,
      minRounds: 0,
      allSameRounds: false,
      pendingRoundPlayers: [],
      isFinished: false,
      isAwaitingRoundEnd: false
    };
  }

  const roundsList = list.map((p) => (Number.isInteger(p?.rounds) && p.rounds >= 0 ? p.rounds : 0));
  const maxRounds = Math.max(...roundsList);
  const minRounds = Math.min(...roundsList);
  const allSameRounds = maxRounds === minRounds;
  const pendingRoundPlayers = hasBusted && !allSameRounds
    ? list.filter((p) => (Number.isInteger(p?.rounds) && p.rounds >= 0 ? p.rounds : 0) < maxRounds)
    : [];

  return {
    bustedPlayers,
    hasBusted,
    maxRounds,
    minRounds,
    allSameRounds,
    pendingRoundPlayers,
    isFinished: hasBusted && allSameRounds,
    isAwaitingRoundEnd: hasBusted && !allSameRounds
  };
}

export function roundClean(num) {
  return Math.round((num + Number.EPSILON) * 10000) / 10000;
}

export function getCappedScore(score, limit = DEFAULT_SCORE_LIMIT) {
  const safeScore = Number.isFinite(Number(score)) ? Number(score) : 0;
  const safeLimit = Number.isFinite(Number(limit)) && Number(limit) >= 1 ? Number(limit) : DEFAULT_SCORE_LIMIT;
  return roundClean(Math.min(safeScore, safeLimit));
}

export function normalizePlayerKey(name) {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('pt-BR');
}

export function sortGamesChronologically(games) {
  return [...(games || [])].sort((a, b) => {
    const timeA = Date.parse(a?.finishedAt || '');
    const timeB = Date.parse(b?.finishedAt || '');
    const safeA = Number.isFinite(timeA) ? timeA : 0;
    const safeB = Number.isFinite(timeB) ? timeB : 0;
    if (safeB !== safeA) return safeB - safeA;
    const isoCmp = String(b?.finishedAt || '').localeCompare(String(a?.finishedAt || ''));
    if (isoCmp !== 0) return isoCmp;
    return (Number(b?.gameNumber) || 0) - (Number(a?.gameNumber) || 0);
  });
}

export function getPlayerGameDebt(player, game) {
  if (!player || player.mode !== 'valendo' || player.isWinner) return 0;
  if (player.multiplied !== null && player.multiplied !== undefined && Number.isFinite(Number(player.multiplied))) {
    return roundClean(Number(player.multiplied));
  }
  const limit = Number.isFinite(Number(game?.scoreLimit)) && Number(game.scoreLimit) >= 1
    ? Number(game.scoreLimit)
    : DEFAULT_SCORE_LIMIT;
  const mult = Number.isFinite(Number(game?.multiplier)) && Number(game.multiplier) >= 0
    ? Number(game.multiplier)
    : 0;
  return roundClean(getCappedScore(player.score, limit) * mult);
}

export function computePlayerHistoryStats(games) {
  const orderedGames = sortGamesChronologically(games);
  const byPlayer = new Map();

  function getOrCreate(name) {
    const cleanName = String(name || 'Jogador').trim().replace(/\s+/g, ' ') || 'Jogador';
    const key = normalizePlayerKey(cleanName);
    let entry = byPlayer.get(key);
    if (!entry) {
      entry = {
        key,
        name: cleanName,
        gamesCount: 0,
        valendoGamesCount: 0,
        wins: 0,
        wonTotal: 0,
        lostTotal: 0,
        netTotal: 0,
        entries: []
      };
      byPlayer.set(key, entry);
    }
    return entry;
  }

  orderedGames.forEach((game) => {
    const players = Array.isArray(game.players) ? game.players : [];
    const gameLimit = Number.isFinite(Number(game.scoreLimit)) && Number(game.scoreLimit) >= 1
      ? Number(game.scoreLimit)
      : DEFAULT_SCORE_LIMIT;

    const valendoLosers = players.filter((p) => p.mode === 'valendo' && !p.isWinner);
    const totalFromLosers = roundClean(
      valendoLosers.reduce((acc, p) => acc + getPlayerGameDebt(p, game), 0)
    );
    const winnerPrize =
      players.length > 0 && valendoLosers.length > 0
        ? totalFromLosers
        : roundClean(Number(game.othersTotal) || 0);

    if (players.length === 0 && game.hasWinner && game.winnerName) {
      const winnerEntry = getOrCreate(game.winnerName);
      winnerEntry.gamesCount += 1;
      winnerEntry.valendoGamesCount += 1;
      winnerEntry.wins += 1;
      winnerEntry.wonTotal = roundClean(winnerEntry.wonTotal + winnerPrize);
      winnerEntry.entries.push({
        gameId: game.id,
        gameNumber: game.gameNumber,
        finishedAt: game.finishedAt,
        score: Number(game.winnerScore) || 0,
        rounds: 0,
        mode: 'valendo',
        isWinner: true,
        isBusted: false,
        delta: winnerPrize,
        multiplier: game.multiplier,
        scoreLimit: gameLimit
      });
      return;
    }

    players.forEach((p) => {
      const entry = getOrCreate(p.name);
      const isWinner = Boolean(p.isWinner && game.hasWinner);
      const isValendo = p.mode === 'valendo';
      let delta = 0;

      entry.gamesCount += 1;
      if (isValendo) {
        entry.valendoGamesCount += 1;
        if (isWinner) {
          entry.wins += 1;
          delta = winnerPrize;
          if (delta >= 0) {
            entry.wonTotal = roundClean(entry.wonTotal + delta);
          } else {
            entry.lostTotal = roundClean(entry.lostTotal + Math.abs(delta));
          }
        } else {
          const debt = getPlayerGameDebt(p, game);
          delta = roundClean(-debt);
          if (debt >= 0) {
            entry.lostTotal = roundClean(entry.lostTotal + debt);
          } else {
            entry.wonTotal = roundClean(entry.wonTotal + Math.abs(debt));
          }
        }
      }

      entry.entries.push({
        gameId: game.id,
        gameNumber: game.gameNumber,
        finishedAt: game.finishedAt,
        score: Number(p.score) || 0,
        rounds: Number.isInteger(p.rounds) ? p.rounds : 0,
        mode: isValendo ? 'valendo' : 'cafe',
        isWinner,
        isBusted: Boolean(p.isBusted),
        delta,
        multiplier: game.multiplier,
        scoreLimit: gameLimit
      });
    });
  });

  const result = Array.from(byPlayer.values()).map((item) => ({
    ...item,
    netTotal: roundClean(item.wonTotal - item.lostTotal)
  }));

  result.sort(
    (a, b) =>
      b.netTotal - a.netTotal ||
      b.wins - a.wins ||
      b.gamesCount - a.gamesCount ||
      a.name.localeCompare(b.name, 'pt-BR')
  );

  return result;
}

function settleGroupGreedy(nodes) {
  const debtors = [];
  const creditors = [];

  nodes.forEach((n) => {
    if (n.cents < 0) debtors.push({ ...n, remaining: -n.cents });
    else if (n.cents > 0) creditors.push({ ...n, remaining: n.cents });
  });

  const transfers = [];
  while (debtors.length > 0 && creditors.length > 0) {
    debtors.sort((a, b) => b.remaining - a.remaining || a.name.localeCompare(b.name, 'pt-BR'));
    creditors.sort((a, b) => b.remaining - a.remaining || a.name.localeCompare(b.name, 'pt-BR'));

    const debtor = debtors[0];
    const creditor = creditors[0];
    const pay = Math.min(debtor.remaining, creditor.remaining);

    if (pay > 0) {
      transfers.push({
        fromKey: debtor.key,
        from: debtor.name,
        toKey: creditor.key,
        to: creditor.name,
        amount: roundClean(pay / 100),
        cents: pay
      });
    }

    debtor.remaining -= pay;
    creditor.remaining -= pay;
    if (debtor.remaining === 0) debtors.shift();
    if (creditor.remaining === 0) creditors.shift();
  }

  return transfers;
}

function partitionZeroSumOptimal(nodes) {
  const n = nodes.length;
  if (n <= 1) return [];
  if (n > 12) {
    // Peel exact opposite pairs first, then greedy on the remaining balances
    const used = new Array(n).fill(false);
    const groups = [];
    for (let i = 0; i < n; i += 1) {
      if (used[i]) continue;
      for (let j = i + 1; j < n; j += 1) {
        if (!used[j] && nodes[i].cents + nodes[j].cents === 0) {
          used[i] = true;
          used[j] = true;
          groups.push([nodes[i], nodes[j]]);
          break;
        }
      }
    }
    const rest = nodes.filter((_, idx) => !used[idx]);
    if (rest.length > 0) groups.push(rest);
    return groups;
  }

  const totalMasks = 1 << n;
  const subsetSum = new Int32Array(totalMasks);
  for (let mask = 1; mask < totalMasks; mask += 1) {
    const lsb = mask & -mask;
    const bitIdx = Math.clz32(lsb) ^ 31;
    subsetSum[mask] = subsetSum[mask ^ lsb] + nodes[bitIdx].cents;
  }

  // Exact DP: dp[mask] = max number of disjoint zero-sum subsets partitioning mask
  const dp = new Int16Array(totalMasks);
  const choice = new Int32Array(totalMasks);
  dp.fill(-1);
  dp[0] = 0;

  // Collect all non-empty masks whose sum is 0
  const zeroMasks = [];
  for (let mask = 1; mask < totalMasks; mask += 1) {
    if (subsetSum[mask] === 0) zeroMasks.push(mask);
  }

  for (let idx = 0; idx < zeroMasks.length; idx += 1) {
    const mask = zeroMasks[idx];
    dp[mask] = 1;
    choice[mask] = mask;

    // Only check proper zero-sum submasks
    for (let sub = (mask - 1) & mask; sub > 0; sub = (sub - 1) & mask) {
      if (subsetSum[sub] === 0 && dp[sub] > 0) {
        const comp = mask ^ sub;
        if (dp[comp] > 0 && dp[sub] + dp[comp] > dp[mask]) {
          dp[mask] = dp[sub] + dp[comp];
          choice[mask] = sub;
        }
      }
    }
  }

  const fullMask = totalMasks - 1;
  if (dp[fullMask] <= 0) {
    return [nodes];
  }

  const groups = [];
  const stack = [fullMask];
  while (stack.length > 0) {
    const cur = stack.pop();
    const part = choice[cur];
    if (part === cur) {
      const group = [];
      for (let i = 0; i < n; i += 1) {
        if (cur & (1 << i)) group.push(nodes[i]);
      }
      groups.push(group);
    } else {
      stack.push(part);
      stack.push(cur ^ part);
    }
  }

  return groups;
}

export function computeOptimalTransfers(selectedGames) {
  const games = Array.isArray(selectedGames) ? selectedGames : [];
  const balanceMap = new Map();

  function getOrCreate(name) {
    const cleanName = String(name || 'Jogador').trim().replace(/\s+/g, ' ') || 'Jogador';
    const key = normalizePlayerKey(cleanName);
    let node = balanceMap.get(key);
    if (!node) {
      node = { key, name: cleanName, cents: 0 };
      balanceMap.set(key, node);
    }
    return node;
  }

  let gamesWithFinancials = 0;

  games.forEach((game) => {
    if (!game?.hasWinner) return;
    const players = Array.isArray(game.players) ? game.players : [];
    const winnerObj = players.find((p) => p.isWinner);
    const winnerName = winnerObj?.name || game.winnerName;
    if (!winnerName) return;

    const winnerNode = getOrCreate(winnerName);
    let movedInGame = 0;

    players.forEach((p) => {
      if (p.mode !== 'valendo' || p.isWinner) return;
      const debt = getPlayerGameDebt(p, game);
      const debtCents = Math.round(debt * 100);
      const loserNode = getOrCreate(p.name);
      if (debtCents !== 0) {
        loserNode.cents -= debtCents;
        winnerNode.cents += debtCents;
        movedInGame += Math.abs(debtCents);
      }
    });

    if (movedInGame > 0) gamesWithFinancials += 1;
  });

  const allBalances = Array.from(balanceMap.values())
    .map((n) => ({
      key: n.key,
      name: n.name,
      cents: n.cents,
      net: roundClean(n.cents / 100)
    }))
    .sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name, 'pt-BR'));

  const nonZeroNodes = allBalances.filter((n) => n.cents !== 0);
  const groups = partitionZeroSumOptimal(nonZeroNodes);
  const transfers = groups
    .flatMap((g) => settleGroupGreedy(g))
    .sort((a, b) => b.cents - a.cents || a.from.localeCompare(b.from, 'pt-BR'));

  const totalMovedCents = transfers.reduce((acc, t) => acc + t.cents, 0);

  return {
    gamesCount: games.length,
    gamesWithFinancials,
    transfers,
    balances: allBalances,
    totalMoved: roundClean(totalMovedCents / 100)
  };
}
