/**
 * Fluxo de inicialização do servidor.
 *
 * Modos:
 *  - AUTOMÁTICO (AternosService habilitado): ao clicar em "Iniciar servidor",
 *    o bot aciona o painel da Aternos em um navegador (anúncio + Iniciar),
 *    confirma a solicitação sozinho quando a Aternos aceita e segue verificando.
 *  - MANUAL (fallback quando o automático está desligado): um administrador
 *    liga o servidor no painel da Aternos e confirma aqui.
 *
 * Regras que valem nos dois modos:
 *  - O bot NUNCA afirma que o servidor está iniciado sem confirmação real via
 *    protocolo do Minecraft (estado ONLINE comprovado).
 *  - Cliques simultâneos são serializados por um Mutex e solicitações duplicadas
 *    são bloqueadas por verificação de solicitação ativa + cooldown por usuário.
 */
import { randomBytes } from 'node:crypto';
import { REQUEST_STATUS, STATES } from '../constants.js';
import { isRequestActive } from '../ui/panel.js';
import { Cooldown, Mutex } from '../utils/lock.js';

const USER_COOLDOWN_MS = 8_000;

export class StartFlow {
  #lock = new Mutex();
  #cooldown = new Cooldown(USER_COOLDOWN_MS);
  #autoController = null;

  constructor({ config, store, statusService, panelService, announcer, logger, aternos = null }) {
    this.config = config;
    this.store = store;
    this.statusService = statusService;
    this.panelService = panelService;
    this.announcer = announcer;
    this.aternos = aternos;
    this.logger = logger.child('start');
  }

  /** O início automático está disponível nesta instância? */
  get autoStartEnabled() {
    return Boolean(this.aternos?.enabled);
  }

  /** Solicitação ativa (pendente ou confirmada e dentro do prazo). */
  get activeRequest() {
    const request = this.store.state.startRequest;
    return isRequestActive(request) ? request : null;
  }

  // ─────────────────────────────────────────────────────────────────────
  //  Ações públicas (chamadas por botões e comandos)
  // ─────────────────────────────────────────────────────────────────────

