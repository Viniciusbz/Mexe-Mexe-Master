import {
  collection,
  doc,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  deleteDoc,
  where,
  writeBatch
} from 'firebase/firestore';
import {
  auth,
  db,
  OperationType,
  handleFirestoreError,
  signInWithGoogle,
  signOutUser,
  onAuthStateChanged,
  getStandaloneUrl,
  isEmbeddedPreview
} from './firebase.js';
import {
  DEFAULT_SCORE_LIMIT,
  COLOR_CHAR_OFFSET,
  isColoredCharIdx,
  getBaseCharIndex,
  getCharacterGender,
  getCharacterIndicesByGender,
  getAvailableCharacterIds,
  canSelectCharacterBase,
  pickBlueCharacterIndex,
  rollNextCharacterIndex,
  evaluateRoundEnd,
  roundClean,
  getCappedScore,
  sortGamesChronologically,
  computePlayerHistoryStats,
  computeOptimalTransfers
} from './scoring.js';

const NEAR_LIMIT_RATIO = 0.8;
const THEME_STORAGE_KEY = 'mexe_mexe_theme_v2';
const WAKE_LOCK_STORAGE_KEY = 'mexe_mexe_wake_lock_v1';

// 12 personagens medievais (6 masculinos e 6 femininos) + versões coloridas raras (Easter-egg 1% apenas para o líder)
const CHARACTERS = [
  { id: 0, gender: 'M', title: 'Cavaleiro', src: '/avatars/char-0.webp', colorSrc: '/avatars/char-color-0.webp' },
  { id: 1, gender: 'F', title: 'Alquimista', src: '/avatars/char-1.webp', colorSrc: '/avatars/char-color-1.webp' },
  { id: 2, gender: 'M', title: 'Bardo', src: '/avatars/char-2.webp', colorSrc: '/avatars/char-color-2.webp' },
  { id: 3, gender: 'F', title: 'Guerreira', src: '/avatars/char-3.webp', colorSrc: '/avatars/char-color-3.webp' },
  { id: 4, gender: 'M', title: 'Sábio', src: '/avatars/char-4.webp', colorSrc: '/avatars/char-color-4.webp' },
  { id: 5, gender: 'F', title: 'Ladina', src: '/avatars/char-5.webp', colorSrc: '/avatars/char-color-5.webp' },
  { id: 6, gender: 'M', title: 'Arauto', src: '/avatars/char-6.webp', colorSrc: '/avatars/char-color-6.webp' },
  { id: 7, gender: 'F', title: 'Oráculo', src: '/avatars/char-7.webp', colorSrc: '/avatars/char-color-7.webp' },
  { id: 8, gender: 'M', title: 'Bobo da corte', src: '/avatars/char-8.webp', colorSrc: '/avatars/char-color-8.webp' },
  { id: 9, gender: 'M', title: 'Guardião', src: '/avatars/char-9.webp', colorSrc: '/avatars/char-color-9.webp' },
  { id: 10, gender: 'F', title: 'Soberana', src: '/avatars/char-10.webp', colorSrc: '/avatars/char-color-10.webp' },
  { id: 11, gender: 'F', title: 'Arqueira', src: '/avatars/char-11.webp', colorSrc: '/avatars/char-color-11.webp' }
];

let currentUser = null;
let unsubTable = null;
let unsubPlayers = null;
let unsubGames = null;

let activeTab = 'mesa';
let historySubTab = 'games';
let settleSelectMode = false;
let lastSettlementCopyText = '';
let activeSheetPlayerId = null;
let activeCharSheetPlayerId = null;
let activeCharSheetGender = 'M';
let charSheetRareUnlockedPlayerId = null;
let sheetBuffer = '';
let addDraftMode = 'valendo';
let addDraftCharIdx = 0;
let addDraftGender = 'M';
let deferredInstallPrompt = null;
let confirmCallback = null;
let hasRenderedPlayersOnce = false;
const expandedGameIds = new Set();
const selectedGameIds = new Set();
const expandedPlayerKeys = new Set();

const state = {
  multiplier: 0.25,
  scoreLimit: DEFAULT_SCORE_LIMIT,
  preferredWinnerId: '',
  finishedGameId: '',
  nextGameNumber: 1,
  nextColorIdx: 0,
  players: [],
  history: [],
  undoStack: []
};

// Elementos principais
const metaThemeColor = document.getElementById('meta-theme-color');
const metaAppleBar = document.getElementById('meta-apple-bar');
const syncNotice = document.getElementById('sync-notice');

const btnTopMultiplier = document.getElementById('btn-top-multiplier');
const topMultiplierLabel = document.getElementById('top-multiplier-label');
const btnUndo = document.getElementById('btn-undo');

// Views e barra inferior
const viewMesa = document.getElementById('view-mesa');
const viewHistorico = document.getElementById('view-historico');
const viewAjustes = document.getElementById('view-ajustes');
const navMesa = document.getElementById('nav-mesa');
const navHistorico = document.getElementById('nav-historico');
const navAjustes = document.getElementById('nav-ajustes');

// Mesa
const gameoverHero = document.getElementById('gameover-hero');
const roundEndingBanner = document.getElementById('round-ending-banner');
const playersContainerEl = document.getElementById('players-container');
const btnOpenAddPlayer = document.getElementById('btn-open-add-player');
const mesaDangerActions = document.getElementById('mesa-danger-actions');
const btnNewRoundFooter = document.getElementById('btn-new-round-footer');
const btnMesaLimit = document.getElementById('btn-mesa-limit');
const btnUndoFooter = document.getElementById('btn-undo-footer');
const btnResetMesa = document.getElementById('btn-reset-mesa');

// Histórico
const historyControls = document.getElementById('history-controls');
const btnHistoryTabGames = document.getElementById('btn-history-tab-games');
const btnHistoryTabPlayers = document.getElementById('btn-history-tab-players');
const historyEmptyState = document.getElementById('history-empty-state');
const historyGamesSection = document.getElementById('history-games-section');
const historyGamesBar = document.getElementById('history-games-bar');
const btnStartSettle = document.getElementById('btn-start-settle');
const historySelectBar = document.getElementById('history-select-bar');
const btnSelectToday = document.getElementById('btn-select-today');
const btnSelectAll = document.getElementById('btn-select-all');
const btnSelectNone = document.getElementById('btn-select-none');
const btnCancelSettle = document.getElementById('btn-cancel-settle');
const historyListEl = document.getElementById('history-list');
const historyFooter = document.getElementById('history-footer');
const btnClearHistory = document.getElementById('btn-clear-history');
const historyPlayersSection = document.getElementById('history-players-section');
const historyPlayersList = document.getElementById('history-players-list');
const settleActionBar = document.getElementById('settle-action-bar');
const settleSelectionCount = document.getElementById('settle-selection-count');
const btnOpenSettlement = document.getElementById('btn-open-settlement');

// Ajustes
const settingsAuthRow = document.getElementById('settings-auth-row');
const btnSettingsMultiplier = document.getElementById('btn-settings-multiplier');
const settingsMultiplierValue = document.getElementById('settings-multiplier-value');
const btnSettingsLimit = document.getElementById('btn-settings-limit');
const settingsLimitValue = document.getElementById('settings-limit-value');
const btnSettingsTheme = document.getElementById('btn-settings-theme');
const settingsThemeValue = document.getElementById('settings-theme-value');
const btnSettingsWakeLock = document.getElementById('btn-settings-wakelock');
const settingsWakeLockValue = document.getElementById('settings-wakelock-value');
const settingsWakeLockSub = document.getElementById('settings-wakelock-sub');
const btnInstallPwa = document.getElementById('btn-install-pwa');
const btnResetSettings = document.getElementById('btn-reset-settings');

// Painel Teclado de pontos
const scoreSheetBackdrop = document.getElementById('score-sheet-backdrop');
const sheetPortraitWrap = document.getElementById('sheet-portrait-wrap');
const sheetPlayerName = document.getElementById('sheet-player-name');
const sheetResultPreview = document.getElementById('sheet-result-preview');
const sheetCloseBtn = document.getElementById('sheet-close-btn');
const sheetModeValendoBtn = document.getElementById('sheet-mode-valendo');
const sheetModeCafeBtn = document.getElementById('sheet-mode-cafe');
const sheetRemovePlayerBtn = document.getElementById('sheet-remove-player');
const sheetScoringArea = document.getElementById('sheet-scoring-area');
const sheetRoundsDecBtn = document.getElementById('sheet-rounds-dec');
const sheetRoundsCountEl = document.getElementById('sheet-rounds-count');
const sheetRoundsIncBtn = document.getElementById('sheet-rounds-inc');
const sheetLockedNote = document.getElementById('sheet-locked-note');
const sheetValueEl = document.getElementById('sheet-value');
const sheetKeypad = document.getElementById('sheet-keypad');
const sheetBtnSub = document.getElementById('sheet-btn-sub');
const sheetBtnAdd = document.getElementById('sheet-btn-add');

// Painel Trocar personagem (separado do teclado de pontos)
const characterSheetBackdrop = document.getElementById('character-sheet-backdrop');
const charSheetPlayerName = document.getElementById('char-sheet-player-name');
const charSheetSubtitle = document.getElementById('char-sheet-subtitle');
const charSheetClose = document.getElementById('char-sheet-close');
const charSheetPreview = document.getElementById('char-sheet-preview');
const charGenderMBtn = document.getElementById('char-gender-m');
const charGenderFBtn = document.getElementById('char-gender-f');
const charSheetRerollBtn = document.getElementById('char-sheet-reroll');
const charSheetGrid = document.getElementById('char-sheet-grid');
const charSheetNote = document.getElementById('char-sheet-note');

// Painel Adicionar jogador
const addSheetBackdrop = document.getElementById('add-sheet-backdrop');
const addPlayerForm = document.getElementById('add-player-form');
const addSheetClose = document.getElementById('add-sheet-close');
const addCharPreview = document.getElementById('add-char-preview');
const addCharTitle = document.getElementById('add-char-title');
const addGenderMBtn = document.getElementById('add-gender-m');
const addGenderFBtn = document.getElementById('add-gender-f');
const btnAddReroll = document.getElementById('btn-add-reroll');
const newPlayerNameInput = document.getElementById('new-player-name');
const addModeValendoBtn = document.getElementById('add-mode-valendo');
const addModeCafeBtn = document.getElementById('add-mode-cafe');

// Painel Multiplicador
const multSheetBackdrop = document.getElementById('mult-sheet-backdrop');
const multForm = document.getElementById('mult-form');
const multSheetClose = document.getElementById('mult-sheet-close');
const multCancelBtn = document.getElementById('mult-cancel-btn');
const multInput = document.getElementById('mult-input');

// Painel Limite da partida
const limitSheetBackdrop = document.getElementById('limit-sheet-backdrop');
const limitForm = document.getElementById('limit-form');
const limitSheetClose = document.getElementById('limit-sheet-close');
const limitCancelBtn = document.getElementById('limit-cancel-btn');
const limitPresets = document.getElementById('limit-presets');
const limitInput = document.getElementById('limit-input');
const limitError = document.getElementById('limit-error');

// Painel Confirmação
const confirmSheetBackdrop = document.getElementById('confirm-sheet-backdrop');
const confirmSheetTitle = document.getElementById('confirm-sheet-title');
const confirmSheetDesc = document.getElementById('confirm-sheet-desc');
const confirmSheetClose = document.getElementById('confirm-sheet-close');
const confirmCancelBtn = document.getElementById('confirm-cancel-btn');
const confirmAcceptBtn = document.getElementById('confirm-accept-btn');

// Painel Otimização de transferências
const settlementSheetBackdrop = document.getElementById('settlement-sheet-backdrop');
const settlementSummary = document.getElementById('settlement-summary');
const settlementSheetClose = document.getElementById('settlement-sheet-close');
const settlementCloseBtn = document.getElementById('settlement-close-btn');
const settlementCopyBtn = document.getElementById('settlement-copy-btn');
const settlementTransfersList = document.getElementById('settlement-transfers-list');
const settlementBalancesBlock = document.getElementById('settlement-balances-block');
const settlementBalancesList = document.getElementById('settlement-balances-list');

if (window.location.hostname === '127.0.0.1') {
  window.location.replace(getStandaloneUrl());
}

// ============================================================================
// Tema (Claro padrão #F2F2F2, Escuro #00002E)
// ============================================================================
let currentTheme = 'light';

function applyTheme(theme) {
  const isDark = theme === 'dark';
  currentTheme = isDark ? 'dark' : 'light';
  document.documentElement.classList.toggle('dark', isDark);
  document.body.classList.toggle('dark', isDark);
  settingsThemeValue.textContent = isDark ? 'Escuro' : 'Claro';
  if (metaThemeColor) {
    metaThemeColor.setAttribute('content', isDark ? '#00002E' : '#F2F2F2');
  }
  if (metaAppleBar) {
    metaAppleBar.setAttribute('content', isDark ? 'black-translucent' : 'default');
  }
  try {
    localStorage.setItem(THEME_STORAGE_KEY, currentTheme);
  } catch (_) {}
}

(function initTheme() {
  let saved = 'light';
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'dark' || stored === 'light') saved = stored;
  } catch (_) {}
  applyTheme(saved);
})();

btnSettingsTheme.addEventListener('click', () => {
  applyTheme(currentTheme === 'dark' ? 'light' : 'dark');
});

// ============================================================================
// Manter tela ligada (Screen Wake Lock API, preferência local no aparelho)
// ============================================================================
const wakeLockSupported =
  typeof navigator !== 'undefined' &&
  'wakeLock' in navigator &&
  typeof navigator.wakeLock?.request === 'function';

let wakeLockEnabled = false;
let wakeLockSentinel = null;
let wakeLockPending = false;
let wakeLockBlockedBySystem = false;

