/**
 * Travas assíncronas para impedir cliques simultâneos e consultas duplicadas.
 */

/** Executa tarefas em fila (uma por vez). */
export class Mutex {
  #tail = Promise.resolve();

  run(task) {
    const result = this.#tail.then(task, task);
    // A fila continua mesmo se a tarefa falhar.
    this.#tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

/** Uma fila independente por chave. */
export class KeyedMutex {
  #queues = new Map();

  run(key, task) {
    const previous = this.#queues.get(key) ?? Promise.resolve();
    const result = previous.then(task, task);
    const settled = result.then(
      () => undefined,
      () => undefined,
    );
    this.#queues.set(key, settled);
    settled.then(() => {
      if (this.#queues.get(key) === settled) this.#queues.delete(key);
    });
    return result;
  }

  get size() {
    return this.#queues.size;
  }
}

/** Cooldown simples em memória, por chave. */
export class Cooldown {
  #entries = new Map();

  constructor(defaultMs) {
    this.defaultMs = defaultMs;
  }

  /** Retorna os ms restantes ou 0 se liberado. */
  check(key, ms = this.defaultMs) {
    const until = this.#entries.get(key) ?? 0;
    const remaining = until - Date.now();
    return remaining > 0 ? remaining : 0;
  }

  hit(key, ms = this.defaultMs) {
    this.#entries.set(key, Date.now() + ms);
  }

  /** Marca e retorna o tempo restante anterior (0 quando liberado). */
  consume(key, ms = this.defaultMs) {
    const remaining = this.check(key, ms);
    if (remaining === 0) this.hit(key, ms);
    return remaining;
  }

  clear() {
    this.#entries.clear();
  }
}