  /**
   * Botão "Iniciar servidor" / comando /iniciar.
   * @returns {Promise<{ outcome: 'online'|'unknown'|'starting'|'requested'|'cooldown', snapshot: object, request?: object, remainingMs?: number }>}
   */
  async requestStart({ user, source = 'panel' }) {
    return this.#lock.run(async () => {
      // 1) Consulta real e recente ao servidor (não decide com cache antigo).
      const snapshot = await this.statusService.query({ force: true, reason: `start-request:${source}` });

      // 2) Já está online? Nunca inicia de novo.
      if (snapshot.state === STATES.ONLINE) {
        const active = this.store.state.startRequest;
        if (active && isRequestActive(active) && active.status !== REQUEST_STATUS.COMPLETED) {
          // Já estamos dentro do lock — usa a versão interna para não travar.
          await this.#completeRequestLocked(active, snapshot);
        }
        return { outcome: 'online', snapshot };
      }

      // 3) Falha de conexão não comprova offline → não cria solicitação.
      if (snapshot.state === STATES.UNKNOWN) {
        return { outcome: 'unknown', snapshot };
      }

      // 4) Já existe uma inicialização em andamento?
      const active = this.activeRequest;
      if (active) {
        return { outcome: 'starting', request: active, snapshot };
      }
      if (this.store.state.startRequest) {
        // Registro antigo (expirado/cancelado) — limpa antes de seguir.
        this.store.update((state) => {
          state.startRequest = null;
        });
      }

      // 5) Proteção contra cliques repetidos do mesmo usuário.
      const remaining = this.#cooldown.consume(String(user.id), USER_COOLDOWN_MS);
      if (remaining > 0) {
        return { outcome: 'cooldown', remainingMs: remaining, snapshot };
      }

      // 6) Cria a solicitação (pendente de confirmação manual ou início automático).
      const autoStart = this.autoStartEnabled;
      const now = Date.now();
      const request = {
        id: randomBytes(6).toString('hex'),
        status: REQUEST_STATUS.PENDING,
        requestedBy: user.id,
        requestedAt: now,
        expiresAt: now + this.config.timing.startConfirmTtlMs,
        confirmedBy: null,
        confirmedAt: null,
        source,
        ...(autoStart ? { autoStart: true } : {}),
      };
      this.store.update((state) => {
        state.startRequest = request;
        state.stats.startsRequested = (state.stats.startsRequested ?? 0) + 1;
      });
      await this.store.flush();

      // Verificação acelerada enquanto a solicitação estiver pendente
      // (se o servidor subir por qualquer caminho, o bot percebe rápido).
      this.statusService.escalate(Math.max(1_000, request.expiresAt - now));
      this.statusService.rescheduleSoon(900);

      if (autoStart) {
        this.logger.info(`Solicitação ${request.id} criada por ${user.tag ?? user.id} (${source}); início automático acionado.`);
      } else {
        this.logger.info(`Solicitação ${request.id} criada por ${user.tag ?? user.id} (${source}); aguardando confirmação manual.`);
      }

      // Modo manual: avisa os administradores sem travar a resposta ao usuário.
      // Modo automático: nenhum aviso é publicado no canal — o solicitante já
      // recebe a resposta efêmera com o passo a passo do início automático.
      if (!autoStart) {
        this.announcer.notifyStartRequested(request).catch((error) => {
          this.logger.warn(`Falha ao notificar administradores: ${error?.message ?? error}`);
        });
      }

      // Dispara o navegador da Aternos em segundo plano (não bloqueia o clique).
      if (autoStart) this.#launchAutoStart(request);

      return { outcome: 'requested', request, snapshot };
    });
  }

  /**
   * Admin confirma que ligou o servidor no painel da Aternos.
   * A partir daqui o bot acelera a verificação até comprovar ONLINE.
   */
  async confirmStart({ user }) {
    return this.#lock.run(async () => {
      const request = this.store.state.startRequest;
      if (!request) return { outcome: 'none' };

      if (!isRequestActive(request)) {
        await this.#endRequest(request, {
          outcome: request.status === REQUEST_STATUS.CONFIRMED ? 'timeout' : 'expired',
          note: 'O prazo da solicitação terminou.',
          actorId: user.id,
        });
        return { outcome: 'expired', request };
      }

      if (request.status === REQUEST_STATUS.CONFIRMED) {
        return { outcome: 'already-confirmed', request };
      }

      const now = Date.now();
      const updated = {
        ...request,
        status: REQUEST_STATUS.CONFIRMED,
        confirmedBy: user.id,
        confirmedAt: now,
        // Nova janela de espera pela disponibilidade real do servidor.
        expiresAt: now + this.config.timing.startAvailabilityTtlMs,
      };
      this.store.update((state) => {
        state.startRequest = updated;
      });
      await this.store.flush();

      this.statusService.escalate(this.config.timing.startAvailabilityTtlMs);
      this.statusService.rescheduleSoon(600);
      this.logger.info(`Solicitação ${updated.id} confirmada por ${user.tag ?? user.id}; aguardando o servidor responder.`);

      return { outcome: 'confirmed', request: updated };
    });
  }

  /** Admin (ou autor da solicitação) cancela a espera. */
  async cancelStart({ user, source = 'panel' }) {
    return this.#lock.run(async () => {
      const request = this.store.state.startRequest;
      if (!request) return { outcome: 'none' };
      const actorId = user.id;
      await this.#endRequest(request, {
        outcome: 'cancelled',
        note: 'A solicitação foi cancelada antes de o servidor ficar disponível.',
        actorId,
      });
      this.logger.info(`Solicitação ${request.id} cancelada por ${user.tag ?? user.id} (${source}).`);
      return { outcome: 'cancelled', request };
    });
  }

  /** Aborta um início automático em andamento (ex.: no desligamento do bot). */
  shutdown() {
    this.#abortAutoStart();
  }

  // ─────────────────────────────────────────────────────────────────────
  //  Reação às consultas de status
  // ─────────────────────────────────────────────────────────────────────

  /** Chamado a cada consulta concluída pelo StatusService. */
  async handleUpdate({ snapshot, previous, reason }) {
    const request = this.store.state.startRequest;
    const now = Date.now();

    // Solicitação ativa?
    if (request) {
      if (!isRequestActive(request, now)) {
        await this.#lock.run(async () => {
          const current = this.store.state.startRequest;
          if (!current || current.id !== request.id || isRequestActive(current)) return;
          await this.#endRequest(current, {
            outcome: current.status === REQUEST_STATUS.CONFIRMED ? 'timeout' : 'expired',
            note:
              current.status === REQUEST_STATUS.CONFIRMED
                ? 'O servidor não ficou disponível dentro do prazo após a confirmação. Verifique o painel da Aternos.'
                : 'Ninguém confirmou o início dentro do prazo. Se o servidor estiver ligado, use **Iniciar servidor** novamente.',
          });
        });
        return;
      }

      // Servidor respondeu de verdade → conclui a solicitação e anuncia.
      if (snapshot.state === STATES.ONLINE) {
        await this.#completeRequest(request, snapshot);
        return;
      }

      // Continua offline/indeterminado com solicitação ativa: o painel já reflete STARTING.
      if (snapshot.state === STATES.OFFLINE && request.status === REQUEST_STATUS.CONFIRMED && reason !== 'inicial') {
        this.logger.debug(`Solicitação ${request.id} confirmada, mas o servidor ainda não respondeu (${snapshot.error?.code ?? 'offline'}).`);
      }
      return;
    }

    // Sem solicitação ativa: anuncia apenas transições orgânicas relevantes.
    if (!previous || previous.state === snapshot.state) return;
    if (reason === 'inicial') return; // evita spam de avisos no boot

    if (snapshot.state === STATES.ONLINE) {
      this.logger.info('Servidor ficou online (transição orgânica).');
      this.announcer.notifyOnline({ snapshot }).catch(() => {});
    } else if (snapshot.state === STATES.OFFLINE && previous.state === STATES.ONLINE) {
      this.logger.info('Servidor ficou offline (transição orgânica).');
      this.announcer.notifyOffline(snapshot).catch(() => {});
    }
  }

  /** Verifica prazos vencidos (chamado no boot e periodicamente). */
  async sweepExpired() {
    return this.#lock.run(async () => {
      const request = this.store.state.startRequest;
      if (!request) return null;
      if (isRequestActive(request)) return null;
      return this.#endRequest(request, {
        outcome: request.status === REQUEST_STATUS.CONFIRMED ? 'timeout' : 'expired',
        note:
          request.status === REQUEST_STATUS.CONFIRMED
            ? 'O servidor não ficou disponível dentro do prazo após a confirmação.'
            : 'Ninguém confirmou o início dentro do prazo.',
      });
    });
  }

  /**
   * Retoma o estado após reinício do bot:
   *  - solicitações expiradas são encerradas;
   *  - solicitações confirmadas reativam o polling acelerado.
   */
  async resumeAfterRestart() {
    await this.sweepExpired();
    const request = this.activeRequest;
    if (!request) return;
    if (request.status === REQUEST_STATUS.CONFIRMED) {
      this.statusService.escalate(Math.max(1_000, request.expiresAt - Date.now()));
      this.logger.info(`Solicitação ${request.id} confirmada antes do reinício; polling acelerado reativado.`);
    } else {
      this.statusService.escalate(Math.max(1_000, request.expiresAt - Date.now()));
      this.statusService.rescheduleSoon(900);
      this.logger.info(`Solicitação ${request.id} pendente retomada (expira em ${Math.round((request.expiresAt - Date.now()) / 1000)}s).`);
      // Se era um início automático e o bot reiniciou no meio, tenta de novo.
      if (request.autoStart && this.autoStartEnabled) {
        this.logger.info(`Solicitação ${request.id}: retomando o início automático após reinício.`);
        this.#launchAutoStart(request);
      }
    }
  }

  // ─────────────────────────────────────────────────────────────────────
  //  Internos (já dentro do lock)
  // ─────────────────────────────────────────────────────────────────────

  async #completeRequest(request, snapshot) {
    return this.#lock.run(() => this.#completeRequestLocked(request, snapshot));
  }

  /** Conclui a solicitação — DEVE ser chamado já com o lock adquirido. */
  async #completeRequestLocked(request, snapshot) {
    const current = this.store.state.startRequest;
    if (!current || current.id !== request.id) return false;
    if (current.status === REQUEST_STATUS.COMPLETED) return false;

    // Se o servidor já respondeu online, não há mais o que a automação fazer.
    this.#abortAutoStart();

    const now = Date.now();
    const completed = {
      ...current,
      status: REQUEST_STATUS.COMPLETED,
      completedAt: now,
      completedBy: 'protocol',
    };
    this.store.update((state) => {
      state.lastStart = { ...completed, outcome: 'online' };
      state.startRequest = null;
      state.stats.startsCompleted = (state.stats.startsCompleted ?? 0) + 1;
    });
    await this.store.flush();

    this.logger.info(
      `Servidor comprovadamente online — solicitação ${completed.id} concluída (${snapshot.players ?? 0}/${snapshot.maxPlayers ?? 0} jogadores).`,
    );

    await this.announcer.notifyOnline({ snapshot, request: completed }).catch(() => {});
    await this.panelService.refresh({ force: true, reason: 'start-completed' }).catch((error) => {
      this.logger.warn(`Falha ao atualizar o painel após início: ${error?.message ?? error}`);
    });
    return true;
  }

  /** Encerra a solicitação sem online comprovado e atualiza painel/avisos. */
  async #endRequest(request, { outcome, note = '', actorId = null }) {
    // Qualquer encerramento interrompe um início automático ainda em andamento.
    this.#abortAutoStart();

    const now = Date.now();
    let status = REQUEST_STATUS.EXPIRED;
    if (outcome === 'cancelled') status = REQUEST_STATUS.CANCELLED;
    else if (outcome === 'auto-failed') status = REQUEST_STATUS.FAILED;

    const ended = {
      ...request,
      status,
      endedAt: now,
      endedBy: actorId,
      outcome,
    };
    this.store.update((state) => {
      state.startRequest = null;
      state.lastStart = ended;
    });
    await this.store.flush();

    this.announcer.notifyStartEnded({ request, outcome, actorId, note }).catch(() => {});
    await this.panelService.refresh({ force: true, reason: `start-${outcome}` }).catch((error) => {
      this.logger.warn(`Falha ao atualizar o painel após encerrar solicitação: ${error?.message ?? error}`);
    });
    return ended;
  }

  // ─────────────────────────────────────────────────────────────────────
  //  Início automático pela Aternos
  // ─────────────────────────────────────────────────────────────────────

  /** Dispara a automação em segundo plano (não bloqueia o clique nem o mutex). */
  #launchAutoStart(request) {
    const controller = new AbortController();
    this.#autoController = controller;
    const task = this.#runAutoStart(request, controller);
    task
      .catch((error) => {
        this.logger.error(`Falha inesperada no início automático: ${error?.stack ?? error}`);
      })
      .finally(() => {
        if (this.#autoController === controller) this.#autoController = null;
      });
  }

  #abortAutoStart() {
    const controller = this.#autoController;
    if (!controller) return;
    this.#autoController = null;
    try {
      controller.abort();
    } catch {
      // ignora
    }
  }

  async #runAutoStart(request, controller) {
    if (!this.autoStartEnabled) return;
    const { signal } = controller;
    this.logger.info(`Solicitação ${request.id}: acionando o início automático na Aternos...`);

    let result;
    try {
      result = await this.aternos.ensureStarted({ requestId: request.id, reason: 'start-request', signal });
    } catch (error) {
      if (error?.code === 'ABORTED' || signal.aborted) {
        this.logger.info(`Solicitação ${request.id}: início automático interrompido.`);
        return;
      }
      const reason = String(error?.message ?? error).replace(/\s+/g, ' ').slice(0, 220);
      this.logger.warn(`Solicitação ${request.id}: falha no início automático — ${reason}`);
      await this.#handleAutoStartFailure(request, reason).catch((failureError) => {
        this.logger.error(`Falha ao registrar erro do início automático: ${failureError?.stack ?? failureError}`);
      });
      return;
    }

    if (signal.aborted) return;
    await this.#handleAutoStartAccepted(request, controller, result).catch((error) => {
      this.logger.error(`Falha ao registrar aceite do início automático: ${error?.stack ?? error}`);
    });
  }

  /** A Aternos aceitou o pedido: confirma a solicitação e acelera a verificação. */
  async #handleAutoStartAccepted(request, controller, result) {
    const applied = await this.#lock.run(async () => {
      const current = this.store.state.startRequest;
      if (!current || current.id !== request.id) return false;
      if (!isRequestActive(current)) return false;

      const now = Date.now();
      if (current.status === REQUEST_STATUS.CONFIRMED) {
        // Um administrador confirmou manualmente enquanto o navegador trabalhava.
        this.logger.info(`Solicitação ${current.id}: Aternos aceitou o início automático, mas a solicitação já estava confirmada.`);
        return true;
      }

      const updated = {
        ...current,
        status: REQUEST_STATUS.CONFIRMED,
        confirmedBy: 'auto',
        confirmedAt: now,
        autoStartedAt: now,
        autoStartResult: result?.status ?? 'accepted',
        expiresAt: now + this.config.timing.startAvailabilityTtlMs,
      };
      this.store.update((state) => {
        state.startRequest = updated;
      });
      await this.store.flush();
      this.logger.info(
        `Solicitação ${updated.id}: Aternos aceitou o início (${updated.autoStartResult}); aguardando confirmação real pelo protocolo do Minecraft.`,
      );
      return true;
    });
    if (!applied) return;

    if (this.#autoController === controller) this.#autoController = null;
    this.statusService.escalate(this.config.timing.startAvailabilityTtlMs);
    this.statusService.rescheduleSoon(400);
    await this.panelService.refresh({ force: true, reason: 'start-auto-confirmed' }).catch((error) => {
      this.logger.warn(`Falha ao atualizar o painel após aceite automático: ${error?.message ?? error}`);
    });
  }

  /** A automação falhou: encerra a solicitação e avisa (sem anunciar online). */
  async #handleAutoStartFailure(request, reason) {
    return this.#lock.run(async () => {
      const current = this.store.state.startRequest;
      if (!current || current.id !== request.id) return;
      if (!isRequestActive(current)) return;
      await this.#endRequest(current, {
        outcome: 'auto-failed',
        note: `Não foi possível iniciar automaticamente pela Aternos: ${reason}`,
      });
    });
  }
}
