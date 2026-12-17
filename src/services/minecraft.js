/**
 * Consulta real ao protocolo de status do Minecraft (Java Edition).
 *
 * Importante: uma FALHA DE CONEXÃO não é tratada como servidor offline.
 *  - "offline"  → houve recusa/inexistência comprovada do serviço (ex.: ECONNREFUSED, ENOTFOUND).
 *  - "unknown"  → timeout, erro de rede temporário, resposta inválida etc. O estado é indeterminado.
 */
import mc from 'minecraft-server-util';

const { status: queryStatus } = mc;

/** Códigos de erro de socket que comprovam ausência de serviço no destino. */
const OFFLINE_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'ENODATA',
  'ECONNRESET',
  'EPIPE',
  'ERR_SOCKET_CLOSED',
  'ERR_STREAM_DESTROYED',
]);

const TIMEOUT_CODES = new Set([
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
  'ERR_SOCKET_TIMEOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'ETIMEOUT',
]);

const NETWORK_CODES = new Set([
  'EAI_AGAIN',
  'EAI_FAIL',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENETDOWN',
  'EADDRNOTAVAIL',
]);

const TIMEOUT_MESSAGE = /timeout|timed out|server is offline or unreachable/i;
const OFFLINE_MESSAGE = /socket closed|socket hang up|connection (closed|reset|refused)|econnrefused|enotfound/i;
const PROTOCOL_MESSAGE = /malformed|unexpected|packet|json|ping payload|invalid|wrong|must be|assert/i;

function extractCode(error) {
  if (!error) return null;
  return (
    error.code ??
    error.errno ??
    error.cause?.code ??
    error.errors?.[0]?.code ??
    null
  );
}

/**
 * Classifica um erro da consulta.
 * @returns {{ kind: 'offline'|'timeout'|'network'|'protocol'|'unknown', code: string, message: string }}
 */
export function classifyQueryError(error) {
  if (!error) {
    return {
      kind: 'offline',
      code: 'ECONNCLOSED',
      message: 'A conexão foi encerrada antes de qualquer resposta do servidor.',
    };
  }

  const code = extractCode(error);
  const rawMessage = typeof error === 'string' ? error : error.message ?? String(error);
  const message = rawMessage.slice(0, 200);

  if (code && OFFLINE_CODES.has(code)) {
    return { kind: 'offline', code, message };
  }
  if (code && TIMEOUT_CODES.has(code)) {
    return { kind: 'timeout', code, message };
  }
  if (code && NETWORK_CODES.has(code)) {
    return { kind: 'network', code, message };
  }

  if (TIMEOUT_MESSAGE.test(message)) {
    return { kind: 'timeout', code: code ?? 'ETIMEDOUT', message };
  }
  if (typeof error === 'object' && error.name === 'AbortError') {
    return { kind: 'timeout', code: 'ETIMEDOUT', message };
  }
  if (PROTOCOL_MESSAGE.test(message)) {
    return { kind: 'protocol', code: code ?? 'EPROTO', message };
  }
  if (OFFLINE_MESSAGE.test(message)) {
    return { kind: 'offline', code: code ?? 'ECONNCLOSED', message };
  }

  return { kind: 'unknown', code: code ?? 'EUNKNOWN', message: message || 'Falha desconhecida' };
}

/** Remove códigos de formatação do Minecraft (§a, §l...) para analisar o texto. */
function stripFormatting(value) {
  return String(value ?? '').replace(/§./g, '');
}

/**
 * Detecta a resposta de "servidor desligado" do proxy da Aternos.
 *
 * Quando o servidor está hibernando/desligado, o proxy da Aternos ainda
 * responde ao ping de status como se fosse um servidor online, porém com:
 *   version.name = "§c● Offline" (protocol -1)
 *   motd         = "This server is offline. Get this server more RAM for free! > craft.link/ram"
 *
 * Essa resposta é uma prova de que o servidor está offline e não pode ser
 * exibida como 🟢 ONLINE.
 */
