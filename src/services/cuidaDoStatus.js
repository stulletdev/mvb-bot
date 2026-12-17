/**
 * Monitoramento do servidor: cache, single-flight e loop de verificação.
 *
 * - Consultas simultâneas são unificadas (uma única consulta em andamento).
 * - O loop fica mais rápido enquanto existe uma inicialização em andamento.
 * - Emite "update" a cada consulta concluída, com o que mudou.
 */
import { EventEmitter } from 'node:events';
import { queryServer } from './minecraft.js';

export function snapshotChanged(previous, next) {
  if (!previous || !next) return true;
  return (
    previous.state !== next.state ||
    previous.players !== next.players ||
    previous.maxPlayers !== next.maxPlayers ||
    previous.version !== next.version ||
    previous.motd !== next.motd ||
    previous.state === 'online' ||
    (previous.error?.code ?? null) !== (next.error?.code ?? null)
  );
}

export class StatusService extends EventEmitter {
  #snapshot = null;
  #inflight = null;
  #loopTimer = null;
  #stopped = true;
  #fastUntil = 0;
  #lastQueryAt = 0;
  #nextTickAt = 0;
  #queryCount = 0;

  constructor({ config, store, logger }) {
    super();
    this.config = config;
    this.store = store;
    this.logger = logger.child('status');

    // Recupera o último snapshot persistido (para o painel não "piscar" no boot).
    const persisted = store.state.status;
    if (persisted && persisted.checkedAt) {
      this.#snapshot = {
        state: persisted.state ?? 'unknown',
        online: persisted.state === 'online',
        players: persisted.players ?? null,
        maxPlayers: persisted.maxPlayers ?? null,
        version: persisted.version ?? null,
        motd: persisted.motd ?? null,
        latency: persisted.latency ?? null,
        checkedAt: persisted.checkedAt,
        error: persisted.errorCode ? { kind: 'unknown', code: persisted.errorCode, message: '' } : null,
      };
      this.#lastQueryAt = persisted.checkedAt;
    }
  }

  get snapshot() {
    return this.#snapshot;
  }

  get queryCount() {
    return this.#queryCount;
  }

  get isRunning() {
    return !this.#stopped;
  }

  get nextTickAt() {
    return this.#nextTickAt;
  }

  get fastPolling() {
    return Date.now() < this.#fastUntil;
  }

  /** Duração da janela de polling acelerado. */
  escalate(durationMs) {
    const until = Date.now() + Math.max(durationMs, this.config.timing.fastPollIntervalMs);
    this.#fastUntil = Math.max(this.#fastUntil, until);
  }

  /** Faz o loop verificar novamente em breve (ex.: após confirmar um início). */
  rescheduleSoon(delayMs = 800) {
    if (this.#stopped) return;
    if (this.#loopTimer) clearTimeout(this.#loopTimer);
    this.#schedule(Math.max(0, delayMs));
  }

  /**
   * Consulta o servidor respeitando cache e single-flight.
   * @param {{ force?: boolean, reason?: string }} [options]
   */
  async query({ force = false, reason = 'manual' } = {}) {
    const now = Date.now();
    if (!force && this.#snapshot && now - this.#lastQueryAt < this.config.timing.cacheTtlMs) {
      return this.#snapshot;
    }
    if (this.#inflight) return this.#inflight;

    this.#inflight = this.#runQuery(reason).finally(() => {
      this.#inflight = null;
    });
    return this.#inflight;
  }

  async #runQuery(reason) {
    const previous = this.#snapshot;
    const startedAt = Date.now();
    let next;
    try {
      next = await queryServer({
        host: this.config.server.host,
        port: this.config.server.port,
        timeoutMs: this.config.server.timeoutMs,
        retries: this.config.server.retries,
        logger: this.logger,
      });
    } catch (error) {
      // Camada extra de segurança: nunca derrubar o bot por falha de consulta.
      this.logger.error(`Deu ruim na consulta (inesperado): ${error?.stack ?? error}`);
      next = {
        state: 'unknown',
        online: false,
        players: null,
        maxPlayers: null,
        version: null,
        motd: null,
        latency: null,
        checkedAt: Date.now(),
        error: { kind: 'unknown', code: 'EUNKNOWN', message: 'Erro interno na consulta' },
      };
    }

    this.#snapshot = next;
    this.#lastQueryAt = next.checkedAt;
    this.#queryCount += 1;

    this.store.update((state) => {
      state.status = {
        state: next.state,
        players: next.players,
        maxPlayers: next.maxPlayers,
        version: next.version,
        motd: next.motd,
        latency: next.latency,
        checkedAt: next.checkedAt,
        errorCode: next.error?.code ?? null,
      };
    });

    const changed = snapshotChanged(previous, next);
    const summary =
      next.state === 'online'
        ? `🟢 online (${next.players ?? 0}/${next.maxPlayers ?? 0})`
        : next.state === 'offline'
          ? `🔴 offline (${next.error?.code ?? 'sem código'})`
          : `⚠️ sem resposta (${next.error?.code ?? 'sem código'})`;
    this.logger.info(
      `Consulta [${reason}] em ${Date.now() - startedAt}ms → ${summary}${changed ? ' • olha, mudou!' : ''}`,
    );

    this.emit('update', { snapshot: next, previous, changed, reason });
    return next;
  }

  start() {
    if (!this.#stopped) return;
    this.#stopped = false;
    this.logger.info(
      `👀 De olho no servidor (${this.config.server.host}:${this.config.server.port}) — checando a cada ${Math.round(this.config.timing.pollIntervalMs / 1000)}s`,
    );
    void this.#tick('inicial');
  }

  stop() {
    this.#stopped = true;
    if (this.#loopTimer) clearTimeout(this.#loopTimer);
    this.#loopTimer = null;
    this.#nextTickAt = 0;
  }

  async #tick(reason) {
    if (this.#stopped) return;
    this.#nextTickAt = 0;
    try {
      await this.query({ force: true, reason });
    } catch (error) {
      this.logger.error(`Deu ruim no ciclo de monitoramento: ${error?.message ?? error}`);
    }
    if (this.#stopped) return;
    const delay = this.fastPolling
      ? this.config.timing.fastPollIntervalMs
      : this.config.timing.pollIntervalMs;
    this.#schedule(delay);
  }

  #schedule(delay) {
    if (this.#stopped) return;
    if (this.#loopTimer) clearTimeout(this.#loopTimer);
    this.#nextTickAt = Date.now() + delay;
    this.#loopTimer = setTimeout(() => {
      this.#loopTimer = null;
      void this.#tick('loop');
    }, delay);
    this.#loopTimer.unref?.();
  }
}
