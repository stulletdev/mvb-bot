/**
 * Constantes compartilhadas do MVB Bot.
 */

/** Estados possíveis do servidor exibidos no painel. */
export const STATES = Object.freeze({
  ONLINE: 'online',
  OFFLINE: 'offline',
  STARTING: 'starting',
  UNKNOWN: 'unknown',
});

/** Identificadores dos botões (custom_id). Prefixo evita colisões. */
export const BUTTON_IDS = Object.freeze({
  START: 'mvb:start',
  REFRESH: 'mvb:refresh',
  COPY_IP: 'mvb:copy-ip',
  CONFIRM: 'mvb:confirm',
  CANCEL: 'mvb:cancel',
});

/** Estados de uma solicitação de inicialização. */
export const REQUEST_STATUS = Object.freeze({
  PENDING: 'pending',
  CONFIRMED: 'confirmed',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
  FAILED: 'failed',
});

/** Tema visual por estado (emoji, rótulo e cor de destaque do Container). */
export const THEME = Object.freeze({
  [STATES.ONLINE]: { emoji: '🟢', label: 'Online', color: 0x57f287, tone: 'success' },
  [STATES.OFFLINE]: { emoji: '🔴', label: 'Offline', color: 0xed4245, tone: 'danger' },
  [STATES.STARTING]: { emoji: '🟡', label: 'Iniciando', color: 0xfee75c, tone: 'warning' },
  [STATES.UNKNOWN]: { emoji: '⚠️', label: 'Sem resposta', color: 0x95a5a6, tone: 'neutral' },
});

/** Cores usadas em avisos efêmeros. */
export const NOTICE_COLORS = Object.freeze({
  success: 0x57f287,
  warning: 0xfee75c,
  danger: 0xed4245,
  info: 0x5865f2,
  neutral: 0x95a5a6,
});

export const BRAND = Object.freeze({
  name: 'Minecraft Vida Boa',
  short: 'MVB',
  tagline: 'Aqui é Vida Boa — bora jogar!',
});

/** Emojis do painel, centralizados para facilitar ajustes. */
export const EMOJI = Object.freeze({
  city: '🌆',
  status: '🟢',
  control: '🎮',
  start: '🟢',
  refresh: '🔄',
  copy: '📋',
  confirm: '✅',
  cancel: '✖️',
  link: '🔗',
  clock: '⏳',
  players: '👥',
  warning: '⚠️',
  error: '❌',
  shield: '🛡️',
});
