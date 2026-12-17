/**
 * Persistência em JSON com escrita atômica e debounce.
 * Guarda o ID da mensagem do painel, a solicitação de início e o último status.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const SCHEMA_VERSION = 1;

export function createDefaultState() {
  return {
    version: SCHEMA_VERSION,
    panel: {
      guildId: null,
      channelId: null,
      messageId: null,
      publishedAt: null,
      updatedAt: null,
      publishedBy: null,
    },
    startRequest: null,
    lastStart: null,
    status: {
      state: 'unknown',
      players: null,
      maxPlayers: null,
      version: null,
      motd: null,
      latency: null,
      checkedAt: 0,
      errorCode: null,
    },
    stats: {
      panelsPublished: 0,
      startsRequested: 0,
      startsCompleted: 0,
    },
  };
}

export class Store {
  #state = createDefaultState();
  #file;
  #logger;
  #saveTimer = null;
  #saveChain = Promise.resolve();
  #dirty = false;

  constructor({ file, logger }) {
    this.#file = file;
    this.#logger = logger.child('store');
  }

  get file() {
    return this.#file;
  }

  get state() {
    return this.#state;
  }

  async load() {
    await fs.mkdir(path.dirname(this.#file), { recursive: true });
    try {
      const raw = await fs.readFile(this.#file, 'utf8');
      const parsed = JSON.parse(raw);
      this.#state = this.#merge(createDefaultState(), parsed);
      this.#logger.info(`📂 Estado carregado de ${this.#file}`);
    } catch (error) {
      if (error.code === 'ENOENT') {
        this.#logger.info('📂 Nenhum estado anterior por aqui. Começando do zero.');
        await this.save({ immediate: true });
      } else {
        const backup = `${this.#file}.corrupt-${Date.now()}`;
        await fs.rename(this.#file, backup).catch(() => {});
        this.#logger.error(`💥 Estado corrompido (${error.message}). Guardei um backup em: ${backup}`);
        this.#state = createDefaultState();
        await this.save({ immediate: true });
      }
    }
    return this.#state;
  }

  /** Atualiza o estado em memória e agenda a gravação. */
  update(mutator) {
    mutator(this.#state);
    this.#dirty = true;
    this.#scheduleSave();
    return this.#state;
  }

  /** Garante que tudo foi gravado. */
  async flush() {
    if (this.#saveTimer) {
      clearTimeout(this.#saveTimer);
      this.#saveTimer = null;
    }
    if (!this.#dirty) return this.#saveChain;
    return this.save({ immediate: true });
  }

  async save({ immediate = false } = {}) {
    if (!immediate) {
      this.#dirty = true;
      this.#scheduleSave();
      return this.#saveChain;
    }
    if (this.#saveTimer) {
      clearTimeout(this.#saveTimer);
      this.#saveTimer = null;
    }
    this.#dirty = false;
    const payload = JSON.stringify(this.#state, null, 2);
    const tmp = `${this.#file}.tmp`;
    this.#saveChain = this.#saveChain
      .then(async () => {
        await fs.mkdir(path.dirname(this.#file), { recursive: true });
        await fs.writeFile(tmp, payload, 'utf8');
        await fs.rename(tmp, this.#file);
      })
      .catch((error) => {
        this.#logger.error(`💥 Não consegui salvar o estado: ${error.message}`);
      });
    return this.#saveChain;
  }

  #scheduleSave() {
    if (this.#saveTimer) return;
    this.#saveTimer = setTimeout(() => {
      this.#saveTimer = null;
      void this.save({ immediate: true });
    }, 250);
    this.#saveTimer.unref?.();
  }

  #merge(base, incoming) {
    if (!incoming || typeof incoming !== 'object') return base;
    const output = { ...base };
    for (const [key, value] of Object.entries(incoming)) {
      if (!(key in base)) continue;
      if (value && typeof value === 'object' && !Array.isArray(value) && base[key]) {
        output[key] = { ...base[key], ...value };
      } else if (value !== undefined) {
        output[key] = value;
      }
    }
    output.version = SCHEMA_VERSION;
    return output;
  }
}
