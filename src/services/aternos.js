/**
 * AternosService — início automático do servidor pela interface web da Aternos.
 *
 * Como funciona (e limites):
 *  - Abre o Chromium (Playwright). Testes mostraram que o anúncio recompensado
 *    da Aternos só conclui com a janela na tela (ATERNOS_WINDOW_MODE=visible):
 *    em headless e com a janela fora da tela (offscreen) o anúncio não foi
 *    liberado. Os outros modos ficam disponíveis apenas para diagnóstico.
 *  - Faz login (se a sessão salva tiver expirado), abre a página do servidor,
 *    clica em "Iniciar", aguarda o anúncio ("Publicidade" -> Iniciar) e espera
 *    a Aternos aceitar o pedido real (`/ajax/server/start` com `success: true`).
 *  - NUNCA adultera o anúncio, o token de recompensa ou qualquer chamada da
 *    Aternos: apenas conduz a interface como um usuário faria.
 *  - NUNCA afirma que o servidor está online: o StartFlow só anuncia ONLINE
 *    quando o protocolo do Minecraft confirmar (StatusService).
 *
 * ⚠️ Os Termos de Serviço da Aternos proíbem automação do site (seção 5.2).
 *    O uso é responsabilidade do dono da conta, que pode ser suspensa.
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const ATERNOS_ORIGIN = 'https://aternos.org';
const LOGIN_PATH = '/go/';
const MAX_AD_CLICKS = 8;
const POLL_MS = 400;

export class AternosStartError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'AternosStartError';
    this.code = code;
  }
}

/** URL da página de login da Aternos? */
export function isAternosLoginUrl(url) {
  try {
    const parsed = new URL(String(url));
    return parsed.origin === ATERNOS_ORIGIN && /^\/go(\/|$)/.test(parsed.pathname);
  } catch {
    return false;
  }
}

/**
 * Classifica o estado exibido no painel da Aternos a partir dos sinais do DOM.
 * @param {{ label?: string, hasStart?: boolean, hasStop?: boolean, hasConfirm?: boolean }} info
 * @returns {'offline'|'online'|'starting'|'unknown'}
 */
export function classifyAternosPanel({ label = '', hasStart = false, hasStop = false, hasConfirm = false } = {}) {
  const text = String(label ?? '').trim().toLowerCase();
  if (hasStop) return 'online';
  if (hasStart) return 'offline';
  if (hasConfirm) return 'starting';
  if (/(iniciando|carregando|starting|loading|fila|queue|aguardando|waiting|preparando|preparing)/.test(text)) {
    return 'starting';
  }
  if (/(conectado|online)\b/.test(text)) return 'online';
  if (/(offline|desligado)/.test(text)) return 'offline';
  return 'unknown';
}

/**
 * Interpreta a resposta JSON de `/ajax/server/start`.
 * @param {string} bodyText
 * @returns {{ success: boolean, detail: string }}
 */
export function parseStartResponse(bodyText) {
  const raw = String(bodyText ?? '').trim();
  if (!raw) return { success: false, detail: 'resposta vazia da Aternos' };
  try {
    const json = JSON.parse(raw);
    const success = json?.success === true || json?.data?.success === true;
    if (success) return { success: true, detail: '' };
    let detail = json?.error ?? json?.message ?? json?.data?.status ?? 'pedido recusado';
    if (detail && typeof detail === 'object') detail = detail.message ?? JSON.stringify(detail);
    return { success: false, detail: String(detail).slice(0, 160) };
  } catch {
    return { success: false, detail: 'resposta inválida da Aternos' };
  }
}

/** Localiza um navegador Chromium/Chrome/Edge disponível na máquina. */
export function resolveBrowserExecutable(configuredPath = '') {
  const candidates = [];
  if (configuredPath) candidates.push(configuredPath);
  try {
    const bundled = chromium.executablePath();
    if (bundled) candidates.push(bundled);
  } catch {
    // playwright-core sem navegador baixado — tenta os navegadores do sistema.
  }
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    try {
      const base = path.join(localAppData, 'ms-playwright');
      for (const entry of fs.readdirSync(base).filter((name) => /^chromium-\d+$/.test(name)).sort().reverse()) {
        candidates.push(path.join(base, entry, 'chrome-win64', 'chrome.exe'));
        candidates.push(path.join(base, entry, 'chrome-win', 'chrome.exe'));
      }
    } catch {
      // ignora diretório ausente
    }
  }
  for (const base of [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)']].filter(Boolean)) {
    candidates.push(path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    candidates.push(path.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
  }
  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate)) return candidate;
    } catch {
      // continua procurando
    }
  }
  return null;
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw new AternosStartError('ABORTED', 'Início automático cancelado.');
}