function updateWakeLockUi() {
  if (!wakeLockSupported) {
    btnSettingsWakeLock.disabled = true;
    btnSettingsWakeLock.setAttribute('aria-checked', 'false');
    settingsWakeLockValue.textContent = 'Indisponível';
    settingsWakeLockSub.textContent = 'Este navegador não permite manter a tela acesa';
    return;
  }

  btnSettingsWakeLock.disabled = false;
  btnSettingsWakeLock.setAttribute('aria-checked', wakeLockEnabled ? 'true' : 'false');
  settingsWakeLockValue.textContent = wakeLockEnabled ? 'Ligado' : 'Desligado';

  if (!wakeLockEnabled) {
    settingsWakeLockSub.textContent = 'Evita que o celular apague durante a partida';
  } else if (wakeLockSentinel && !wakeLockSentinel.released) {
    settingsWakeLockSub.textContent = 'A tela permanece acesa enquanto o app estiver aberto';
  } else if (wakeLockBlockedBySystem) {
    settingsWakeLockSub.textContent = 'O sistema bloqueou (verifique o modo economia de bateria)';
  } else {
    settingsWakeLockSub.textContent = 'Ativa ao tocar na tela enquanto o app estiver aberto';
  }
}

async function acquireWakeLock() {
  if (!wakeLockEnabled || !wakeLockSupported || document.visibilityState !== 'visible') {
    updateWakeLockUi();
    return;
  }
  if (wakeLockPending || (wakeLockSentinel && !wakeLockSentinel.released)) {
    updateWakeLockUi();
    return;
  }

  wakeLockPending = true;
  try {
    const sentinel = await navigator.wakeLock.request('screen');
    if (!wakeLockEnabled) {
      await sentinel.release().catch(() => {});
      return;
    }
    wakeLockSentinel = sentinel;
    wakeLockBlockedBySystem = false;
    sentinel.addEventListener('release', () => {
      if (wakeLockSentinel === sentinel) {
        wakeLockSentinel = null;
        updateWakeLockUi();
      }
    });
    updateWakeLockUi();
  } catch (_) {
    wakeLockSentinel = null;
    if (document.visibilityState === 'visible') {
      wakeLockBlockedBySystem = true;
    }
    updateWakeLockUi();
  } finally {
    wakeLockPending = false;
  }
}

async function releaseWakeLock() {
  wakeLockBlockedBySystem = false;
  const sentinel = wakeLockSentinel;
  wakeLockSentinel = null;
  if (sentinel) {
    try {
      await sentinel.release();
    } catch (_) {}
  }
  updateWakeLockUi();
}

function setWakeLockEnabled(nextEnabled) {
  if (!wakeLockSupported) return;
  wakeLockEnabled = Boolean(nextEnabled);
  wakeLockBlockedBySystem = false;
  try {
    localStorage.setItem(WAKE_LOCK_STORAGE_KEY, wakeLockEnabled ? '1' : '0');
  } catch (_) {}

  updateWakeLockUi();
  if (wakeLockEnabled) {
    void acquireWakeLock();
  } else {
    void releaseWakeLock();
  }
}

(function initWakeLock() {
  if (wakeLockSupported) {
    try {
      wakeLockEnabled = localStorage.getItem(WAKE_LOCK_STORAGE_KEY) === '1';
    } catch (_) {
      wakeLockEnabled = false;
    }
  }
  updateWakeLockUi();
  if (wakeLockEnabled) {
    void acquireWakeLock();
  }
})();

btnSettingsWakeLock.addEventListener('click', () => {
  setWakeLockEnabled(!wakeLockEnabled);
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wakeLockEnabled) {
    void acquireWakeLock();
  }
});

document.addEventListener(
  'pointerdown',
  () => {
    if (wakeLockEnabled && !wakeLockSentinel && document.visibilityState === 'visible') {
      void acquireWakeLock();
    }
  },
  { passive: true }
);

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  btnInstallPwa.classList.remove('hidden');
});

btnInstallPwa.addEventListener('click', async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  btnInstallPwa.classList.add('hidden');
});

// ============================================================================
// Personagens, coroa chapada e algarismos de largura fixa
// ============================================================================
function getCharacterForPlayer(player) {
  const raw = Number.isInteger(player?.colorIdx) ? player.colorIdx : 0;
  const isRare = isColoredCharIdx(raw);
  const baseIdx = getBaseCharIndex(raw);
  const base = CHARACTERS[baseIdx];
  return {
    id: base.id,
    title: base.title,
    src: isRare ? base.colorSrc : base.src,
    isRare
  };
}

// Sempre escolhe apenas entre os 10 personagens azuis padrão (nunca os coloridos raros)
function pickRandomCharacterIndex(excludeIds = []) {
  return pickBlueCharacterIndex(excludeIds);
}

// Silhueta simples e chapada da coroa em ouro #E3B23C (sem pedras nem contorno preto)
function flatCrownSvg() {
  return `
    <svg class="crown-silhouette" viewBox="0 0 36 24" fill="none" aria-label="1º lugar">
      <path d="M4 20L2 7L11 13L18 3L25 13L34 7L32 20H4Z" fill="#E3B23C" />
      <rect x="4" y="21" width="28" height="3" fill="#E3B23C" />
    </svg>
  `;
}

// Reserva largura igual por dígito para Oswald (evita os números dançarem)
function renderFixedDigits(formattedStr) {
  const chars = Array.from(String(formattedStr));
  const inner = chars
    .map((ch) => {
      if (/[0-9]/.test(ch)) return `<span class="d">${ch}</span>`;
      return `<span class="dp">${escapeHtml(ch)}</span>`;
    })
    .join('');
  return `<span class="num-fixed">${inner}</span>`;
}

function makeId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function formatPoints(num) {
  const clean = roundClean(num);
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: Number.isInteger(clean) ? 0 : 1,
    maximumFractionDigits: 2
  }).format(clean);
}

function formatRoundScore(num) {
  const clean = roundClean(num);
  if (clean < 0) {
    const absVal = Math.abs(clean);
    const absFormatted =
      Number.isInteger(absVal) && absVal < 10 ? `0${absVal}` : formatPoints(absVal);
    return `(${absFormatted})`;
  }
  if (Number.isInteger(clean) && clean >= 0 && clean < 10) {
    return `0${clean}`;
  }
  return formatPoints(clean);
}

function formatRoundsTrack(scores) {
  if (!Array.isArray(scores) || scores.length === 0) return '';
  return scores.map(formatRoundScore).join(' - ');
}

function parseRoundScores(raw) {
  if (Array.isArray(raw)) {
    return raw.map((n) => roundClean(Number(n))).filter((n) => Number.isFinite(n));
  }
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((n) => roundClean(Number(n))).filter((n) => Number.isFinite(n));
  } catch (_) {
    return [];
  }
}

function serializeRoundScores(scores) {
  const cleanList = Array.isArray(scores)
    ? scores.map((n) => clamp(roundClean(Number(n)), -100000, 100000)).filter((n) => Number.isFinite(n))
    : [];
  const trimmed = cleanList.slice(-200);
  let json = JSON.stringify(trimmed);
  while (json.length > 2000 && trimmed.length > 0) {
    trimmed.shift();
    json = JSON.stringify(trimmed);
  }
  return json;
}

function formatMultiplied(num) {
  const clean = roundClean(num);
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4
  }).format(clean);
}

function formatSignedAmount(num) {
  const clean = roundClean(num);
  if (clean > 0) return `+${formatMultiplied(clean)}`;
  if (clean < 0) return `−${formatMultiplied(Math.abs(clean))}`;
  return formatMultiplied(0);
}

function isSameLocalDay(isoStr, refDate = new Date()) {
  try {
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return false;
    return (
      d.getFullYear() === refDate.getFullYear() &&
      d.getMonth() === refDate.getMonth() &&
      d.getDate() === refDate.getDate()
    );
  } catch (_) {
    return false;
  }
}

function formatMultiplierValue(num) {
  const clean = roundClean(num);
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: Number.isInteger(clean) ? 0 : 2,
    maximumFractionDigits: 4
  }).format(clean);
}

function formatDateShort(iso) {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    }).format(new Date(iso));
  } catch (_) {
    return '';
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseDecimalInput(raw) {
  const cleaned = String(raw || '').trim().replace(',', '.');
  if (!cleaned) return null;
  const val = Number(cleaned);
  if (!Number.isFinite(val)) return NaN;
  return val;
}

// ============================================================================
// Avisos (só aparecem quando há erro real ou bloqueio de login)
// ============================================================================
function showNotice(message, { showStandaloneLink = false } = {}) {
  syncNotice.className = 'notice-bar';
  syncNotice.innerHTML = `
    <span>${escapeHtml(message)}</span>
    ${showStandaloneLink ? `<a class="notice-action" href="${escapeHtml(getStandaloneUrl())}" target="_blank" rel="noopener noreferrer">Abrir no navegador</a>` : ''}
  `;
}

function hideNotice() {
  syncNotice.classList.add('hidden');
  syncNotice.innerHTML = '';
}

function getActiveLimit() {
  return Number.isFinite(state.scoreLimit) && state.scoreLimit >= 1 ? state.scoreLimit : DEFAULT_SCORE_LIMIT;
}

function getEffectiveMatchLimit() {
  if (state.finishedGameId) {
    const finishedGame = state.history.find((h) => h.id === state.finishedGameId);
    if (finishedGame && Number.isFinite(finishedGame.scoreLimit) && finishedGame.scoreLimit >= 1) {
      return finishedGame.scoreLimit;
    }
  }
  return getActiveLimit();
}

function syncMultiplierDisplay() {
  const formatted = formatMultiplierValue(state.multiplier);
  topMultiplierLabel.textContent = `${formatted} por ponto`;
  settingsMultiplierValue.textContent = formatted;
}

function syncLimitDisplay() {
  const limit = getActiveLimit();
  const label = `${formatPoints(limit)} ${limit === 1 ? 'ponto' : 'pontos'}`;
  settingsLimitValue.textContent = label;
  btnMesaLimit.textContent = `Limite: ${label}`;
}

// ============================================================================
// Autenticação e Firestore (regras e formato dos dados preservados)
// ============================================================================
function renderSettingsAuth() {
  if (currentUser) {
    const name = currentUser.displayName || 'Conta Google';
    const email = currentUser.email || '';
    settingsAuthRow.innerHTML = `
      <div class="setting-label">
        <span>${escapeHtml(name)}</span>
        <span class="setting-sub">${escapeHtml(email)}</span>
      </div>
      <button id="btn-signout" type="button" class="btn-secondary btn-compact">Sair</button>
    `;
    document.getElementById('btn-signout').addEventListener('click', async () => {
      await signOutUser();
    });
  } else {
    settingsAuthRow.innerHTML = `
      <div class="setting-label">
        <span>Conta Google</span>
        <span class="setting-sub">Entre para salvar partidas entre aparelhos</span>
      </div>
      <button id="btn-signin-settings" type="button" class="btn-primary btn-compact">Entrar</button>
    `;
    document.getElementById('btn-signin-settings').addEventListener('click', () => {
      void ensureSignedIn();
    });
  }
}

async function ensureSignedIn() {
  if (auth.currentUser) {
    currentUser = auth.currentUser;
    return currentUser;
  }

  const res = await signInWithGoogle();
  if (res.redirected) return null;

  if (res.user) {
    hideNotice();
    currentUser = res.user;
    return currentUser;
  }

  if (res.needsStandaloneWindow) {
    showNotice(
      'O login com Google não pôde abrir nesta janela. Abra o aplicativo no navegador para entrar.',
      { showStandaloneLink: true }
    );
  } else {
    showNotice('Não foi possível entrar com o Google. Verifique sua conexão e tente de novo.');
  }
  return null;
}

function buildTablePayload(uid, overrides = {}) {
  return {
    ownerId: uid,
    multiplier: clamp(roundClean(overrides.multiplier ?? state.multiplier), 0, 10000),
    scoreLimit: clamp(roundClean(overrides.scoreLimit ?? getActiveLimit()), 1, 100000),
    preferredWinnerId: String(overrides.preferredWinnerId ?? state.preferredWinnerId ?? '').slice(0, 64),
    finishedGameId: String(overrides.finishedGameId ?? state.finishedGameId ?? '').slice(0, 64),
    nextGameNumber: Math.max(1, Math.min(1000000, Math.trunc(overrides.nextGameNumber ?? state.nextGameNumber ?? 1))),
    nextColorIdx: Math.max(0, Math.min(1000000, Math.trunc(overrides.nextColorIdx ?? state.nextColorIdx ?? 0))),
    updatedAt: new Date().toISOString()
  };
}

async function persistTableConfig(uid, overrides = {}) {
  try {
    await setDoc(doc(db, 'tables', uid), buildTablePayload(uid, overrides));
    hideNotice();
  } catch (err) {
    showNotice('Falha ao sincronizar a mesa. Verifique a conexão e tente novamente.');
    handleFirestoreError(err, OperationType.WRITE, `tables/${uid}`);
  }
}

function computeGameMetrics(
  playersList = state.players,
  multVal = state.multiplier,
  prefId = state.preferredWinnerId,
  limitVal = getEffectiveMatchLimit()
) {
  const mult = Number.isFinite(multVal) && multVal >= 0 ? multVal : 0;
  const limit = Number.isFinite(limitVal) && limitVal >= 1 ? limitVal : DEFAULT_SCORE_LIMIT;
  const valendoRaw = playersList.filter((p) => p.mode === 'valendo');
  const cafeRaw = playersList.filter((p) => p.mode === 'cafe');
  const roundEnd = evaluateRoundEnd(playersList, limit);
  const {
    bustedPlayers,
    hasBusted,
    maxRounds,
    minRounds,
    allSameRounds,
    pendingRoundPlayers,
    isFinished,
    isAwaitingRoundEnd
  } = roundEnd;
  const hasActivity = playersList.some((p) => p.score !== 0 || p.rounds > 0);

  let winnerId = '';
  let tiedValendoIds = [];

  if (valendoRaw.length > 0) {
    const minValendoScore = Math.min(...valendoRaw.map((p) => p.score));
    tiedValendoIds = valendoRaw
      .filter((p) => p.score === minValendoScore)
      .map((p) => p.id);
    winnerId = tiedValendoIds.includes(prefId) ? prefId : tiedValendoIds[0];
  }

  const valendoRanked = [...valendoRaw].sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    if (a.id === winnerId) return -1;
    if (b.id === winnerId) return 1;
    return a.order - b.order;
  });

  const cafeRanked = [...cafeRaw].sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    return a.order - b.order;
  });

  const winner = winnerId ? valendoRanked.find((p) => p.id === winnerId) || null : null;
  const nonWinnerValendo = valendoRanked.filter((p) => p.id !== winnerId);
  const othersPointsSum = roundClean(
    nonWinnerValendo.reduce((acc, p) => acc + getCappedScore(p.score, limit), 0)
  );
  const othersTotal = roundClean(othersPointsSum * mult);

  return {
    mult,
    limit,
    valendoRanked,
    cafeRanked,
    bustedPlayers,
    hasBusted,
    maxRounds,
    minRounds,
    allSameRounds,
    pendingRoundPlayers,
    hasActivity,
    winnerId,
    winner,
    tiedValendoIds,
    nonWinnerValendo,
    othersPointsSum,
    othersTotal,
    isFinished,
    isAwaitingRoundEnd
  };
}

