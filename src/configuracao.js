/**
 * Carregamento e validação das variáveis de ambiente.
 * Todas as decisões de configuração passam por aqui.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

dotenv.config({ path: path.join(ROOT_DIR, '.env'), quiet: true });
dotenv.config({ path: path.join(ROOT_DIR, '.env.local'), override: true, quiet: true });

const text = (value, fallback = '') => {
  const parsed = String(value ?? '').trim();
  return parsed.length > 0 ? parsed : fallback;
};

const integer = (value, fallback) => {
  const parsed = Number.parseInt(String(value ?? '').trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const flag = (value, fallback = false) => {
  const parsed = String(value ?? '').trim().toLowerCase();
  if (!parsed) return fallback;
  return ['1', 'true', 'yes', 'sim', 'on', 'ativado'].includes(parsed);
};

const idList = (value) =>
  String(value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => /^\d{15,25}$/.test(entry));

const httpUrl = (value, fallback) => {
  const raw = text(value, fallback);
  try {
    const parsed = new URL(raw);
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.toString() : fallback;
  } catch {
    return fallback;
  }
};

const host = text(process.env.MC_HOST, 'minecraft-vida-boa.aternos.me');
const port = integer(process.env.MC_PORT, 41547);

// Como a janela do navegador automático deve aparecer:
//  - visible (padrão): janela real na tela — é o único modo em que o anúncio
//    recompensado da Aternos terminou e liberou o início nos testes;
//  - offscreen: janela real fora da tela (não aparece), mas o anúncio NÃO foi
//    liberado nos testes — mantido apenas para diagnóstico;
//  - headless: sem janela nenhuma (o anúncio também NÃO é liberado).
const aternosWindowMode = (() => {
  const raw = text(process.env.ATERNOS_WINDOW_MODE, '').toLowerCase();
  if (['visible', 'offscreen', 'headless'].includes(raw)) return raw;
  return flag(process.env.ATERNOS_HEADLESS, false) ? 'headless' : 'visible';
})();

export const config = Object.freeze({
  discord: {
    token: text(process.env.DISCORD_TOKEN),
    clientId: text(process.env.DISCORD_CLIENT_ID),
    guildId: text(process.env.DISCORD_GUILD_ID),
    autoDeploy: flag(process.env.AUTO_DEPLOY_COMMANDS, true),
  },
  server: {
    name: text(process.env.SERVER_NAME, 'Minecraft Vida Boa'),
    host,
    port,
    address: port === 25565 ? host : `${host}:${port}`,
    timeoutMs: integer(process.env.MC_TIMEOUT_MS, 7000),
    retries: Math.min(integer(process.env.MC_QUERY_RETRIES, 1) - 1, 5),
    maxPlayersFallback: 20,
  },
  aternos: {
    panelUrl: httpUrl(process.env.ATERNOS_PANEL_URL, 'https://aternos.org/server/'),
    autoStart: flag(process.env.ATERNOS_AUTO_START, true),
    username: text(process.env.ATERNOS_USERNAME),
    password: String(process.env.ATERNOS_PASSWORD ?? ''),
    serverId: text(process.env.ATERNOS_SERVER_ID),
    windowMode: aternosWindowMode,
    headless: aternosWindowMode === 'headless',
    muteAudio: flag(process.env.ATERNOS_MUTE_AUDIO, false),
    browserPath: text(process.env.ATERNOS_BROWSER_PATH),
    startTimeoutMs: integer(process.env.ATERNOS_START_TIMEOUT_MS, 240_000),
  },
  panel: {
    channelId: text(process.env.PANEL_CHANNEL_ID),
    notifyChannelId: text(process.env.NOTIFY_CHANNEL_ID),
    adminRoleId: text(process.env.ADMIN_ROLE_ID),
    ownerIds: idList(process.env.OWNER_IDS),
    thumbnailUrl: httpUrl(process.env.PANEL_THUMBNAIL_URL, ''),
  },
  // Avisos separados no canal (nova solicitação, online, offline, encerrada).
  // Desligados por padrão: o painel é a única mensagem, editada nas transições.
  notifications: {
    enabled: flag(process.env.NOTIFY_MESSAGES_ENABLED, false),
  },
  timing: {
    pollIntervalMs: integer(process.env.POLL_INTERVAL_MS, 60_000),
    fastPollIntervalMs: integer(process.env.FAST_POLL_INTERVAL_MS, 15_000),
    cacheTtlMs: integer(process.env.CACHE_TTL_MS, 8_000),
    panelRefreshMs: integer(process.env.PANEL_REFRESH_MS, 300_000),
    startConfirmTtlMs: integer(process.env.START_CONFIRM_TTL_MS, 900_000),
    startAvailabilityTtlMs: integer(process.env.START_AVAILABILITY_TTL_MS, 1_200_000),
  },
  storage: {
    dataDir: path.resolve(ROOT_DIR, text(process.env.DATA_DIR, './data')),
  },
  logLevel: text(process.env.LOG_LEVEL, 'info').toLowerCase(),
});

export function assertDiscordConfig() {
  if (!config.discord.token) {
    throw new Error(
      'DISCORD_TOKEN ausente! Copia .env.example pra .env e cola o token do bot aí.',
    );
  }
  if (!config.discord.clientId) {
    throw new Error('DISCORD_CLIENT_ID ausente no .env! Ele é o Application ID do bot.');
  }
  return config;
}