function abortableSleep(ms, signal) {
  if (!signal) return new Promise((resolve) => setTimeout(resolve, ms));
  if (signal.aborted) return Promise.reject(new AternosStartError('ABORTED', 'Início automático cancelado.'));
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AternosStartError('ABORTED', 'Início automático cancelado.'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function loadStorageState(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Lê o estado atual do painel do servidor na página. */
async function readPanel(page) {
  const raw = await page.evaluate(() => {
    const shown = (el) => Boolean(el) && el.offsetParent !== null && !el.hidden;
    const navEl = document.querySelector('.navigation-server-status-label');
    const start = document.querySelector('#start');
    const stop = document.querySelector('#stop');
    const confirm = document.querySelector('#confirm');
    const actionButtons = [...document.querySelectorAll('.server-actions button, .server-action-start, .server-action-stop, .server-action-confirm, .server-action-restart, .server-action-cancel')];
    const busy = actionButtons.some((button) => button.classList.contains('btn-working') || button.disabled);
    return {
      label: navEl?.innerText?.trim() ?? '',
      title: document.title ?? '',
      hasStart: shown(start) && !start.disabled && !start.classList.contains('btn-working') && !busy,
      hasStop: shown(stop) && !stop.classList.contains('btn-working'),
      hasConfirm: shown(confirm) && !confirm.disabled && !confirm.classList.contains('btn-working'),
    };
  });
  return { ...raw, state: classifyAternosPanel(raw) };
}

export class AternosService {
  #inflight = null;

  constructor({ config, logger }) {
    this.config = config;
    this.logger = logger.child('aternos');
    this.sessionFile = path.join(config.storage.dataDir, 'aternos-session.json');
  }

  /** Ativo somente com o interruptor ligado e credenciais presentes. */
  get enabled() {
    const a = this.config.aternos;
    return Boolean(a.autoStart && a.username && a.password);
  }

  get busy() {
    return Boolean(this.#inflight);
  }

  /**
   * Garante que a Aternos receba o pedido de início do servidor.
   * Chamadas simultâneas compartilham a mesma execução.
   * @param {{ requestId?: string, reason?: string, signal?: AbortSignal }} [options]
   * @returns {Promise<{ status: 'accepted'|'starting'|'online', via: string, detail?: string }>}
   */
  ensureStarted({ requestId = null, reason = 'manual', signal } = {}) {
    if (!this.enabled) {
      return Promise.reject(
        new AternosStartError(
          'DISABLED',
          'Início automático desligado. Configura ATERNOS_USERNAME e ATERNOS_PASSWORD (e ATERNOS_AUTO_START=true) no .env.',
        ),
      );
    }
    if (this.#inflight) {
      this.logger.debug(`Já tem início automático rolando; aproveitando a execução que já tá em andamento (${reason}).`);
      return this.#inflight;
    }
    this.#inflight = this.#run({ requestId, reason, signal }).finally(() => {
      this.#inflight = null;
    });
    return this.#inflight;
  }

  // ───────────────────────────────────────────────────────────────────
  //  Execução
  // ───────────────────────────────────────────────────────────────────

  async #run({ requestId, reason, signal }) {
    throwIfAborted(signal);
    const settings = this.config.aternos;
    const executablePath = resolveBrowserExecutable(settings.browserPath);
    if (!executablePath) {
      throw new AternosStartError(
        'NO_BROWSER',
        'Não achei nenhum navegador Chromium/Chrome/Edge. Instala o Chrome ou roda "npx playwright-core install chromium".',
      );
    }

    this.logger.info(`🌐 Abrindo o painel da Aternos (motivo: ${reason}${requestId ? `, pedido ${requestId}` : ''})...`);
    let browser = null;
    let context = null;
    try {
      const windowMode = settings.windowMode ?? (settings.headless ? 'headless' : 'visible');
      const headless = windowMode === 'headless';
      if (windowMode === 'offscreen') {
        this.logger.warn('⚠️ Janela fora da tela (offscreen): nos testes o anúncio da Aternos NÃO foi liberado; usa ATERNOS_WINDOW_MODE=visible.');
      } else if (headless) {
        this.logger.warn('⚠️ Navegador em modo headless: nos testes o anúncio da Aternos NÃO foi liberado; usa ATERNOS_WINDOW_MODE=visible.');
      }
      browser = await chromium.launch({
        headless,
        executablePath,
        timeout: 30_000,
        args: [
          '--autoplay-policy=no-user-gesture-required',
          '--disable-background-timer-throttling',
          '--disable-backgrounding-occluded-windows',
          '--disable-renderer-backgrounding',
          ...(windowMode === 'offscreen'
            ? [
                '--window-position=-32000,-32000',
                '--window-size=1180,820',
                // Impede o Chromium de considerar a janela "oculta" só por estar fora da tela.
                '--disable-features=CalculateNativeWinOcclusion',
              ]
            : []),
          ...(settings.muteAudio ? ['--mute-audio'] : []),
          '--no-first-run',
          '--no-default-browser-check',
          '--window-size=1180,820',
        ],
      });
      const storageState = loadStorageState(this.sessionFile);
      context = await browser.newContext({
        locale: 'pt-BR',
        viewport: { width: 1160, height: 780 },
        ...(storageState ? { storageState } : {}),
      });
      const page = await context.newPage();
      await page.bringToFront();

      throwIfAborted(signal);
      await this.#openServerPage(page);
      throwIfAborted(signal);

      const panel = await this.#waitPanelReady(page, signal);
      if (panel.state === 'online') {
        this.logger.info('A Aternos já tá com o servidor ligado; não preciso clicar em nada.');
        return { status: 'online', via: 'panel' };
      }
      if (panel.state === 'starting') {
        const confirmed = await this.#clickConfirmIfNeeded(page);
        this.logger.info(`A Aternos já tá iniciando o servidor${confirmed ? ' (fila confirmada)' : ''}; esperando o Minecraft responder.`);
        return { status: 'starting', via: 'panel' };
      }
      if (panel.state !== 'offline') {
        throw new AternosStartError('UNKNOWN_STATE', `Não entendi o estado do painel da Aternos ("${panel.label || panel.title || 'sem rótulo'}").`);
      }

      const result = await this.#clickStartAndWaitAccept(page, signal);
      this.logger.info(`✅ A Aternos aceitou o início do servidor (via ${result.via}).`);
      await this.#dismissNotificationDialog(page, signal);
      return result;
    } catch (error) {
      if (error instanceof AternosStartError) throw error;
      const detail = String(error?.message ?? error).split('\n')[0].slice(0, 220);
      throw new AternosStartError('BROWSER_ERROR', `O navegador automático deu ruim: ${detail}`);
    } finally {
      if (context) {
        try {
          await context.storageState({ path: this.sessionFile });
        } catch (error) {
          this.logger.debug(`Não consegui salvar a sessão da Aternos: ${error?.message ?? error}`);
        }
      }
      if (browser) {
        try {
          await browser.close();
        } catch {
          // melhor esforço
        }
      }
    }
  }

  /** Abre a página do servidor, fazendo login se necessário. */
  async #openServerPage(page) {
    const settings = this.config.aternos;
    await page.goto(`${ATERNOS_ORIGIN}/servers/`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    await this.#loginIfNeeded(page);

    let serverId = settings.serverId;
    if (!serverId) {
      const pathname = new URL(page.url()).pathname;
      if (!/^\/servers\/?/.test(pathname)) {
        await page.goto(`${ATERNOS_ORIGIN}/servers/`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
        await this.#loginIfNeeded(page);
      }
      serverId = await page
        .evaluate(() => document.querySelector('[data-id]')?.getAttribute('data-id') ?? null)
        .catch(() => null);
      if (!serverId) {
        throw new AternosStartError(
          'NO_SERVER',
          'Não achei nenhum servidor na conta Aternos. Configura ATERNOS_SERVER_ID no .env.',
        );
      }
      this.logger.info(`🔎 ID do servidor Aternos detectado: ${serverId}`);
    }

    const serverUrl = `${ATERNOS_ORIGIN}/servers/${encodeURIComponent(serverId)}/`;
    await page.goto(serverUrl, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    if (isAternosLoginUrl(page.url())) {
      await this.#loginIfNeeded(page);
      await page.goto(serverUrl, { waitUntil: 'domcontentloaded', timeout: 90_000 });
      if (isAternosLoginUrl(page.url())) {
        throw new AternosStartError('LOGIN_FAILED', 'A sessão da Aternos expirou e o login novo não foi aceito.');
      }
    }
  }

  async #loginIfNeeded(page) {
    if (!isAternosLoginUrl(page.url())) return false;
    const { username, password } = this.config.aternos;
    this.logger.info('🔐 Sessão da Aternos expirou ou nem existe; fazendo login...');
    try {
      await page.locator('input.username').waitFor({ state: 'visible', timeout: 30_000 });
      await page.locator('input.username').fill(username);
      await page.locator('input.password').fill(password);
      await Promise.all([
        page.waitForURL((url) => !isAternosLoginUrl(url.toString()), { timeout: 60_000 }).catch(() => null),
        page.locator('button.login-button').click(),
      ]);
      await page.waitForLoadState('domcontentloaded').catch(() => {});
    } catch (error) {
      throw new AternosStartError('LOGIN_FAILED', `Não consegui concluir o login na Aternos: ${String(error?.message ?? error).slice(0, 140)}`);
    }
    if (isAternosLoginUrl(page.url())) {
      const alert = await page
        .evaluate(() => document.querySelector('.alert, .error, [role="alert"]')?.innerText?.replace(/\s+/g, ' ').trim().slice(0, 120) ?? '')
        .catch(() => '');
      throw new AternosStartError(
        'LOGIN_FAILED',
        `Login na Aternos não foi aceito${alert ? ` (${alert})` : ''}. Confere ATERNOS_USERNAME/ATERNOS_PASSWORD.`,
      );
    }
    this.logger.info('✅ Login na Aternos feito com sucesso.');
    return true;
  }

  /** Espera o painel do servidor terminar de carregar e retorna o estado. */
  async #waitPanelReady(page, signal) {
    const deadline = Date.now() + 25_000;
    let last = { state: 'unknown', label: '', title: '' };
    while (Date.now() < deadline) {
      throwIfAborted(signal);
      await page
        .waitForSelector('#start, #stop, #confirm, .navigation-server-status-label', { state: 'attached', timeout: 5_000 })
        .catch(() => {});
      last = await readPanel(page).catch(() => last);
      if (last.state !== 'unknown') {
        // Pequeno atraso para os botões e listeners do painel terminarem de inicializar.
        await abortableSleep(700, signal);
        return readPanel(page).catch(() => last);
      }
      await abortableSleep(500, signal);
    }
    throw new AternosStartError(
      'PAGE_NOT_READY',
      `O painel da Aternos não carregou o estado do servidor a tempo ("${last.label || last.title || 'sem resposta'}").`,
    );
  }

  async #clickConfirmIfNeeded(page) {
    try {
      const confirm = page.locator('#confirm');
      if ((await confirm.count()) > 0 && (await confirm.first().isVisible())) {
        await confirm.first().click({ timeout: 5_000 });
        await abortableSleep(800, null);
        return true;
      }
    } catch {
      // sem botão de confirmação de fila
    }
    return false;
  }

  /** Clica em Iniciar, conduz o anúncio e aguarda a Aternos aceitar o pedido. */
  async #clickStartAndWaitAccept(page, signal) {
    const start = page.locator('#start');
    await start.waitFor({ state: 'visible', timeout: 10_000 });
    await start.click({ timeout: 15_000 });
    this.logger.info('🖱️ Aternos: cliquei em "Iniciar"; esperando o anúncio e o aceite do servidor...');

    let responseResult = null;
    const onResponse = async (response) => {
      try {
        const url = response.url();
        if (!url.startsWith(ATERNOS_ORIGIN) || !url.includes('/ajax/server/start')) return;
        if (response.request().method() === 'OPTIONS') return;
        const text = await response.text().catch(() => '');
        if (!responseResult) responseResult = { httpStatus: response.status(), text };
      } catch {
        // resposta já descartada
      }
    };
    page.on('response', onResponse);

    try {
      const timeoutMs = this.config.aternos.startTimeoutMs;
      const deadline = Date.now() + timeoutMs;
      let adClicks = 0;
      let lastAdClickAt = 0;
      let lastLogAt = 0;
      let consecutivePanelChecks = 0;

      while (Date.now() < deadline) {
        throwIfAborted(signal);
        if (responseResult) break;

        // 1) Diálogos do fluxo (Publicidade -> Iniciar, permissão de notificação, EULA/update).
        if (adClicks < MAX_AD_CLICKS && Date.now() - lastAdClickAt >= 1_500) {
          const clicked = await this.#handleDialog(page);
          if (clicked === 'ad') {
            adClicks += 1;
            lastAdClickAt = Date.now();
            this.logger.info(`📺 Aternos: anúncio rolando (tentativa ${adClicks}); esperando terminar...`);
          } else if (clicked) {
            lastAdClickAt = Date.now();
          }
        }
        if (responseResult) break;

        // 2) Alguns fluxos não exibem anúncio: o estado do painel muda direto.
        //    Só consideramos se o botão Iniciar não estiver mais em processamento.
        const panel = await readPanel(page).catch(() => null);
        if (panel && (panel.state === 'starting' || panel.state === 'online')) {
          consecutivePanelChecks += 1;
          if (consecutivePanelChecks >= 2) {
            await abortableSleep(600, signal);
            if (responseResult) break;
            return { status: panel.state === 'online' ? 'online' : 'starting', via: 'panel-state' };
          }
        } else {
          consecutivePanelChecks = 0;
        }

        // 3) Log de progresso a cada ~15s para não parecer travado.
        if (Date.now() - lastLogAt >= 15_000) {
          lastLogAt = Date.now();
          const elapsed = Math.round((Date.now() - (deadline - timeoutMs)) / 1000);
          this.logger.info(`⏳ Aternos: ainda esperando o anúncio/aceite do início (${elapsed}s)...`);
        }

        await abortableSleep(POLL_MS, signal);
      }

      if (!responseResult) {
        throw new AternosStartError(
          'TIMEOUT',
          `Tempo esgotado (${Math.round(timeoutMs / 1000)}s) esperando a Aternos aceitar o início depois do anúncio.`,
        );
      }

      const parsed = parseStartResponse(responseResult.text);
      if (!parsed.success) {
        throw new AternosStartError(
          'START_REJECTED',
          `A Aternos recusou o pedido de início (${parsed.detail || `HTTP ${responseResult.httpStatus}`}).`,
        );
      }
      return { status: 'accepted', via: 'server-start', detail: '' };
    } finally {
      page.off('response', onResponse);
    }
  }

  /**
   * Trata o diálogo visível no painel:
   *  - "Publicidade" -> clica em Iniciar para começar o anúncio;
   *  - permissão de notificações -> recusa ("Não");
   *  - EULA / atualização -> aceita.
   * @returns {Promise<''|'ad'|'other'>}
   */
  async #handleDialog(page) {
    let info;
    try {
      info = await page.evaluate(() => {
        const dialogs = [...document.querySelectorAll('dialog')].filter((d) => d.open || d.offsetParent !== null);
        const dialog = dialogs[dialogs.length - 1];
        if (!dialog) return null;
        const buttons = [...dialog.querySelectorAll('button')].filter((b) => b.offsetParent !== null && !b.disabled);
        return {
          text: (dialog.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 400),
          hasSuccess: buttons.some((b) => b.classList.contains('btn-success') || b.classList.contains('btn-primary')),
          hasDanger: buttons.some((b) => b.classList.contains('btn-danger')),
        };
      });
    } catch {
      return '';
    }
    if (!info) return '';
    const text = info.text.toLowerCase();
    try {
      // Permissão de notificações: recusar sem incomodar.
      if (/(notifica|notification)/.test(text) && info.hasDanger) {
        await page.locator('dialog .btn-danger:visible').last().click({ timeout: 4_000 });
        return 'other';
      }
      if (/(publicidade|advertisement|anúncio|anuncio)/.test(text) && info.hasSuccess) {
        await page.locator('dialog .btn-success:visible').last().click({ timeout: 5_000 });
        return 'ad';
      }
      if (/(eula|termos de uso|update|atualiza|versão|versao|software)/.test(text) && info.hasSuccess) {
        await page.locator('dialog .btn-success:visible').last().click({ timeout: 5_000 });
        return 'other';
      }
    } catch {
      // diálogo pode ter fechado sozinho; tenta de novo no próximo ciclo
    }
    return '';
  }

  /** Após o aceite, a Aternos costuma pedir permissão para notificações. */
  async #dismissNotificationDialog(page, signal) {
    for (let i = 0; i < 8; i += 1) {
      if (signal?.aborted) return;
      await abortableSleep(400, null).catch(() => {});
      let info = null;
      try {
        info = await page.evaluate(() => {
          const dialog = [...document.querySelectorAll('dialog')].filter((d) => d.open || d.offsetParent !== null).pop();
          if (!dialog) return null;
          return {
            text: (dialog.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 240),
            hasDanger: [...dialog.querySelectorAll('button')].some((b) => b.offsetParent !== null && b.classList.contains('btn-danger')),
          };
        });
      } catch {
        return;
      }
      if (!info) return;
      if (/(notifica|notification)/.test(info.text.toLowerCase()) && info.hasDanger) {
        await page.locator('dialog .btn-danger:visible').last().click({ timeout: 4_000 }).catch(() => {});
        return;
      }
    }
  }
}