function buildGameHistoryPayload(
  uid,
  gameNumber,
  finishedAt,
  playersList,
  multVal,
  prefId,
  limitVal = getActiveLimit()
) {
  const m = computeGameMetrics(playersList, multVal, prefId, limitVal);
  const bustedSummary = m.bustedPlayers
    .map((bp) => `${bp.name}${bp.mode === 'cafe' ? ' (café com leite)' : ''} (${formatPoints(bp.score)} pts)`)
    .join(', ')
    .slice(0, 300);

  const orderedForSnapshot = [...m.valendoRanked, ...m.cafeRanked].slice(0, 30);
  const snapshotArr = orderedForSnapshot.map((p) => {
    const isWinner = p.id === m.winnerId;
    const multiplies = p.mode === 'valendo' && !isWinner;
    const cappedForMult = getCappedScore(p.score, m.limit);
    return {
      id: p.id,
      name: p.name,
      score: p.score,
      rounds: p.rounds,
      roundScores: Array.isArray(p.roundScores) ? p.roundScores : [],
      mode: p.mode,
      isWinner,
      isBusted: p.score >= m.limit,
      multiplied: multiplies ? roundClean(cappedForMult * m.mult) : null
    };
  });

  let playersSnapshot = JSON.stringify(snapshotArr);
  if (playersSnapshot.length > 8000) {
    playersSnapshot = JSON.stringify(
      snapshotArr.map(({ roundScores, ...rest }) => rest)
    ).slice(0, 8000);
  }

  return {
    ownerId: uid,
    gameNumber: Math.max(1, Math.min(1000000, Math.trunc(gameNumber))),
    finishedAt: String(finishedAt).slice(0, 40),
    multiplier: clamp(roundClean(m.mult), 0, 10000),
    scoreLimit: clamp(roundClean(m.limit), 1, 100000),
    hasWinner: Boolean(m.winner),
    winnerId: m.winner ? String(m.winner.id).slice(0, 64) : '',
    winnerName: m.winner ? String(m.winner.name).slice(0, 40) : '',
    winnerScore: m.winner ? clamp(roundClean(m.winner.score), -100000, 100000) : 0,
    othersCount: Math.max(0, Math.min(50, m.nonWinnerValendo.length)),
    othersPointsSum: clamp(roundClean(m.othersPointsSum), -1000000, 1000000),
    othersTotal: clamp(roundClean(m.othersTotal), -10000000, 10000000),
    bustedSummary,
    playersSnapshot
  };
}

async function syncFinishedHistoryInCloud(uid, playersList = state.players, multVal = state.multiplier, prefId = state.preferredWinnerId) {
  if (!state.finishedGameId) return;
  const existing = state.history.find((h) => h.id === state.finishedGameId);
  if (!existing) return;

  const payload = buildGameHistoryPayload(
    uid,
    existing.gameNumber,
    existing.finishedAt,
    playersList,
    multVal,
    prefId,
    existing.scoreLimit || getActiveLimit()
  );
  try {
    await setDoc(doc(db, 'games', existing.id), payload);
  } catch (err) {
    showNotice('Falha ao atualizar a partida no histórico. Verifique a conexão e tente novamente.');
    handleFirestoreError(err, OperationType.UPDATE, `games/${existing.id}`);
  }
}

function attachListeners(user) {
  detachListeners();

  unsubTable = onSnapshot(
    doc(db, 'tables', user.uid),
    (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        state.multiplier = Number.isFinite(Number(d.multiplier)) ? Number(d.multiplier) : 0.25;
        state.scoreLimit =
          Number.isFinite(Number(d.scoreLimit)) && Number(d.scoreLimit) >= 1
            ? Number(d.scoreLimit)
            : DEFAULT_SCORE_LIMIT;
        state.preferredWinnerId = typeof d.preferredWinnerId === 'string' ? d.preferredWinnerId : '';
        state.finishedGameId = typeof d.finishedGameId === 'string' ? d.finishedGameId : '';
        state.nextGameNumber = Number.isInteger(d.nextGameNumber) && d.nextGameNumber >= 1 ? d.nextGameNumber : 1;
        state.nextColorIdx = Number.isInteger(d.nextColorIdx) && d.nextColorIdx >= 0 ? d.nextColorIdx : 0;
      } else {
        state.multiplier = 0.25;
        state.scoreLimit = DEFAULT_SCORE_LIMIT;
        state.preferredWinnerId = '';
        state.finishedGameId = '';
        state.nextGameNumber = 1;
        state.nextColorIdx = 0;
      }
      syncMultiplierDisplay();
      syncLimitDisplay();
      render();
    },
    (err) => {
      showNotice('Não foi possível sincronizar a mesa. Verifique a conexão e recarregue a página.');
      handleFirestoreError(err, OperationType.GET, `tables/${user.uid}`);
    }
  );

  const playersQuery = query(collection(db, 'players'), where('ownerId', '==', user.uid));
  unsubPlayers = onSnapshot(
    playersQuery,
    (snap) => {
      const list = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        list.push({
          id: docSnap.id,
          ownerId: d.ownerId,
          name: String(d.name || 'Jogador'),
          score: Number.isFinite(Number(d.score)) ? Number(d.score) : 0,
          rounds: Number.isInteger(d.rounds) && d.rounds >= 0 ? d.rounds : 0,
          roundScores: parseRoundScores(d.roundScores),
          mode: d.mode === 'cafe' ? 'cafe' : 'valendo',
          colorIdx: Number.isInteger(d.colorIdx) ? d.colorIdx : 0,
          order: Number.isInteger(d.order) ? d.order : 0,
          createdAt: String(d.createdAt || '')
        });
      });
      list.sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt));
      state.players = list;
      render();
      if (activeSheetPlayerId) refreshOpenSheetHeader();
      if (activeCharSheetPlayerId) renderCharacterSheet();
    },
    (err) => {
      showNotice('Não foi possível carregar os jogadores. Verifique a conexão e recarregue a página.');
      handleFirestoreError(err, OperationType.LIST, 'players');
    }
  );

  const gamesQuery = query(collection(db, 'games'), where('ownerId', '==', user.uid));
  unsubGames = onSnapshot(
    gamesQuery,
    (snap) => {
      const list = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        let parsedPlayers = [];
        try {
          parsedPlayers = JSON.parse(d.playersSnapshot || '[]');
          if (!Array.isArray(parsedPlayers)) parsedPlayers = [];
        } catch (_) {
          parsedPlayers = [];
        }
        list.push({
          id: docSnap.id,
          gameNumber: Number(d.gameNumber) || 1,
          finishedAt: String(d.finishedAt || ''),
          multiplier: Number.isFinite(Number(d.multiplier)) ? Number(d.multiplier) : 0.25,
          scoreLimit:
            Number.isFinite(Number(d.scoreLimit)) && Number(d.scoreLimit) >= 1
              ? Number(d.scoreLimit)
              : DEFAULT_SCORE_LIMIT,
          hasWinner: Boolean(d.hasWinner),
          winnerId: String(d.winnerId || ''),
          winnerName: String(d.winnerName || ''),
          winnerScore: Number.isFinite(Number(d.winnerScore)) ? Number(d.winnerScore) : 0,
          othersCount: Number(d.othersCount) || 0,
          othersPointsSum: Number.isFinite(Number(d.othersPointsSum)) ? Number(d.othersPointsSum) : 0,
          othersTotal: Number.isFinite(Number(d.othersTotal)) ? Number(d.othersTotal) : 0,
          bustedSummary: String(d.bustedSummary || ''),
          players: parsedPlayers
        });
      });
      state.history = sortGamesChronologically(list);
      const validIds = new Set(state.history.map((g) => g.id));
      for (const id of selectedGameIds) {
        if (!validIds.has(id)) selectedGameIds.delete(id);
      }
      render();
    },
    (err) => {
      showNotice('Não foi possível carregar o histórico. Verifique a conexão e recarregue a página.');
      handleFirestoreError(err, OperationType.LIST, 'games');
    }
  );
}

function detachListeners() {
  unsubTable?.();
  unsubPlayers?.();
  unsubGames?.();
  unsubTable = null;
  unsubPlayers = null;
  unsubGames = null;
}

function resetLocalViewState() {
  state.multiplier = 0.25;
  state.scoreLimit = DEFAULT_SCORE_LIMIT;
  state.preferredWinnerId = '';
  state.finishedGameId = '';
  state.nextGameNumber = 1;
  state.nextColorIdx = 0;
  state.players = [];
  state.history = [];
  state.undoStack = [];
  historySubTab = 'games';
  settleSelectMode = false;
  selectedGameIds.clear();
  expandedGameIds.clear();
  expandedPlayerKeys.clear();
  syncMultiplierDisplay();
  syncLimitDisplay();
}

// ============================================================================
// Renderização da Mesa, Linha do Limite e Animação FLIP (200ms)
// ============================================================================
function createPlayerRowElement(player, options) {
  const { rankNumber, showLeaderState, isLeader, isCafe, isTiedOther, mult, othersTotal, limit } = options;
  const effectiveLimit = Number.isFinite(limit) && limit >= 1 ? limit : DEFAULT_SCORE_LIMIT;
  const pct = Math.max(0, Math.min(100, (player.score / effectiveLimit) * 100));
  const nearThreshold = roundClean(effectiveLimit * NEAR_LIMIT_RATIO);
  const isNearLimit = player.score >= nearThreshold;
  const char = getCharacterForPlayer(player);

  const subParts = [];
  if (player.rounds > 0) {
    subParts.push(`<span>${player.rounds} ${player.rounds === 1 ? 'rodada' : 'rodadas'}</span>`);
  }
  if (showLeaderState && !isCafe && !isLeader) {
    const multVal = roundClean(getCappedScore(player.score, effectiveLimit) * mult);
    subParts.push(`<span>${formatMultiplied(multVal)}</span>`);
  }
  if (isNearLimit) {
    const remaining = roundClean(effectiveLimit - player.score);
    let warnText = '';
    if (remaining > 0) warnText = `faltam ${formatPoints(remaining)}`;
    else if (remaining === 0) warnText = `chegou a ${formatPoints(effectiveLimit)}`;
    else warnText = `passou de ${formatPoints(effectiveLimit)}`;
    subParts.push(`<span class="player-near-limit">${escapeHtml(warnText)}</span>`);
  }

  const row = document.createElement('div');
  row.dataset.playerRowId = player.id;
  row.className = `player-row${isLeader ? ' is-leader' : ''}${isNearLimit ? ' is-near-limit' : ''}`;

  const rankHtml = showLeaderState && !isCafe
    ? `<span class="player-rank">${rankNumber}</span>`
    : '';

  const prizeHtml = isLeader
    ? `<span class="leader-prize">${escapeHtml(formatMultiplied(othersTotal))}</span>`
    : '';

  const roundsTrackText = formatRoundsTrack(player.roundScores);
  const roundsTrackHtml = roundsTrackText
    ? `<div class="player-rounds-track" aria-label="Rodadas: ${escapeHtml(roundsTrackText)}">${escapeHtml(roundsTrackText)}</div>`
    : '';

  const sublineHtml = subParts.length > 0
    ? `<div class="player-subline">${subParts.join('')}</div>`
    : '';

  const tieBarHtml = isTiedOther
    ? `<div class="tie-row-bar"><button type="button" data-action="pick-winner" data-id="${escapeHtml(player.id)}" class="tie-pick-btn">Definir líder</button></div>`
    : '';

  row.innerHTML = `
    <div class="player-row-body" data-row-id="${escapeHtml(player.id)}">
      ${rankHtml}
      <button
        type="button"
        class="player-portrait-btn"
        data-action="open-character"
        data-id="${escapeHtml(player.id)}"
        aria-label="Trocar personagem de ${escapeHtml(player.name)}"
      >
        <div class="portrait-box portrait-56${char.isRare ? ' is-color-rare' : ''}">
          ${isLeader ? flatCrownSvg() : ''}
          <div class="portrait-clip">
            <img class="portrait-img" src="${char.src}" alt="" />
          </div>
        </div>
      </button>
      <button
        type="button"
        class="player-row-trigger"
        data-action="open-score"
        data-id="${escapeHtml(player.id)}"
        aria-label="${escapeHtml(player.name)}, ${formatPoints(player.score)} pontos"
      >
        <div class="player-info">
          <div class="player-name-line">
            <span class="player-name">${escapeHtml(player.name)}</span>
            ${prizeHtml}
          </div>
          ${roundsTrackHtml}
          ${sublineHtml}
        </div>
        <div class="player-score">${renderFixedDigits(formatPoints(player.score))}</div>
      </button>
    </div>
    ${tieBarHtml}
    <div class="limit-line" aria-hidden="true">
      <div class="limit-line-fill" style="width:${pct}%;"></div>
    </div>
  `;

  return row;
}