export function isOfflinePlaceholderResponse(response) {
  if (!response) return false;
  const version = stripFormatting(response.version?.name).trim().toLowerCase();
  const motd = `${response.motd?.clean ?? ''}\n${stripFormatting(response.motd?.raw)}`.toLowerCase();

  const versionSaysOffline = /(^|[^a-z])offline$/.test(version);
  const motdSaysOffline =
    /this server is offline/.test(motd) ||
    /server is offline/.test(motd) ||
    /craft\.link\/ram/.test(motd);

  return versionSaysOffline || motdSaysOffline;
}

function cleanMotd(value) {
  if (typeof value !== 'string') return null;
  // Remove códigos de cor legados (§a, §l...) e caracteres de controle.
  // eslint-disable-next-line no-control-regex
  const clean = value.replace(/§./g, '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  return clean.length > 90 ? `${clean.slice(0, 87)}...` : clean;
}

function toCount(value, fallback = null) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return fallback;
  return Math.floor(number);
}

export function offlineResult({ error, checkedAt = Date.now() }) {
  return {
    state: 'offline',
    online: false,
    players: null,
    maxPlayers: null,
    version: null,
    motd: null,
    latency: null,
    checkedAt,
    error,
  };
}

export function unknownResult({ error, checkedAt = Date.now() }) {
  return {
    state: 'unknown',
    online: false,
    players: null,
    maxPlayers: null,
    version: null,
    motd: null,
    latency: null,
    checkedAt,
    error,
  };
}

function withHardTimeout(promise, ms) {
  let timer;
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('Tempo limite da consulta excedido'), { code: 'ETIMEDOUT' })), ms);
  });
  return Promise.race([promise, guard]).finally(() => clearTimeout(timer));
}

/**
 * Executa uma única consulta ao servidor.
 * @param {{ host: string, port: number, timeoutMs: number }} options
 */
export async function probeOnce({ host, port, timeoutMs, logger }) {
  const checkedAt = Date.now();
  try {
    const response = await withHardTimeout(
      queryStatus(host, port, { timeout: timeoutMs, enableSRV: false }),
      timeoutMs + 1500,
    );

    // O proxy da Aternos responde ao ping mesmo com o servidor desligado,
    // informando "This server is offline". Isso é offline comprovado.
    if (isOfflinePlaceholderResponse(response)) {
      return offlineResult({
        error: {
          kind: 'offline',
          code: 'ATERNOS_OFFLINE',
          message: 'A Aternos respondeu que o servidor está desligado (hibernando).',
        },
        checkedAt,
      });
    }

    const players = toCount(response?.players?.online, 0);
    const maxPlayers = toCount(response?.players?.max, 0);
    const version = typeof response?.version?.name === 'string' ? response.version.name.slice(0, 60) : null;
    const latency = Number.isFinite(response?.roundTripLatency) ? Math.round(response.roundTripLatency) : null;

    return {
      state: 'online',
      online: true,
      players,
      maxPlayers,
      version,
      motd: cleanMotd(response?.motd?.clean ?? response?.motd?.raw),
      latency,
      checkedAt,
      error: null,
    };
  } catch (error) {
    const classified = classifyQueryError(error);
    logger?.debug?.(`Consulta falhou: [${classified.kind}/${classified.code}] ${classified.message}`);
    if (classified.kind === 'offline') {
      return offlineResult({ error: classified, checkedAt });
    }
    return unknownResult({ error: classified, checkedAt });
  }
}

/**
 * Consulta com tentativas extras APENAS para falhas indeterminadas.
 * Falhas que comprovam offline retornam imediatamente.
 *
 * @param {{ host: string, port: number, timeoutMs: number, retries?: number, logger?: object }} options
 */
export async function queryServer({ host, port, timeoutMs, retries = 0, logger }) {
  let result;
  const attempts = Math.max(0, Math.min(retries, 5)) + 1;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    result = await probeOnce({ host, port, timeoutMs, logger });
    if (result.state !== 'unknown') return result;
    if (attempt < attempts) {
      logger?.debug?.(`Consulta indeterminada (${result.error?.code}). Nova tentativa ${attempt + 1}/${attempts}...`);
      await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
    }
  }

  return result;
}