function renderRoundEndingBanner(m) {
  const locked = Boolean(state.finishedGameId);
  if (locked || !m.isAwaitingRoundEnd) {
    roundEndingBanner.classList.add('hidden');
    roundEndingBanner.textContent = '';
    return;
  }

  const limitLabel = formatPoints(m.limit);
  const bustedNames = m.bustedPlayers.map((p) => p.name).join(', ');
  const verb = m.bustedPlayers.length === 1 ? 'atingiu' : 'atingiram';
  const pendingCount = m.pendingRoundPlayers.length;
  const pendingText = pendingCount === 1
    ? `falta 1 jogador fechar a rodada ${m.maxRounds}`
    : `faltam ${pendingCount} jogadores fecharem a rodada ${m.maxRounds}`;

  roundEndingBanner.textContent = `${bustedNames} ${verb} ${limitLabel} pontos · ${pendingText} para encerrar.`;
  roundEndingBanner.classList.remove('hidden');
}

function renderGameOverHero(m) {
  const locked = Boolean(state.finishedGameId);
  if (!locked || !m.hasBusted) {
    gameoverHero.classList.add('hidden');
    gameoverHero.innerHTML = '';
    return;
  }

  gameoverHero.classList.remove('hidden');
  const limitLabel = formatPoints(m.limit);
  const bustedNames = m.bustedPlayers
    .map((p) => `${p.name} (${formatPoints(p.score)})`)
    .join(', ');
  const bustedVerb = m.bustedPlayers.length === 1 ? 'Passou' : 'Passaram';

  if (m.winner) {
    const char = getCharacterForPlayer(m.winner);
    gameoverHero.innerHTML = `
      <div class="gameover-hero-top">
        <div class="gameover-portrait-wrap${char.isRare ? ' is-color-rare' : ''}">
          ${flatCrownSvg()}
          <div class="gameover-halftone">
            <img class="portrait-img" src="${char.src}" alt="" />
          </div>
        </div>
        <div class="gameover-copy">
          <span class="gameover-kicker">Fim da partida · vencedor</span>
          <h2 class="gameover-winner-name">${escapeHtml(m.winner.name)}</h2>
          <div class="gameover-prize-row">
            <span class="gameover-prize-val">${renderFixedDigits(formatMultiplied(m.othersTotal))}</span>
            <span class="gameover-kicker">${formatPoints(m.othersPointsSum)} × ${formatMultiplierValue(m.mult)}</span>
          </div>
        </div>
      </div>
      <div class="gameover-busted-line">${bustedVerb} do limite de ${escapeHtml(limitLabel)}: ${escapeHtml(bustedNames)}</div>
    `;
  } else {
    gameoverHero.innerHTML = `
      <div class="gameover-copy">
        <span class="gameover-kicker">Fim da partida</span>
        <h2 class="gameover-winner-name">Sem jogadores valendo</h2>
      </div>
      <div class="gameover-busted-line">${bustedVerb} do limite de ${escapeHtml(limitLabel)}: ${escapeHtml(bustedNames)}</div>
    `;
  }
}

function renderPlayers(m) {
  const locked = Boolean(state.finishedGameId);
  const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const prevTops = new Map();
  if (hasRenderedPlayersOnce && !prefersReduced) {
    playersContainerEl.querySelectorAll('[data-player-row-id]').forEach((el) => {
      prevTops.set(el.dataset.playerRowId, el.getBoundingClientRect().top);
    });
  }

  if (state.players.length === 0) {
    mesaDangerActions.classList.add('hidden');
    btnNewRoundFooter.classList.add('hidden');
    btnUndoFooter.classList.add('hidden');
    btnResetMesa.classList.add('hidden');
    playersContainerEl.innerHTML = `
      <div class="empty-mesa">
        <h2 class="empty-mesa-title">Nenhum jogador na mesa</h2>
        <p class="empty-mesa-text">Adicione os jogadores para começar.</p>
      </div>
    `;
    hasRenderedPlayersOnce = true;
    return;
  }

  mesaDangerActions.classList.toggle('hidden', !locked);
  btnNewRoundFooter.classList.toggle('hidden', !locked);
  btnUndoFooter.classList.toggle('hidden', !locked || state.undoStack.length === 0);
  btnResetMesa.classList.toggle('hidden', locked);
  btnResetMesa.disabled = !m.hasActivity;

  const showLeaderState = m.hasActivity;
  const fragment = document.createDocumentFragment();

  if (m.valendoRanked.length > 0) {
    const valendoList = document.createElement('div');
    valendoList.className = `players-list${m.valendoRanked.length >= 5 ? ' is-tablet-grid' : ''}`;

    m.valendoRanked.forEach((player, idx) => {
      const isLeader = showLeaderState && player.id === m.winnerId;
      const isTiedOther = showLeaderState && !isLeader && m.tiedValendoIds.includes(player.id);
      valendoList.appendChild(
        createPlayerRowElement(player, {
          rankNumber: idx + 1,
          showLeaderState,
          isLeader,
          isCafe: false,
          isTiedOther,
          mult: m.mult,
          othersTotal: m.othersTotal,
          limit: m.limit
        })
      );
    });
    fragment.appendChild(valendoList);
  } else {
    const note = document.createElement('div');
    note.className = 'empty-mesa';
    note.innerHTML = `<p class="empty-mesa-text">Nenhum jogador está marcando valendo. Toque em um jogador abaixo para mudar.</p>`;
    fragment.appendChild(note);
  }

  if (m.cafeRanked.length > 0) {
    const heading = document.createElement('h2');
    heading.className = 'section-heading';
    heading.textContent = 'Café com leite';
    fragment.appendChild(heading);

    const cafeList = document.createElement('div');
    cafeList.className = `players-list${m.cafeRanked.length >= 4 ? ' is-tablet-grid' : ''}`;

    m.cafeRanked.forEach((player) => {
      cafeList.appendChild(
        createPlayerRowElement(player, {
          rankNumber: 0,
          showLeaderState,
          isLeader: false,
          isCafe: true,
          isTiedOther: false,
          mult: m.mult,
          othersTotal: m.othersTotal,
          limit: m.limit
        })
      );
    });
    fragment.appendChild(cafeList);
  }

  playersContainerEl.innerHTML = '';
  playersContainerEl.appendChild(fragment);

  if (prevTops.size > 0 && !prefersReduced) {
    const moved = [];
    playersContainerEl.querySelectorAll('[data-player-row-id]').forEach((el) => {
      const prevTop = prevTops.get(el.dataset.playerRowId);
      if (prevTop === undefined) return;
      const newTop = el.getBoundingClientRect().top;
      const deltaY = prevTop - newTop;
      if (Math.abs(deltaY) > 1) {
        el.style.transition = 'none';
        el.style.transform = `translateY(${deltaY}px)`;
        moved.push(el);
      }
    });
    if (moved.length > 0) {
      void playersContainerEl.offsetHeight;
      moved.forEach((el) => {
        el.style.transition = 'transform 200ms ease';
        el.style.transform = '';
      });
    }
  }

  hasRenderedPlayersOnce = true;
}

// ============================================================================
// Histórico (toggle Partidas vs. Jogadores + seleção para otimização)
// ============================================================================
function renderHistoryGames() {
  const showSettleBar = activeTab === 'historico' && historySubTab === 'games' && settleSelectMode;
  historyGamesBar.classList.toggle('hidden', settleSelectMode);
  historySelectBar.classList.toggle('hidden', !settleSelectMode);
  historyFooter.classList.toggle('hidden', settleSelectMode);
  settleActionBar.classList.toggle('hidden', !showSettleBar);
  historyGamesSection.classList.toggle('has-settle-bar', showSettleBar);

  if (settleSelectMode) {
    const selectedCount = selectedGameIds.size;
    settleSelectionCount.textContent = `${selectedCount} ${selectedCount === 1 ? 'selecionada' : 'selecionadas'}`;
    btnOpenSettlement.disabled = selectedCount === 0;
  }

  historyListEl.innerHTML = state.history
    .map((game) => {
      const isSelected = selectedGameIds.has(game.id);
      const isOpen = !settleSelectMode && expandedGameIds.has(game.id);
      const multLabel = formatMultiplierValue(game.multiplier);
      const gameLimit = Number.isFinite(game.scoreLimit) && game.scoreLimit >= 1 ? game.scoreLimit : DEFAULT_SCORE_LIMIT;
      const gameLimitLabel = formatPoints(gameLimit);
      const compactScores = (game.players || [])
        .map((p) => `${p.name} ${formatPoints(p.score)}`)
        .join(' · ');

      if (settleSelectMode) {
        return `
          <article class="history-item${isSelected ? ' is-selected' : ''}">
            <button
              type="button"
              class="history-summary-btn"
              data-action="toggle-select"
              data-id="${escapeHtml(game.id)}"
              aria-pressed="${isSelected ? 'true' : 'false'}"
            >
              <span class="select-check-box${isSelected ? ' is-checked' : ''}" aria-hidden="true">
                ${isSelected
                  ? `<svg class="select-check-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5" /></svg>`
                  : ''}
              </span>
              <div class="history-summary-main">
                <div class="history-line-top">
                  <span class="history-winner">${game.hasWinner ? escapeHtml(game.winnerName) : 'Sem vencedor'}</span>
                  <span class="history-date">${escapeHtml(formatDateShort(game.finishedAt))}</span>
                </div>
                <div class="history-scores-preview">${escapeHtml(compactScores)}</div>
              </div>
              <div class="history-summary-right">
                <span class="history-value">${renderFixedDigits(formatMultiplied(game.othersTotal))}</span>
              </div>
            </button>
          </article>
        `;
      }

      const detailRows = (game.players || [])
        .map((p) => {
          const isCafe = p.mode === 'cafe';
          const isCappedCharge =
            !isCafe &&
            !p.isWinner &&
            p.score > gameLimit &&
            p.multiplied !== null &&
            Math.abs(Number(p.multiplied) - roundClean(getCappedScore(p.score, gameLimit) * game.multiplier)) < 0.01;
          const rightVal = p.multiplied !== null
            ? formatMultiplied(p.multiplied)
            : (p.isWinner ? `+${formatMultiplied(game.othersTotal)}` : '—');
          const roundsVal = Number.isInteger(p.rounds) ? p.rounds : 0;
          const tags = [];
          if (isCafe) tags.push('Café com leite');
          if (p.isBusted) tags.push(`${gameLimitLabel}+`);
          if (isCappedCharge) tags.push(`máx. ${gameLimitLabel}`);
          const suffix = tags.length > 0 ? ` (${tags.join(', ')})` : '';
          const roundsTrack = Array.isArray(p.roundScores) && p.roundScores.length > 0
            ? formatRoundsTrack(p.roundScores)
            : '';
          return `
            <div class="history-detail-row">
              <div class="history-detail-left">
                <span>${escapeHtml(p.name)}${escapeHtml(suffix)}</span>
                ${roundsTrack ? `<span class="history-detail-rounds">${escapeHtml(roundsTrack)}</span>` : ''}
              </div>
              <span class="history-detail-right">
                <span>${roundsVal}r</span>
                <span>${formatPoints(p.score)} pts</span>
                <span>${escapeHtml(rightVal)}</span>
              </span>
            </div>
          `;
        })
        .join('');

      return `
        <article class="history-item${isOpen ? ' is-open' : ''}">
          <button
            type="button"
            class="history-summary-btn"
            data-action="toggle-history"
            data-id="${escapeHtml(game.id)}"
            aria-expanded="${isOpen ? 'true' : 'false'}"
          >
            <div class="history-summary-main">
              <div class="history-line-top">
                <span class="history-winner">${game.hasWinner ? escapeHtml(game.winnerName) : 'Sem vencedor'}</span>
                <span class="history-date">${escapeHtml(formatDateShort(game.finishedAt))}</span>
              </div>
              <div class="history-scores-preview">${escapeHtml(compactScores)}</div>
            </div>
            <div class="history-summary-right">
              <span class="history-value">${renderFixedDigits(formatMultiplied(game.othersTotal))}</span>
              <svg class="history-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="m6 9 6 6 6-6" />
              </svg>
            </div>
          </button>

          <div class="history-details${isOpen ? '' : ' hidden'}">
            <div class="history-detail-meta">
              Partida ${game.gameNumber} · ${multLabel} por ponto · Limite ${escapeHtml(gameLimitLabel)} · Encerrou: ${escapeHtml(game.bustedSummary || '—')}
            </div>
            ${detailRows}
            <div class="history-detail-actions">
              <button type="button" class="btn-link" data-action="delete-history" data-id="${escapeHtml(game.id)}">Remover partida</button>
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

function renderHistoryPlayers() {
  const stats = computePlayerHistoryStats(state.history);
  if (stats.length === 0) {
    historyPlayersList.innerHTML = `
      <div class="empty-mesa">
        <p class="empty-mesa-text">Nenhum jogador registrado nas partidas encerradas.</p>
      </div>
    `;
    return;
  }

  historyPlayersList.innerHTML = stats
    .map((item) => {
      const isOpen = expandedPlayerKeys.has(item.key);
      const isNeg = item.netTotal < 0;
      const gamesWord = item.gamesCount === 1 ? 'partida' : 'partidas';
      const winsWord = item.wins === 1 ? 'vitória' : 'vitórias';

      const matchRows = item.entries
        .map((entry) => {
          const isCafe = entry.mode === 'cafe';
          const resultText = isCafe
            ? 'Café com leite'
            : formatSignedAmount(entry.delta);
          const tag = entry.isWinner ? 'Venceu' : isCafe ? 'Café com leite' : 'Valendo';
          return `
            <div class="history-detail-row">
              <div class="history-detail-left">
                <span>Partida ${entry.gameNumber} · ${escapeHtml(formatDateShort(entry.finishedAt))}</span>
                <span class="history-detail-rounds">${escapeHtml(tag)} · ${formatPoints(entry.score)} pts</span>
              </div>
              <span class="history-detail-right">
                <span>${escapeHtml(resultText)}</span>
              </span>
            </div>
          `;
        })
        .join('');

      return `
        <article class="history-item${isOpen ? ' is-open' : ''}">
          <button
            type="button"
            class="history-summary-btn"
            data-action="toggle-player-history"
            data-key="${escapeHtml(item.key)}"
            aria-expanded="${isOpen ? 'true' : 'false'}"
          >
            <div class="history-summary-main">
              <div class="history-line-top">
                <span class="history-winner">${escapeHtml(item.name)}</span>
                <span class="history-date">${item.gamesCount} ${gamesWord} · ${item.wins} ${winsWord}</span>
              </div>
              <div class="player-hist-meta">
                <span>Ganhou ${escapeHtml(formatMultiplied(item.wonTotal))}</span>
                <span>Perdeu ${escapeHtml(formatMultiplied(item.lostTotal))}</span>
              </div>
            </div>
            <div class="history-summary-right">
              <span class="player-hist-net${isNeg ? ' is-negative' : ''}">${renderFixedDigits(formatSignedAmount(item.netTotal))}</span>
              <svg class="history-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="m6 9 6 6 6-6" />
              </svg>
            </div>
          </button>

          <div class="history-details${isOpen ? '' : ' hidden'}">
            ${matchRows}
          </div>
        </article>
      `;
    })
    .join('');
}

function renderHistory() {
  const count = state.history.length;

  if (count === 0) {
    settleSelectMode = false;
    selectedGameIds.clear();
    historyControls.classList.add('hidden');
    historyGamesSection.classList.add('hidden');
    historyPlayersSection.classList.add('hidden');
    settleActionBar.classList.add('hidden');
    historyEmptyState.classList.remove('hidden');
    const activeLim = formatPoints(getActiveLimit());
    historyEmptyState.innerHTML = `
      <div class="empty-mesa">
        <h2 class="empty-mesa-title">Nenhuma partida encerrada</h2>
        <p class="empty-mesa-text">Quando alguém atingir ${escapeHtml(activeLim)} pontos e todos fecharem a rodada, o resultado aparece aqui.</p>
      </div>
    `;
    return;
  }

  historyEmptyState.classList.add('hidden');
  historyEmptyState.innerHTML = '';
  historyControls.classList.remove('hidden');

  const isGamesTab = historySubTab === 'games';
  btnHistoryTabGames.classList.toggle('active', isGamesTab);
  btnHistoryTabPlayers.classList.toggle('active', !isGamesTab);
  btnHistoryTabGames.setAttribute('aria-selected', isGamesTab ? 'true' : 'false');
  btnHistoryTabPlayers.setAttribute('aria-selected', !isGamesTab ? 'true' : 'false');

  historyGamesSection.classList.toggle('hidden', !isGamesTab);
  historyPlayersSection.classList.toggle('hidden', isGamesTab);

  if (isGamesTab) {
    renderHistoryGames();
  } else {
    settleActionBar.classList.add('hidden');
    renderHistoryPlayers();
  }
}

function render() {
  const m = computeGameMetrics();
  const locked = Boolean(state.finishedGameId);

  viewMesa.classList.toggle('hidden', activeTab !== 'mesa');
  viewHistorico.classList.toggle('hidden', activeTab !== 'historico');
  viewAjustes.classList.toggle('hidden', activeTab !== 'ajustes');

  navMesa.classList.toggle('active', activeTab === 'mesa');
  navHistorico.classList.toggle('active', activeTab === 'historico');
  navAjustes.classList.toggle('active', activeTab === 'ajustes');

  navMesa.setAttribute('aria-current', activeTab === 'mesa' ? 'page' : 'false');
  navHistorico.setAttribute('aria-current', activeTab === 'historico' ? 'page' : 'false');
  navAjustes.setAttribute('aria-current', activeTab === 'ajustes' ? 'page' : 'false');

  btnUndo.disabled = state.undoStack.length === 0;
  btnResetSettings.disabled = state.players.length === 0 || (!m.hasActivity && !locked);

  syncMultiplierDisplay();
  syncLimitDisplay();
  renderGameOverHero(m);
  renderRoundEndingBanner(m);
  renderPlayers(m);
  renderHistory();
}

// ============================================================================
// Painel de Confirmação
// ============================================================================
function openConfirmSheet({ title, description, confirmLabel, onConfirm }) {
  confirmSheetTitle.textContent = title;
  confirmSheetDesc.textContent = description;
  confirmAcceptBtn.textContent = confirmLabel;
  confirmCallback = onConfirm;
  confirmSheetBackdrop.classList.remove('hidden');
  confirmAcceptBtn.focus();
}

function closeConfirmSheet() {
  confirmCallback = null;
  confirmSheetBackdrop.classList.add('hidden');
}

confirmSheetClose.addEventListener('click', closeConfirmSheet);
confirmCancelBtn.addEventListener('click', closeConfirmSheet);
confirmSheetBackdrop.addEventListener('click', (e) => {
  if (e.target === confirmSheetBackdrop) closeConfirmSheet();
});
confirmAcceptBtn.addEventListener('click', async () => {
  const fn = confirmCallback;
  closeConfirmSheet();
  if (fn) await fn();
});

// ============================================================================
// Painel Teclado de pontos
// ============================================================================
function refreshOpenSheetHeader() {
  const player = state.players.find((p) => p.id === activeSheetPlayerId);
  if (!player) {
    closeScoreSheet();
    return;
  }
  const m = computeGameMetrics();
  const locked = Boolean(state.finishedGameId);
  const isCafe = player.mode === 'cafe';
  const isLeader = m.hasActivity && player.id === m.winnerId;
  const char = getCharacterForPlayer(player);

  sheetPortraitWrap.classList.toggle('is-color-rare', char.isRare);
  sheetPortraitWrap.innerHTML = `
    ${isLeader ? flatCrownSvg() : ''}
    <div class="portrait-clip">
      <img class="portrait-img" src="${char.src}" alt="" />
    </div>
  `;

  sheetPlayerName.textContent = player.name;
  sheetModeValendoBtn.classList.toggle('active', !isCafe);
  sheetModeCafeBtn.classList.toggle('active', isCafe);
  sheetRemovePlayerBtn.classList.toggle('hidden', locked);

  sheetScoringArea.classList.toggle('hidden', locked);
  sheetLockedNote.classList.toggle('hidden', !locked);
  updateSheetDisplay();
}

function updateSheetDisplay() {
  const player = state.players.find((p) => p.id === activeSheetPlayerId);
  if (!player) return;

  sheetRoundsCountEl.textContent = String(player.rounds);
  sheetRoundsDecBtn.disabled = player.rounds <= 0;
  sheetRoundsIncBtn.disabled = player.rounds >= 10000;

  const parsed = parseDecimalInput(sheetBuffer);
  const hasValidNumber = parsed !== null && !Number.isNaN(parsed) && parsed >= 0;
  const canAdd = hasValidNumber;
  const canSub = hasValidNumber && parsed > 0;

  if (!sheetBuffer) {
    sheetValueEl.innerHTML = renderFixedDigits('0');
    sheetValueEl.classList.add('is-empty');
  } else {
    sheetValueEl.innerHTML = renderFixedDigits(sheetBuffer);
    sheetValueEl.classList.remove('is-empty');
  }

  sheetBtnAdd.disabled = !canAdd;
  sheetBtnSub.disabled = !canSub;

  const activeLimit = getActiveLimit();
  const nextRounds = clamp(player.rounds + 1, 0, 10000);
  const simulateWith = (nextScore) =>
    evaluateRoundEnd(
      state.players.map((p) => (p.id === player.id ? { ...p, score: nextScore, rounds: nextRounds } : p)),
      activeLimit
    );

  if (hasValidNumber && parsed === 0) {
    const simZero = simulateWith(player.score);
    const endHint = simZero.isFinished ? ' · encerra' : '';
    sheetResultPreview.textContent = `${formatPoints(player.score)} → ${formatPoints(player.score)} (+1 rodada${endHint})`;
  } else if (hasValidNumber) {
    const nextAdd = roundClean(player.score + parsed);
    const nextSub = roundClean(player.score - parsed);
    const simAdd = simulateWith(nextAdd);
    const endHint = simAdd.isFinished ? ' · encerra' : (nextAdd >= activeLimit ? ' · estoura' : '');
    sheetResultPreview.textContent = `${formatPoints(player.score)} → ${formatPoints(nextAdd)}${endHint} (subtrair: ${formatPoints(nextSub)})`;
  } else {
    const roundsLabel = player.rounds > 0
      ? ` · ${player.rounds} ${player.rounds === 1 ? 'rodada' : 'rodadas'}`
      : '';
    sheetResultPreview.textContent = `${formatPoints(player.score)} pontos${roundsLabel}`;
  }
}

async function adjustPlayerRoundsOptimistic(delta) {
  if (!activeSheetPlayerId || state.finishedGameId) return;
  const player = state.players.find((p) => p.id === activeSheetPlayerId);
  if (!player) return;

  const prevRounds = player.rounds;
  const nextRounds = clamp(prevRounds + delta, 0, 10000);
  if (nextRounds === prevRounds) return;

  const prevScore = player.score;
  const prevRoundScores = Array.isArray(player.roundScores) ? [...player.roundScores] : [];
  const prevNextGameNumber = state.nextGameNumber;

  player.rounds = nextRounds;

  const activeLimit = getActiveLimit();
  const metricsAfter = computeGameMetrics(state.players, state.multiplier, state.preferredWinnerId, activeLimit);
  const willFinish = metricsAfter.isFinished && !state.finishedGameId;

  if (!willFinish) {
    updateSheetDisplay();
    render();
  }

  const user = await ensureSignedIn();
  if (!user) {
    player.rounds = prevRounds;
    updateSheetDisplay();
    render();
    return;
  }

  if (willFinish) {
    const createdHistoryId = makeId('g');
    const gameNum = state.nextGameNumber;
    const finishedAt = new Date().toISOString();
    const gamePayload = buildGameHistoryPayload(
      user.uid,
      gameNum,
      finishedAt,
      state.players,
      state.multiplier,
      state.preferredWinnerId,
      activeLimit
    );
    state.finishedGameId = createdHistoryId;
    state.nextGameNumber = gameNum + 1;
    closeScoreSheet();
    render();

    const batch = writeBatch(db);
    batch.update(doc(db, 'players', player.id), { rounds: nextRounds });
    batch.set(doc(db, 'games', createdHistoryId), gamePayload);
    batch.set(
      doc(db, 'tables', user.uid),
      buildTablePayload(user.uid, { finishedGameId: createdHistoryId, nextGameNumber: gameNum + 1 })
    );
    try {
      await batch.commit();
      state.undoStack.push({
        playerId: player.id,
        prevScore,
        prevRounds,
        prevRoundScores,
        createdHistoryId,
        prevNextGameNumber
      });
      if (state.undoStack.length > 50) state.undoStack.shift();
      hideNotice();
      render();
    } catch (err) {
      player.rounds = prevRounds;
      state.finishedGameId = '';
      state.nextGameNumber = prevNextGameNumber;
      render();
      showNotice('Não foi possível ajustar as rodadas. Tente de novo.');
      handleFirestoreError(err, OperationType.UPDATE, `players/${player.id}`);
    }
    return;
  }

  try {
    await updateDoc(doc(db, 'players', player.id), { rounds: nextRounds });
    hideNotice();
  } catch (err) {
    player.rounds = prevRounds;
    updateSheetDisplay();
    render();
    showNotice('Não foi possível ajustar as rodadas. Tente de novo.');
    handleFirestoreError(err, OperationType.UPDATE, `players/${player.id}`);
  }
}

sheetRoundsDecBtn.addEventListener('click', () => void adjustPlayerRoundsOptimistic(-1));
sheetRoundsIncBtn.addEventListener('click', () => void adjustPlayerRoundsOptimistic(+1));

function openScoreSheet(playerId) {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return;

  closeCharacterSheet();
  activeSheetPlayerId = playerId;
  sheetBuffer = '';
  refreshOpenSheetHeader();
  scoreSheetBackdrop.classList.remove('hidden');
}

function closeScoreSheet() {
  activeSheetPlayerId = null;
  sheetBuffer = '';
  scoreSheetBackdrop.classList.add('hidden');
}

function pushKeypadKey(key) {
  if (state.finishedGameId) return;
  if (key === 'backspace') {
    sheetBuffer = sheetBuffer.slice(0, -1);
    updateSheetDisplay();
    return;
  }
  if (key === ',' || key === '.') {
    if (sheetBuffer.includes(',')) return;
    sheetBuffer = sheetBuffer ? `${sheetBuffer},` : '0,';
    updateSheetDisplay();
    return;
  }
  if (/^[0-9]$/.test(key)) {
    if (sheetBuffer.length >= 7) return;
    sheetBuffer = sheetBuffer === '0' ? key : `${sheetBuffer}${key}`;
    updateSheetDisplay();
  }
}

sheetKeypad.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-key]');
  if (!btn) return;
  pushKeypadKey(btn.dataset.key);
});

async function setPlayerModeOptimistic(nextMode) {
  if (!activeSheetPlayerId) return;
  const player = state.players.find((p) => p.id === activeSheetPlayerId);
  if (!player || player.mode === nextMode) return;

  const prevMode = player.mode;
  player.mode = nextMode;
  refreshOpenSheetHeader();
  render();

  const user = await ensureSignedIn();
  if (!user) {
    player.mode = prevMode;
    refreshOpenSheetHeader();
    render();
    return;
  }

  try {
    await updateDoc(doc(db, 'players', player.id), { mode: nextMode });
    await syncFinishedHistoryInCloud(user.uid, state.players);
    hideNotice();
  } catch (err) {
    player.mode = prevMode;
    refreshOpenSheetHeader();
    render();
    showNotice('Não foi possível salvar a mudança de participação. Tente de novo.');
    handleFirestoreError(err, OperationType.UPDATE, `players/${player.id}`);
  }
}

sheetModeValendoBtn.addEventListener('click', () => void setPlayerModeOptimistic('valendo'));
sheetModeCafeBtn.addEventListener('click', () => void setPlayerModeOptimistic('cafe'));

// ============================================================================
// Painel Trocar personagem (separado do teclado de pontos, ao tocar na imagem)
// ============================================================================
function renderCharacterSheet() {
  const player = state.players.find((p) => p.id === activeCharSheetPlayerId);
  if (!player) {
    closeCharacterSheet();
    return;
  }

  const m = computeGameMetrics();
  const isLeader = m.hasActivity && player.id === m.winnerId;
  const isRareUnlocked = isLeader && charSheetRareUnlockedPlayerId === player.id;
  if (!isLeader && charSheetRareUnlockedPlayerId === player.id) {
    charSheetRareUnlockedPlayerId = null;
  }

  const char = getCharacterForPlayer(player);
  const currentBase = getBaseCharIndex(player.colorIdx);
  const otherUsed = state.players.filter((p) => p.id !== player.id).map((p) => p.colorIdx);
  const { usedByOthers, hasOverflow } = getAvailableCharacterIds(otherUsed, activeCharSheetGender);
  const genderIds = getCharacterIndicesByGender(activeCharSheetGender);

  charSheetPlayerName.textContent = player.name;
  charSheetSubtitle.textContent = char.isRare ? `Edição rara · ${char.title}` : char.title;

  charSheetPreview.classList.toggle('is-color-rare', char.isRare);
  charSheetPreview.innerHTML = `
    ${isLeader ? flatCrownSvg() : ''}
    <div class="portrait-clip">
      <img class="portrait-img" src="${char.src}" alt="" />
    </div>
  `;

  charGenderMBtn.classList.toggle('active', activeCharSheetGender === 'M');
  charGenderFBtn.classList.toggle('active', activeCharSheetGender === 'F');
  charGenderMBtn.setAttribute('aria-pressed', activeCharSheetGender === 'M' ? 'true' : 'false');
  charGenderFBtn.setAttribute('aria-pressed', activeCharSheetGender === 'F' ? 'true' : 'false');

  charSheetGrid.innerHTML = genderIds
    .map((id) => {
      const item = CHARACTERS[id];
      const isSelected = currentBase === id;
      const isRareSelected = isSelected && char.isRare;
      const showColored = isRareUnlocked || isRareSelected;
      const isTaken = !hasOverflow && usedByOthers.has(id);
      const tileSrc = showColored ? item.colorSrc : item.src;
      return `
        <button
          type="button"
          class="char-tile${isSelected ? ' is-selected' : ''}${showColored ? ' is-color-rare' : ''}${isTaken ? ' is-taken' : ''}"
          data-char-id="${id}"
          ${isTaken ? 'disabled' : ''}
          aria-pressed="${isSelected ? 'true' : 'false'}"
        >
          <div class="portrait-box char-tile-portrait${showColored ? ' is-color-rare' : ''}">
            <div class="portrait-clip">
              <img class="portrait-img" src="${tileSrc}" alt="" />
            </div>
          </div>
          <span class="char-tile-name">${escapeHtml(item.title)}</span>
          ${isTaken ? '<span class="char-tile-status">Em uso</span>' : ''}
        </button>
      `;
    })
    .join('');

  charSheetNote.classList.toggle('char-sheet-note-rare', isRareUnlocked);
  if (isRareUnlocked && hasOverflow) {
    charSheetNote.textContent = 'Edição colorida liberada! Escolha seu personagem (repetição liberada neste gênero).';
    charSheetNote.classList.remove('hidden');
  } else if (isRareUnlocked) {
    charSheetNote.textContent = 'Edição colorida liberada! Escolha qualquer personagem colorido disponível.';
    charSheetNote.classList.remove('hidden');
  } else if (hasOverflow) {
    charSheetNote.textContent = 'Todos deste gênero já estão em uso; repetição liberada.';
    charSheetNote.classList.remove('hidden');
  } else {
    charSheetNote.textContent = '';
    charSheetNote.classList.add('hidden');
  }
}

function openCharacterSheet(playerId) {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return;

  closeScoreSheet();
  charSheetRareUnlockedPlayerId = null;
  activeCharSheetPlayerId = playerId;
  activeCharSheetGender = getCharacterGender(player.colorIdx);
  renderCharacterSheet();
  characterSheetBackdrop.classList.remove('hidden');
}

function closeCharacterSheet() {
  activeCharSheetPlayerId = null;
  charSheetRareUnlockedPlayerId = null;
  characterSheetBackdrop.classList.add('hidden');
}

async function setPlayerCharacterOptimistic(nextIdx) {
  if (!activeCharSheetPlayerId) return;
  const player = state.players.find((p) => p.id === activeCharSheetPlayerId);
  if (!player || player.colorIdx === nextIdx) return;

  const prevIdx = player.colorIdx;
  player.colorIdx = nextIdx;
  activeCharSheetGender = getCharacterGender(nextIdx);
  renderCharacterSheet();
  render();

  const user = await ensureSignedIn();
  if (!user) {
    player.colorIdx = prevIdx;
    activeCharSheetGender = getCharacterGender(prevIdx);
    renderCharacterSheet();
    render();
    return;
  }

  try {
    await updateDoc(doc(db, 'players', player.id), { colorIdx: nextIdx });
    hideNotice();
  } catch (err) {
    player.colorIdx = prevIdx;
    activeCharSheetGender = getCharacterGender(prevIdx);
    renderCharacterSheet();
    render();
    showNotice('Não foi possível salvar o novo personagem. Tente de novo.');
    handleFirestoreError(err, OperationType.UPDATE, `players/${player.id}`);
  }
}

charGenderMBtn.addEventListener('click', () => {
  if (!activeCharSheetPlayerId) return;
  activeCharSheetGender = 'M';
  renderCharacterSheet();
});

charGenderFBtn.addEventListener('click', () => {
  if (!activeCharSheetPlayerId) return;
  activeCharSheetGender = 'F';
  renderCharacterSheet();
});

charSheetGrid.addEventListener('click', (e) => {
  const tile = e.target.closest('button[data-char-id]');
  if (!tile || tile.disabled || !activeCharSheetPlayerId) return;
  const player = state.players.find((p) => p.id === activeCharSheetPlayerId);
  if (!player) return;

  const chosenId = Number(tile.dataset.charId);
  const otherUsed = state.players.filter((p) => p.id !== player.id).map((p) => p.colorIdx);
  if (!canSelectCharacterBase(chosenId, otherUsed, activeCharSheetGender)) return;

  const m = computeGameMetrics();
  const isCurrentWinner = m.hasActivity && player.id === m.winnerId;
  const isRareUnlocked = isCurrentWinner && charSheetRareUnlockedPlayerId === player.id;

  // Normalmente escolhe azul; quando o evento raro de 1% é ativado, permite escolher qualquer colorido disponível
  const targetIdx = isRareUnlocked ? COLOR_CHAR_OFFSET + chosenId : chosenId;
  void setPlayerCharacterOptimistic(targetIdx);
});

charSheetRerollBtn.addEventListener('click', () => {
  if (!activeCharSheetPlayerId) return;
  const player = state.players.find((p) => p.id === activeCharSheetPlayerId);
  if (!player) return;

  const otherUsed = state.players.filter((p) => p.id !== player.id).map((p) => p.colorIdx);
  const m = computeGameMetrics();
  const isCurrentWinner = m.hasActivity && player.id === m.winnerId;
  const alreadyUnlocked = isCurrentWinner && charSheetRareUnlockedPlayerId === player.id;

  const nextIdx = rollNextCharacterIndex({
    currentColorIdx: player.colorIdx,
    otherColorIndices: otherUsed,
    isWinner: isCurrentWinner,
    gender: activeCharSheetGender,
    forceRare: alreadyUnlocked
  });

  if (isCurrentWinner && isColoredCharIdx(nextIdx)) {
    charSheetRareUnlockedPlayerId = player.id;
  }

  void setPlayerCharacterOptimistic(nextIdx);
});

charSheetClose.addEventListener('click', closeCharacterSheet);
characterSheetBackdrop.addEventListener('click', (e) => {
  if (e.target === characterSheetBackdrop) closeCharacterSheet();
});

sheetRemovePlayerBtn.addEventListener('click', () => {
  if (!activeSheetPlayerId || state.finishedGameId) return;
  const targetId = activeSheetPlayerId;
  const player = state.players.find((p) => p.id === targetId);
  if (!player) return;

  closeScoreSheet();
  openConfirmSheet({
    title: 'Remover jogador',
    description: `Remover ${player.name} apaga os pontos deste jogador na partida atual. O histórico de partidas anteriores continua salvo.`,
    confirmLabel: 'Remover jogador',
    onConfirm: async () => {
      const user = await ensureSignedIn();
      if (!user) return;

      const remaining = state.players.filter((p) => p.id !== targetId);
      const nextPref =
        state.preferredWinnerId === targetId
          ? (remaining.find((p) => p.mode === 'valendo')?.id || '')
          : state.preferredWinnerId;

      const activeLimit = getActiveLimit();
      const metricsAfter = computeGameMetrics(remaining, state.multiplier, nextPref, activeLimit);
      const willFinish = remaining.length > 0 && metricsAfter.isFinished && !state.finishedGameId;

      state.players = remaining;
      state.preferredWinnerId = nextPref;

      const batch = writeBatch(db);
      batch.delete(doc(db, 'players', targetId));

      if (willFinish) {
        const createdHistoryId = makeId('g');
        const gameNum = state.nextGameNumber;
        const finishedAt = new Date().toISOString();
        const gamePayload = buildGameHistoryPayload(
          user.uid,
          gameNum,
          finishedAt,
          remaining,
          state.multiplier,
          nextPref,
          activeLimit
        );
        state.finishedGameId = createdHistoryId;
        state.nextGameNumber = gameNum + 1;
        batch.set(doc(db, 'games', createdHistoryId), gamePayload);
        batch.set(
          doc(db, 'tables', user.uid),
          buildTablePayload(user.uid, {
            preferredWinnerId: nextPref,
            finishedGameId: createdHistoryId,
            nextGameNumber: gameNum + 1
          })
        );
      } else {
        batch.set(doc(db, 'tables', user.uid), buildTablePayload(user.uid, { preferredWinnerId: nextPref }));
      }

      render();
      try {
        await batch.commit();
        hideNotice();
      } catch (err) {
        showNotice('Não foi possível remover o jogador. Verifique a conexão e tente novamente.');
        handleFirestoreError(err, OperationType.DELETE, `players/${targetId}`);
      }
    }
  });
});

async function commitSheetScore(direction) {
  if (!activeSheetPlayerId || state.finishedGameId) return;
  const parsed = parseDecimalInput(sheetBuffer);
  if (parsed === null || Number.isNaN(parsed) || parsed < 0) return;

  const targetId = activeSheetPlayerId;
  const amount = roundClean(Math.abs(parsed));
  if (direction < 0 && amount === 0) return;

  const user = await ensureSignedIn();
  if (!user) return;

  const player = state.players.find((p) => p.id === targetId);
  if (!player) return;

  const prevScore = player.score;
  const prevRounds = player.rounds;
  const prevRoundScores = Array.isArray(player.roundScores) ? [...player.roundScores] : [];

  const signedDelta = direction > 0 ? amount : roundClean(-amount);
  const nextScore = clamp(roundClean(prevScore + signedDelta), -100000, 100000);
  const nextRounds = clamp(prevRounds + 1, 0, 10000);

  const rawNextRoundScores = [...prevRoundScores, signedDelta];
  const serializedRounds = serializeRoundScores(rawNextRoundScores);
  const nextRoundScores = parseRoundScores(serializedRounds);

  player.score = nextScore;
  player.rounds = nextRounds;
  player.roundScores = nextRoundScores;

  const activeLimit = getActiveLimit();
  const metricsAfter = computeGameMetrics(state.players, state.multiplier, state.preferredWinnerId, activeLimit);
  closeScoreSheet();

  let createdHistoryId = null;
  const prevNextGameNumber = state.nextGameNumber;

  if (metricsAfter.isFinished && !state.finishedGameId) {
    createdHistoryId = makeId('g');
    const gameNum = state.nextGameNumber;
    const finishedAt = new Date().toISOString();
    const gamePayload = buildGameHistoryPayload(
      user.uid,
      gameNum,
      finishedAt,
      state.players,
      state.multiplier,
      state.preferredWinnerId,
      activeLimit
    );
    state.finishedGameId = createdHistoryId;
    state.nextGameNumber = gameNum + 1;

    const batch = writeBatch(db);
    batch.update(doc(db, 'players', player.id), {
      score: nextScore,
      rounds: nextRounds,
      roundScores: serializedRounds
    });
    batch.set(doc(db, 'games', createdHistoryId), gamePayload);
    batch.set(
      doc(db, 'tables', user.uid),
      buildTablePayload(user.uid, { finishedGameId: createdHistoryId, nextGameNumber: gameNum + 1 })
    );
    render();
    try {
      await batch.commit();
      state.undoStack.push({
        playerId: player.id,
        prevScore,
        prevRounds,
        prevRoundScores,
        createdHistoryId,
        prevNextGameNumber
      });
      if (state.undoStack.length > 50) state.undoStack.shift();
      hideNotice();
      render();
    } catch (err) {
      player.score = prevScore;
      player.rounds = prevRounds;
      player.roundScores = prevRoundScores;
      state.finishedGameId = '';
      state.nextGameNumber = prevNextGameNumber;
      render();
      showNotice('Não foi possível salvar os pontos. Verifique a conexão e tente novamente.');
      handleFirestoreError(err, OperationType.WRITE, `players/${player.id}`);
    }
    return;
  }

  render();

  try {
    await updateDoc(doc(db, 'players', player.id), {
      score: nextScore,
      rounds: nextRounds,
      roundScores: serializedRounds
    });
    state.undoStack.push({
      playerId: player.id,
      prevScore,
      prevRounds,
      prevRoundScores,
      createdHistoryId: null,
      prevNextGameNumber
    });
    if (state.undoStack.length > 50) state.undoStack.shift();
    hideNotice();
    render();
  } catch (err) {
    player.score = prevScore;
    player.rounds = prevRounds;
    player.roundScores = prevRoundScores;
    render();
    showNotice('Não foi possível salvar os pontos. Verifique a conexão e tente novamente.');
    handleFirestoreError(err, OperationType.WRITE, `players/${player.id}`);
  }
}

sheetBtnAdd.addEventListener('click', () => void commitSheetScore(+1));
sheetBtnSub.addEventListener('click', () => void commitSheetScore(-1));
sheetCloseBtn.addEventListener('click', closeScoreSheet);
scoreSheetBackdrop.addEventListener('click', (e) => {
  if (e.target === scoreSheetBackdrop) closeScoreSheet();
});

// ============================================================================
// Painel Adicionar jogador
// ============================================================================
function renderAddCharPreview() {
  const char = CHARACTERS[getBaseCharIndex(addDraftCharIdx)];
  addCharPreview.innerHTML = `
    <div class="portrait-clip">
      <img class="portrait-img" src="${char.src}" alt="" />
    </div>
  `;
  addCharTitle.textContent = char.title;
  addGenderMBtn.classList.toggle('active', addDraftGender === 'M');
  addGenderFBtn.classList.toggle('active', addDraftGender === 'F');
  addGenderMBtn.setAttribute('aria-pressed', addDraftGender === 'M' ? 'true' : 'false');
  addGenderFBtn.setAttribute('aria-pressed', addDraftGender === 'F' ? 'true' : 'false');
}

function setAddMode(mode) {
  addDraftMode = mode;
  addModeValendoBtn.classList.toggle('active', mode === 'valendo');
  addModeCafeBtn.classList.toggle('active', mode === 'cafe');
}

function setAddGender(gender) {
  addDraftGender = gender === 'F' ? 'F' : 'M';
  const used = state.players.map((p) => p.colorIdx);
  addDraftCharIdx = pickBlueCharacterIndex(used, {
    gender: addDraftGender,
    avoidBaseIdx: addDraftCharIdx
  });
  renderAddCharPreview();
}

function openAddPlayerSheet() {
  const used = state.players.map((p) => p.colorIdx);
  addDraftCharIdx = pickBlueCharacterIndex(used);
  addDraftGender = getCharacterGender(addDraftCharIdx);
  setAddMode('valendo');
  newPlayerNameInput.value = '';
  renderAddCharPreview();
  addSheetBackdrop.classList.remove('hidden');
  setTimeout(() => newPlayerNameInput.focus(), 40);
}

function closeAddPlayerSheet() {
  addSheetBackdrop.classList.add('hidden');
}

btnOpenAddPlayer.addEventListener('click', openAddPlayerSheet);
addSheetClose.addEventListener('click', closeAddPlayerSheet);
addSheetBackdrop.addEventListener('click', (e) => {
  if (e.target === addSheetBackdrop) closeAddPlayerSheet();
});
addModeValendoBtn.addEventListener('click', () => setAddMode('valendo'));
addModeCafeBtn.addEventListener('click', () => setAddMode('cafe'));
addGenderMBtn.addEventListener('click', () => setAddGender('M'));
addGenderFBtn.addEventListener('click', () => setAddGender('F'));
btnAddReroll.addEventListener('click', () => {
  const used = state.players.map((p) => p.colorIdx);
  addDraftCharIdx = pickBlueCharacterIndex(used, {
    gender: addDraftGender,
    avoidBaseIdx: addDraftCharIdx
  });
  renderAddCharPreview();
});

addPlayerForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const rawName = newPlayerNameInput.value.trim().slice(0, 32);
  if (!rawName) {
    newPlayerNameInput.focus();
    return;
  }

  const user = await ensureSignedIn();
  if (!user) return;

  const mode = addDraftMode;
  const playerId = makeId('p');
  const charIdx = addDraftCharIdx;
  const order = state.players.length > 0 ? Math.max(...state.players.map((p) => p.order)) + 1 : 0;

  const newPlayerDoc = {
    ownerId: user.uid,
    name: rawName,
    score: 0,
    rounds: 0,
    roundScores: '[]',
    mode,
    colorIdx: charIdx,
    order,
    createdAt: new Date().toISOString()
  };

  const nextPreferred = !state.preferredWinnerId && mode === 'valendo' ? playerId : state.preferredWinnerId;
  closeAddPlayerSheet();

  const batch = writeBatch(db);
  batch.set(doc(db, 'players', playerId), newPlayerDoc);
  batch.set(
    doc(db, 'tables', user.uid),
    buildTablePayload(user.uid, {
      preferredWinnerId: nextPreferred,
      nextColorIdx: state.nextColorIdx + 1
    })
  );

  try {
    await batch.commit();
    hideNotice();
  } catch (err) {
    showNotice('Não foi possível adicionar o jogador. Verifique a conexão e tente novamente.');
    handleFirestoreError(err, OperationType.CREATE, `players/${playerId}`);
  }
});

// ============================================================================
// Painel Valor por ponto
// ============================================================================
function openMultSheet() {
  multInput.value = formatMultiplierValue(state.multiplier);
  multSheetBackdrop.classList.remove('hidden');
  setTimeout(() => {
    multInput.focus();
    multInput.select();
  }, 40);
}

function closeMultSheet() {
  multSheetBackdrop.classList.add('hidden');
}

btnTopMultiplier.addEventListener('click', openMultSheet);
btnSettingsMultiplier.addEventListener('click', openMultSheet);
multSheetClose.addEventListener('click', closeMultSheet);
multCancelBtn.addEventListener('click', closeMultSheet);
multSheetBackdrop.addEventListener('click', (e) => {
  if (e.target === multSheetBackdrop) closeMultSheet();
});

multForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const val = parseDecimalInput(multInput.value);
  if (val === null || Number.isNaN(val) || val < 0) {
    multInput.focus();
    multInput.select();
    return;
  }
  const clean = clamp(roundClean(val), 0, 10000);
  closeMultSheet();

  if (clean === state.multiplier) return;

  const user = await ensureSignedIn();
  if (!user) return;

  state.multiplier = clean;
  render();

  await persistTableConfig(user.uid, { multiplier: clean });
  await syncFinishedHistoryInCloud(user.uid, state.players, clean, state.preferredWinnerId);
});

// ============================================================================
// Painel Limite da partida
// ============================================================================
function syncLimitPresetButtons(rawVal) {
  const parsed = parseDecimalInput(rawVal);
  limitPresets.querySelectorAll('button[data-limit]').forEach((btn) => {
    const presetVal = Number(btn.dataset.limit);
    const isActive = parsed !== null && !Number.isNaN(parsed) && roundClean(parsed) === presetVal;
    btn.classList.toggle('active', isActive);
  });
}

function showLimitError(msg) {
  limitError.textContent = msg;
  limitError.classList.remove('hidden');
}

function clearLimitError() {
  limitError.textContent = '';
  limitError.classList.add('hidden');
}

function openLimitSheet() {
  const formatted = String(roundClean(getActiveLimit())).replace('.', ',');
  limitInput.value = formatted;
  clearLimitError();
  syncLimitPresetButtons(formatted);
  limitSheetBackdrop.classList.remove('hidden');
  setTimeout(() => {
    limitInput.focus();
    limitInput.select();
  }, 40);
}

function closeLimitSheet() {
  clearLimitError();
  limitSheetBackdrop.classList.add('hidden');
}

btnSettingsLimit.addEventListener('click', openLimitSheet);
btnMesaLimit.addEventListener('click', openLimitSheet);
limitSheetClose.addEventListener('click', closeLimitSheet);
limitCancelBtn.addEventListener('click', closeLimitSheet);
limitSheetBackdrop.addEventListener('click', (e) => {
  if (e.target === limitSheetBackdrop) closeLimitSheet();
});

limitPresets.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-limit]');
  if (!btn) return;
  limitInput.value = btn.dataset.limit;
  clearLimitError();
  syncLimitPresetButtons(limitInput.value);
});

limitInput.addEventListener('input', () => {
  clearLimitError();
  syncLimitPresetButtons(limitInput.value);
});

async function saveScoreLimit(cleanLimit, { finalizeActiveMatch = false } = {}) {
  const user = await ensureSignedIn();
  if (!user) return;

  const prevLimit = state.scoreLimit;
  const prevFinishedId = state.finishedGameId;
  const prevNextGameNumber = state.nextGameNumber;

  if (finalizeActiveMatch && !state.finishedGameId) {
    const createdHistoryId = makeId('g');
    const gameNum = state.nextGameNumber;
    const finishedAt = new Date().toISOString();
    const gamePayload = buildGameHistoryPayload(
      user.uid,
      gameNum,
      finishedAt,
      state.players,
      state.multiplier,
      state.preferredWinnerId,
      cleanLimit
    );

    state.scoreLimit = cleanLimit;
    state.finishedGameId = createdHistoryId;
    state.nextGameNumber = gameNum + 1;
    render();

    const batch = writeBatch(db);
    batch.set(doc(db, 'games', createdHistoryId), gamePayload);
    batch.set(
      doc(db, 'tables', user.uid),
      buildTablePayload(user.uid, {
        scoreLimit: cleanLimit,
        finishedGameId: createdHistoryId,
        nextGameNumber: gameNum + 1
      })
    );

    try {
      await batch.commit();
      hideNotice();
    } catch (err) {
      state.scoreLimit = prevLimit;
      state.finishedGameId = prevFinishedId;
      state.nextGameNumber = prevNextGameNumber;
      render();
      showNotice('Não foi possível salvar o novo limite. Verifique a conexão e tente novamente.');
      handleFirestoreError(err, OperationType.WRITE, `tables/${user.uid}`);
    }
    return;
  }

  state.scoreLimit = cleanLimit;
  render();
  await persistTableConfig(user.uid, { scoreLimit: cleanLimit });
}

limitForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const val = parseDecimalInput(limitInput.value);
  if (val === null || Number.isNaN(val) || val < 1 || val > 100000) {
    showLimitError('Digite um limite entre 1 e 100.000 pontos.');
    limitInput.focus();
    limitInput.select();
    return;
  }

  const clean = clamp(roundClean(val), 1, 100000);
  closeLimitSheet();

  if (clean === getActiveLimit()) return;

  if (!state.finishedGameId) {
    const evalAfter = evaluateRoundEnd(state.players, clean);
    if (evalAfter.isFinished) {
      const names = evalAfter.bustedPlayers.map((p) => `${p.name} (${formatPoints(p.score)})`).join(', ');
      const limitLabel = formatPoints(clean);
      const verb = evalAfter.bustedPlayers.length === 1 ? 'já atingiu' : 'já atingiram';
      openConfirmSheet({
        title: 'Alterar limite e encerrar',
        description: `${names} ${verb} ${limitLabel} pontos e todos estão na mesma rodada. Salvar o limite em ${limitLabel} encerra a partida atual e grava o resultado no histórico.`,
        confirmLabel: 'Salvar e encerrar',
        onConfirm: async () => {
          await saveScoreLimit(clean, { finalizeActiveMatch: true });
        }
      });
      return;
    }
  }

  await saveScoreLimit(clean);
});

// ============================================================================
// Teclado físico
// ============================================================================
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!settlementSheetBackdrop.classList.contains('hidden')) return closeSettlementSheet();
    if (!confirmSheetBackdrop.classList.contains('hidden')) return closeConfirmSheet();
    if (!limitSheetBackdrop.classList.contains('hidden')) return closeLimitSheet();
    if (!multSheetBackdrop.classList.contains('hidden')) return closeMultSheet();
    if (!addSheetBackdrop.classList.contains('hidden')) return closeAddPlayerSheet();
    if (!characterSheetBackdrop.classList.contains('hidden')) return closeCharacterSheet();
    if (!scoreSheetBackdrop.classList.contains('hidden')) return closeScoreSheet();
    return;
  }
  if (scoreSheetBackdrop.classList.contains('hidden')) return;
  if (e.key === 'Backspace') {
    e.preventDefault();
    pushKeypadKey('backspace');
  } else if (e.key === 'Enter') {
    e.preventDefault();
    void commitSheetScore(+1);
  } else if (e.key === ',' || e.key === '.') {
    e.preventDefault();
    pushKeypadKey(',');
  } else if (/^[0-9]$/.test(e.key)) {
    e.preventDefault();
    pushKeypadKey(e.key);
  }
});

// ============================================================================
// Interações na lista de jogadores, Desfazer, Nova rodada e Histórico
// ============================================================================
playersContainerEl.addEventListener('click', async (e) => {
  const pickBtn = e.target.closest('button[data-action="pick-winner"]');
  if (pickBtn) {
    const id = pickBtn.dataset.id;
    const prevPref = state.preferredWinnerId;
    state.preferredWinnerId = id;
    render();

    const user = await ensureSignedIn();
    if (!user) {
      state.preferredWinnerId = prevPref;
      render();
      return;
    }
    await persistTableConfig(user.uid, { preferredWinnerId: id });
    await syncFinishedHistoryInCloud(user.uid, state.players, state.multiplier, id);
    return;
  }

  const charBtn = e.target.closest('button[data-action="open-character"]');
  if (charBtn) {
    openCharacterSheet(charBtn.dataset.id);
    return;
  }

  const openBtn = e.target.closest('button[data-action="open-score"]');
  if (openBtn) {
    openScoreSheet(openBtn.dataset.id);
    return;
  }

  const rowBody = e.target.closest('.player-row-body');
  if (rowBody && rowBody.dataset.rowId) {
    openScoreSheet(rowBody.dataset.rowId);
  }
});

async function performUndo() {
  if (state.undoStack.length === 0) return;
  const user = await ensureSignedIn();
  if (!user) return;

  const last = state.undoStack.pop();
  const player = state.players.find((p) => p.id === last.playerId);

  if (player) {
    player.score = last.prevScore;
    player.rounds = last.prevRounds;
    player.roundScores = Array.isArray(last.prevRoundScores) ? [...last.prevRoundScores] : [];
  }
  if (last.createdHistoryId) {
    state.finishedGameId = '';
    state.nextGameNumber = last.prevNextGameNumber;
  }
  render();

  const batch = writeBatch(db);
  if (player) {
    batch.update(doc(db, 'players', last.playerId), {
      score: last.prevScore,
      rounds: last.prevRounds,
      roundScores: serializeRoundScores(player.roundScores)
    });
  }
  if (last.createdHistoryId) {
    batch.delete(doc(db, 'games', last.createdHistoryId));
    batch.set(
      doc(db, 'tables', user.uid),
      buildTablePayload(user.uid, {
        finishedGameId: '',
        nextGameNumber: last.prevNextGameNumber
      })
    );
  }

  try {
    await batch.commit();
    hideNotice();
  } catch (err) {
    showNotice('Não foi possível desfazer o último lance. Verifique a conexão e tente novamente.');
    handleFirestoreError(err, OperationType.WRITE, `players/${last.playerId}`);
  }
}

btnUndo.addEventListener('click', () => void performUndo());
btnUndoFooter.addEventListener('click', () => void performUndo());

async function executeNewRound() {
  const user = await ensureSignedIn();
  if (!user) return;

  state.players.forEach((p) => {
    p.score = 0;
    p.rounds = 0;
    p.roundScores = [];
  });
  const firstValendo = state.players.find((p) => p.mode === 'valendo');
  state.finishedGameId = '';
  state.preferredWinnerId = firstValendo ? firstValendo.id : '';
  state.undoStack = [];
  activeTab = 'mesa';
  render();

  const batch = writeBatch(db);
  state.players.forEach((p) => {
    batch.update(doc(db, 'players', p.id), { score: 0, rounds: 0, roundScores: '[]' });
  });
  batch.set(
    doc(db, 'tables', user.uid),
    buildTablePayload(user.uid, {
      finishedGameId: '',
      preferredWinnerId: state.preferredWinnerId
    })
  );

  try {
    await batch.commit();
    hideNotice();
  } catch (err) {
    showNotice('Não foi possível zerar o placar. Verifique a conexão e tente novamente.');
    handleFirestoreError(err, OperationType.WRITE, `tables/${user.uid}`);
  }
}

function requestResetScores() {
  const m = computeGameMetrics();
  if (!m.hasActivity && !state.finishedGameId) return;
  if (state.finishedGameId) {
    void executeNewRound();
    return;
  }
  openConfirmSheet({
    title: 'Zerar placar',
    description: 'Zerar placar apaga todos os pontos e rodadas da partida em andamento. Os jogadores e o histórico anterior continuam salvos.',
    confirmLabel: 'Zerar placar',
    onConfirm: executeNewRound
  });
}

btnResetMesa.addEventListener('click', requestResetScores);
btnResetSettings.addEventListener('click', requestResetScores);
btnNewRoundFooter.addEventListener('click', () => void executeNewRound());

function enterSettleSelectMode() {
  settleSelectMode = true;
  selectedGameIds.clear();
  // Pré-seleciona partidas de hoje se houver, para agilizar o acerto da noite
  const now = new Date();
  state.history.forEach((g) => {
    if (isSameLocalDay(g.finishedAt, now)) {
      selectedGameIds.add(g.id);
    }
  });
  renderHistory();
}

function exitSettleSelectMode() {
  settleSelectMode = false;
  selectedGameIds.clear();
  renderHistory();
}

function openSettlementSheet() {
  const selectedGames = state.history.filter((g) => selectedGameIds.has(g.id));
  if (selectedGames.length === 0) return;

  const result = computeOptimalTransfers(selectedGames);
  const gamesLabel = `${result.gamesCount} ${result.gamesCount === 1 ? 'partida selecionada' : 'partidas selecionadas'}`;
  const transfersLabel =
    result.transfers.length === 0
      ? 'tudo zerado'
      : `${result.transfers.length} ${result.transfers.length === 1 ? 'transferência' : 'transferências'}`;
  settlementSummary.textContent = `${gamesLabel} · ${transfersLabel}`;

  if (result.transfers.length === 0) {
    settlementTransfersList.innerHTML = `
      <div class="settlement-empty">
        Nenhuma transferência necessária. Todos os saldos ficaram zerados nas partidas selecionadas.
      </div>
    `;
  } else {
    settlementTransfersList.innerHTML = result.transfers
      .map(
        (t) => `
          <div class="transfer-row">
            <div class="transfer-parties">
              <span class="transfer-from">${escapeHtml(t.from)}</span>
              <span class="transfer-arrow" aria-hidden="true">→</span>
              <span class="transfer-to">${escapeHtml(t.to)}</span>
            </div>
            <span class="transfer-amount">${renderFixedDigits(formatMultiplied(t.amount))}</span>
          </div>
        `
      )
      .join('');
  }

  if (result.balances.length > 0) {
    settlementBalancesBlock.classList.remove('hidden');
    settlementBalancesList.innerHTML = result.balances
      .map((b) => {
        const isNeg = b.net < 0;
        return `
          <div class="balance-row">
            <span>${escapeHtml(b.name)}</span>
            <span class="balance-val${isNeg ? ' is-negative' : ''}">${escapeHtml(formatSignedAmount(b.net))}</span>
          </div>
        `;
      })
      .join('');
  } else {
    settlementBalancesBlock.classList.add('hidden');
    settlementBalancesList.innerHTML = '';
  }

  const copyLines = [
    `Acerto — Mexe Mexe Master (${result.gamesCount} ${result.gamesCount === 1 ? 'partida' : 'partidas'})`
  ];
  if (result.transfers.length === 0) {
    copyLines.push('Tudo zerado — nenhuma transferência necessária.');
  } else {
    result.transfers.forEach((t) => {
      copyLines.push(`- ${t.from} -> ${t.to}: ${formatMultiplied(t.amount)}`);
    });
  }
  lastSettlementCopyText = copyLines.join('\n');
  settlementCopyBtn.textContent = 'Copiar acerto';
  settlementSheetBackdrop.classList.remove('hidden');
}

function closeSettlementSheet() {
  settlementSheetBackdrop.classList.add('hidden');
}

btnHistoryTabGames.addEventListener('click', () => {
  if (historySubTab === 'games') return;
  historySubTab = 'games';
  renderHistory();
});

btnHistoryTabPlayers.addEventListener('click', () => {
  if (historySubTab === 'players') return;
  historySubTab = 'players';
  settleSelectMode = false;
  selectedGameIds.clear();
  renderHistory();
});

btnStartSettle.addEventListener('click', enterSettleSelectMode);
btnCancelSettle.addEventListener('click', exitSettleSelectMode);

btnSelectToday.addEventListener('click', () => {
  const now = new Date();
  selectedGameIds.clear();
  state.history.forEach((g) => {
    if (isSameLocalDay(g.finishedAt, now)) {
      selectedGameIds.add(g.id);
    }
  });
  renderHistory();
});

btnSelectAll.addEventListener('click', () => {
  selectedGameIds.clear();
  state.history.forEach((g) => selectedGameIds.add(g.id));
  renderHistory();
});

btnSelectNone.addEventListener('click', () => {
  selectedGameIds.clear();
  renderHistory();
});

btnOpenSettlement.addEventListener('click', openSettlementSheet);
settlementSheetClose.addEventListener('click', closeSettlementSheet);
settlementCloseBtn.addEventListener('click', closeSettlementSheet);
settlementSheetBackdrop.addEventListener('click', (e) => {
  if (e.target === settlementSheetBackdrop) closeSettlementSheet();
});

settlementCopyBtn.addEventListener('click', async () => {
  if (!lastSettlementCopyText) return;
  let copied = false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(lastSettlementCopyText);
      copied = true;
    }
  } catch (_) {}

  if (!copied) {
    try {
      const ta = document.createElement('textarea');
      ta.value = lastSettlementCopyText;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      copied = document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (_) {}
  }

  settlementCopyBtn.textContent = copied ? 'Copiado' : 'Erro ao copiar';
  setTimeout(() => {
    settlementCopyBtn.textContent = 'Copiar acerto';
  }, 1800);
});

historyListEl.addEventListener('click', async (e) => {
  const selectBtn = e.target.closest('button[data-action="toggle-select"]');
  if (selectBtn) {
    const id = selectBtn.dataset.id;
    if (selectedGameIds.has(id)) selectedGameIds.delete(id);
    else selectedGameIds.add(id);
    renderHistory();
    return;
  }

  const delBtn = e.target.closest('button[data-action="delete-history"]');
  if (delBtn) {
    const id = delBtn.dataset.id;
    openConfirmSheet({
      title: 'Remover partida',
      description: 'Remover partida apaga este registro do histórico e do saldo por jogador.',
      confirmLabel: 'Remover partida',
      onConfirm: async () => {
        const user = await ensureSignedIn();
        if (!user) return;
        expandedGameIds.delete(id);
        selectedGameIds.delete(id);
        try {
          await deleteDoc(doc(db, 'games', id));
          if (state.finishedGameId === id) {
            await persistTableConfig(user.uid, { finishedGameId: '' });
          }
          hideNotice();
        } catch (err) {
          showNotice('Não foi possível remover a partida. Verifique a conexão e tente novamente.');
          handleFirestoreError(err, OperationType.DELETE, `games/${id}`);
        }
      }
    });
    return;
  }

  const toggleBtn = e.target.closest('button[data-action="toggle-history"]');
  if (toggleBtn) {
    const id = toggleBtn.dataset.id;
    if (expandedGameIds.has(id)) expandedGameIds.delete(id);
    else expandedGameIds.add(id);
    renderHistory();
  }
});

historyPlayersList.addEventListener('click', (e) => {
  const togglePlayerBtn = e.target.closest('button[data-action="toggle-player-history"]');
  if (!togglePlayerBtn) return;
  const key = togglePlayerBtn.dataset.key;
  if (!key) return;
  if (expandedPlayerKeys.has(key)) expandedPlayerKeys.delete(key);
  else expandedPlayerKeys.add(key);
  renderHistory();
});

btnClearHistory.addEventListener('click', () => {
  openConfirmSheet({
    title: 'Limpar histórico',
    description: 'Limpar histórico apaga todas as partidas encerradas e zera o saldo por jogador. A mesa atual não muda.',
    confirmLabel: 'Limpar histórico',
    onConfirm: async () => {
      const user = await ensureSignedIn();
      if (!user) return;
      expandedGameIds.clear();
      selectedGameIds.clear();
      expandedPlayerKeys.clear();
      settleSelectMode = false;
      const batch = writeBatch(db);
      state.history.forEach((g) => {
        batch.delete(doc(db, 'games', g.id));
      });
      batch.set(
        doc(db, 'tables', user.uid),
        buildTablePayload(user.uid, { nextGameNumber: 1, finishedGameId: '' })
      );
      try {
        await batch.commit();
        hideNotice();
      } catch (err) {
        showNotice('Não foi possível limpar o histórico. Verifique a conexão e tente novamente.');
        handleFirestoreError(err, OperationType.DELETE, 'games');
      }
    }
  });
});

// ============================================================================
// Navegação inferior e inicialização do Auth
// ============================================================================
function setActiveTab(tab) {
  activeTab = tab;
  if (tab !== 'historico' && settleSelectMode) {
    settleSelectMode = false;
    selectedGameIds.clear();
  }
  window.scrollTo({ top: 0 });
  render();
}

navMesa.addEventListener('click', () => setActiveTab('mesa'));
navHistorico.addEventListener('click', () => setActiveTab('historico'));
navAjustes.addEventListener('click', () => setActiveTab('ajustes'));

onAuthStateChanged(auth, (user) => {
  currentUser = user;
  renderSettingsAuth();
  if (user) {
    hideNotice();
    attachListeners(user);
  } else {
    detachListeners();
    resetLocalViewState();
    if (isEmbeddedPreview()) {
      showNotice('Para entrar com Google e salvar seus jogos, abra o aplicativo no navegador.', {
        showStandaloneLink: true
      });
    }
    render();
  }
});

renderSettingsAuth();
render();
