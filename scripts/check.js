/**
 * Verificação automática do projeto (sem precisar de token do Discord).
 * Uso: npm run check
 *
 * Valida:
 *  - estrutura Components V2 do painel (Container/Section/TextDisplay/Separator/ActionRow/Thumbnail)
 *  - ausência de embeds/content e presença de botões apenas dentro de ActionRows no Container
 *  - classificação de erros de consulta (offline comprovado x falha de conexão)
 *  - serialização de cliques simultâneos (Mutex)
 *  - fluxo completo de solicitação → confirmação → online comprovado / cancelamento / expiração
 *  - persistência do Store em JSON
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MessageFlags } from 'discord.js';
import { BUTTON_IDS, REQUEST_STATUS, STATES, THEME } from '../src/constantes.js';
import { config as baseConfig } from '../src/configuracao.js';
import { createLogger } from '../src/logs.js';
import { Store, createDefaultState } from '../src/armazenamento.js';
import { classifyQueryError, isOfflinePlaceholderResponse } from '../src/services/minecraft.js';
import {
  AternosService,
  classifyAternosPanel,
  isAternosLoginUrl,
  parseStartResponse,
} from '../src/services/aternos.js';
import { StartFlow } from '../src/services/fluxoInicio.js';
import { buildPanelPayload } from '../src/ui/painel.js';
import { buildNotice } from '../src/ui/avisos.js';
import { ephemeralMessage } from '../src/ui/mensagens.js';
import { startOutcomeNotice } from '../src/ui/respostas.js';
import { Mutex, Cooldown } from '../src/utils/trava.js';
import { formatRelative, formatDuration } from '../src/utils/tempo.js';

const logger = createLogger('error');
let passed = 0;
const results = [];

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    results.push(`  ✔ ${name}`);
  } catch (error) {
    results.push(`  ✘ ${name}\n      ${error?.stack ?? error}`);
    process.exitCode = 1;
  }
}

const onlineSnapshot = (over = {}) => ({
  state: 'online',
  online: true,
  players: 3,
  maxPlayers: 20,
  version: 'Paper 1.21.1',
  motd: 'Bem-vindo ao MVB',
  latency: 42,
  checkedAt: Date.now(),
  error: null,
  ...over,
});
const offlineSnapshot = (over = {}) => ({
  state: 'offline',
  online: false,
  players: null,
  maxPlayers: null,
  version: null,
  motd: null,
  latency: null,
  checkedAt: Date.now(),
  error: { kind: 'offline', code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' },
  ...over,
});
const unknownSnapshot = (over = {}) => ({
  state: 'unknown',
  online: false,
  players: null,
  maxPlayers: null,
  version: null,
  motd: null,
  latency: null,
  checkedAt: Date.now(),
  error: { kind: 'timeout', code: 'ETIMEDOUT', message: 'timeout' },
  ...over,
});

const fakeClient = {
  user: {
    id: '1',
    displayAvatarURL: () => 'https://cdn.discordapp.com/avatars/1/abc.png?size=256',
  },
};

// ───────────────────────────────────────────────────────────────────────
// 1. Componentes V2
// ───────────────────────────────────────────────────────────────────────
function walkComponents(components, parentType = null, out = []) {
  for (const component of components) {
    const json = component.toJSON ? component.toJSON() : component;
    out.push({ type: json.type, parentType, json });
    if (Array.isArray(json.components)) walkComponents(json.components, json.type, out);
    if (json.accessory) walkComponents([json.accessory], json.type, out);
  }
  return out;
}

await test('Payload do painel usa IsComponentsV2 e não mistura content/embeds', () => {
  const payload = buildPanelPayload({
    snapshot: onlineSnapshot(),
    request: null,
    config: baseConfig,
    client: fakeClient,
  });
  assert.equal(payload.flags, MessageFlags.IsComponentsV2);
  assert.equal(payload.flags & MessageFlags.Ephemeral, 0);
  assert.equal('content' in payload, false);
  assert.equal('embeds' in payload, false);
  assert.equal(payload.components.length, 1);
  const root = payload.components[0].toJSON();
  assert.equal(root.type, 17, 'Container deve ser o componente raiz (type 17)');
  assert.equal(root.accent_color, THEME.online.color);
});

await test('Painel contém Container, Section+Thumbnail, Separators, TextDisplays e ActionRow', () => {
  const payload = buildPanelPayload({
    snapshot: onlineSnapshot(),
    request: null,
    config: baseConfig,
    client: fakeClient,
  });
  const all = walkComponents(payload.components);
  const types = new Set(all.map((entry) => entry.type));
  // 9 Section, 10 TextDisplay, 11 Thumbnail, 14 Separator, 1 ActionRow, 2 Button, 17 Container
  for (const required of [17, 9, 10, 11, 14, 1, 2]) {
    assert.ok(types.has(required), `Tipo de componente ausente: ${required}`);
  }
  assert.ok(all.length <= 40, `Limite de 40 componentes excedido: ${all.length}`);

  // Section precisa de thumbnail como accessory
  const section = all.find((entry) => entry.type === 9);
  assert.equal(section.json.accessory?.type, 11);
  assert.match(section.json.components[0].content, /MINECRAFT VIDA BOA/);

  // Todo botão deve estar em um ActionRow, e todo ActionRow deve estar no Container
  const buttons = all.filter((entry) => entry.type === 2);
  assert.equal(buttons.length, 3, 'Esperados 3 botões principais');
  for (const button of buttons) {
    assert.equal(button.parentType, 1, 'Botão fora de ActionRow');
  }
  const rows = all.filter((entry) => entry.type === 1);
  for (const row of rows) {
    assert.equal(row.parentType, 17, 'ActionRow deve ficar dentro do Container');
  }
  const customIds = buttons.map((entry) => entry.json.custom_id).sort();
  assert.deepEqual(customIds, [BUTTON_IDS.COPY_IP, BUTTON_IDS.REFRESH, BUTTON_IDS.START].sort());

  // Nenhuma imagem/embed externo
  assert.equal(JSON.stringify(payload).includes('"embeds"'), false);
});

await test('Cada estado (online/offline/iniciando/sem resposta) gera cor e textos próprios', () => {
  const cases = [
    { name: STATES.ONLINE, snapshot: onlineSnapshot(), request: null, expect: /Online/ },
    { name: STATES.OFFLINE, snapshot: offlineSnapshot(), request: null, expect: /Offline/ },
    {
      name: STATES.STARTING,
      snapshot: offlineSnapshot(),
      request: { id: 'a', status: REQUEST_STATUS.PENDING, requestedBy: '10', requestedAt: Date.now(), expiresAt: Date.now() + 60000 },
      expect: /Iniciando/,
    },
    {
      name: 'starting-confirmed',
      snapshot: offlineSnapshot(),
      request: { id: 'b', status: REQUEST_STATUS.CONFIRMED, requestedBy: '10', requestedAt: Date.now(), confirmedBy: '11', confirmedAt: Date.now(), expiresAt: Date.now() + 60000 },
      expect: /Iniciando/,
    },
    { name: STATES.UNKNOWN, snapshot: unknownSnapshot(), request: null, expect: /Sem resposta/ },
  ];

  for (const item of cases) {
    const payload = buildPanelPayload({ snapshot: item.snapshot, request: item.request, config: baseConfig, client: fakeClient });
    const json = JSON.stringify(payload);
    const container = payload.components[0].toJSON();
    const expectedColor = item.name === 'starting-confirmed' ? THEME.starting.color : THEME[item.name].color;
    assert.equal(container.accent_color, expectedColor, `Cor incorreta para ${item.name}`);
    assert.match(json, item.expect, `Texto esperado ausente para ${item.name}`);
    // Botões de solicitação só aparecem com solicitação ativa; "Confirmar" só enquanto pendente
    const hasCancel = json.includes(BUTTON_IDS.CANCEL);
    const hasConfirm = json.includes(BUTTON_IDS.CONFIRM);
    assert.equal(hasCancel, Boolean(item.request), `Botão Cancelar incorreto em ${item.name}`);
    assert.equal(
      hasConfirm,
      item.request?.status === REQUEST_STATUS.PENDING,
      `Botão Confirmar incorreto em ${item.name}`,
    );
    if (item.request) {
      const all = walkComponents(payload.components);
      const buttons = all.filter((entry) => entry.type === 2);
      for (const button of buttons) assert.equal(button.parentType, 1, 'Botão solto encontrado');
      if (item.request.status === REQUEST_STATUS.CONFIRMED) {
        assert.equal(json.includes(BUTTON_IDS.CONFIRM), false, 'Confirmar não deve aparecer após confirmado');
      }
    }
    if (item.name === STATES.UNKNOWN) {
      assert.match(json, /não comprova/i, 'Deve diferenciar falha de conexão de offline');
    }
  }
});

await test('Avisos efêmeros usam IsComponentsV2 + Ephemeral', () => {
  const payload = ephemeralMessage([buildNotice({ tone: 'success', title: 'Teste', body: 'ok', hints: ['dica'] })]);
  assert.equal(payload.flags, MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral);
  assert.equal(payload.components[0].toJSON().type, 17);
  assert.equal('content' in payload, false);
});

// ───────────────────────────────────────────────────────────────────────
// 2. Classificação de erros de consulta
// ───────────────────────────────────────────────────────────────────────
await test('Erros comprovam offline apenas quando o destino recusa/inexiste', () => {
  const cases = [
    [Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }), 'offline'],
    [Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }), 'offline'],
    [Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }), 'offline'],
    [undefined, 'offline'],
    [Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }), 'timeout'],
    [new Error('Server is offline or unreachable'), 'timeout'], // timeout da lib NÃO é offline comprovado
    [Object.assign(new Error('getaddrinfo EAI_AGAIN'), { code: 'EAI_AGAIN' }), 'network'],
    [Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'EAI_AGAIN' }), 'network'],
    [new Error('Expected server to send packet type 0x00, received 5'), 'offline'],
    [new Error('Unexpected token < in JSON'), 'protocol'],
    [new Error('Server is offline or unreachable'), 'timeout'],
  ];
  // Ajuste: "Expected server to send packet type" contém "packet" → protocol (não offline).
  cases[8][1] = 'protocol';
  cases[10][1] = 'timeout';

  for (const [error, expected] of cases) {
    const result = classifyQueryError(error);
    assert.equal(result.kind, expected, `Esperado ${expected} para ${error?.message ?? error}, obtido ${result.kind}`);
    assert.ok(result.code, 'Código do erro deve ser preenchido');
  }
});

await test('Placeholder "This server is offline" da Aternos é tratado como offline (nunca online)', () => {
  const sleeping = {
    version: { name: '§c● Offline', protocol: -1 },
    players: { online: 0, max: 61 },
    motd: {
      raw: '§cThis server is offline.§f\n§7Get this server§f §amore RAM§f §ffor§f §f§lfree!§8 > §a§ncraft.link/ram',
      clean: 'This server is offline.\nGet this server more RAM for free! > craft.link/ram',
    },
  };
  const running = {
    version: { name: 'Paper 1.21.1', protocol: 767 },
    players: { online: 1, max: 61 },
    motd: { raw: '§aMinecraft Vida Boa', clean: 'Minecraft Vida Boa' },
  };
  const falsePositive = {
    version: { name: 'Paper 1.21.1', protocol: 767 },
    players: { online: 0, max: 61 },
    motd: { raw: '§7Servidor novo, entre e ajude', clean: 'Servidor novo, entre e ajude' },
  };

  assert.equal(isOfflinePlaceholderResponse(sleeping), true);
  assert.equal(isOfflinePlaceholderResponse(running), false, 'Servidor real online não pode ser confundido');
  assert.equal(isOfflinePlaceholderResponse(falsePositive), false, 'MOTD comum não pode ser confundido');
  assert.equal(isOfflinePlaceholderResponse(null), false);
});

// ───────────────────────────────────────────────────────────────────────
// 3. Utilidades
// ───────────────────────────────────────────────────────────────────────
await test('Mutex serializa tarefas concorrentes', async () => {
  const mutex = new Mutex();
  const order = [];
  const task = (name, delay) =>
    mutex.run(async () => {
      order.push(`start:${name}`);
      await new Promise((resolve) => setTimeout(resolve, delay));
      order.push(`end:${name}`);
    });
  await Promise.all([task('A', 25), task('B', 5), task('C', 1)]);
  assert.deepEqual(order, ['start:A', 'end:A', 'start:B', 'end:B', 'start:C', 'end:C']);
});

await test('Cooldown bloqueia durante a janela e libera depois', async () => {
  const cooldown = new Cooldown(30);
  assert.equal(cooldown.consume('u1'), 0);
  assert.ok(cooldown.consume('u1') > 0);
  assert.equal(cooldown.consume('u2'), 0);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(cooldown.consume('u1'), 0);
});

await test('Formatação de tempo em pt-BR', () => {
  const now = Date.now();
  assert.equal(formatRelative(now - 4_000, now), 'há alguns segundos');
  assert.equal(formatRelative(now - 120_000, now), 'há 2 minutos');
  assert.equal(formatRelative(now - 3 * 3600_000, now), 'há 3 horas');
  assert.equal(formatDuration(45_000), '45s');
  assert.equal(formatDuration(125_000), '2min');
  assert.equal(formatDuration(3_600_000), '1h');
});

await test('Store persiste e recarrega o estado (incluindo ID do painel)', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mvb-store-'));
  const file = path.join(dir, 'state.json');
  const store = new Store({ file, logger });
  await store.load();
  store.update((state) => {
    state.panel.guildId = '123';
    state.panel.channelId = '456';
    state.panel.messageId = '789';
    state.startRequest = { id: 'req1', status: 'pending', requestedBy: '1', expiresAt: Date.now() + 1000 };
  });
  await store.flush();

  const reloaded = new Store({ file, logger });
  await reloaded.load();
  assert.equal(reloaded.state.panel.messageId, '789');
  assert.equal(reloaded.state.startRequest.id, 'req1');
  assert.equal(createDefaultState().stats.panelsPublished, 0);
  await fs.rm(dir, { recursive: true, force: true });
});

// ───────────────────────────────────────────────────────────────────────
// 3b. PanelService com Discord simulado (sem token)
// ───────────────────────────────────────────────────────────────────────
await test('PanelService publica, edita sem duplicar, recria se apagado e remove', async () => {
  const { PanelService } = await import('../src/services/cuidaDoPainel.js');
  const { UserError } = await import('../src/utils/erros.js');

  class FakeMessages {
    constructor(channel) {
      this.channel = channel;
      this.cache = new Map();
      this.nextId = 1000;
    }
    async fetch(id) {
      if (!this.cache.has(id)) throw Object.assign(new Error('Unknown Message'), { code: 10008 });
      return this.cache.get(id);
    }
    create(payload) {
      const message = {
        id: String(this.nextId++),
        channel: this.channel,
        channelId: this.channel.id,
        guildId: this.channel.guildId,
        author: { id: 'bot' },
        edits: 0,
        deleted: false,
        payload,
        lastEditPayload: null,
        async edit(next) {
          this.edits += 1;
          this.lastEditPayload = next;
          return this;
        },
        async delete() {
          this.deleted = true;
          this.channel.messages.cache.delete(this.id);
        },
      };
      this.cache.set(message.id, message);
      return message;
    }
  }

  const channel = {
    id: '456',
    guildId: '123',
    name: 'painel',
    sent: [],
    isTextBased: () => true,
    isDMBased: () => false,
    permissionsFor: () => ({ has: () => true }),
  };
  channel.messages = new FakeMessages(channel);
  channel.send = async (payload) => {
    const message = channel.messages.create(payload);
    channel.sent.push(message);
    return message;
  };

  const fakeClient = { user: fakeClientUser(), channels: { fetch: async (id) => (id === channel.id ? channel : null) } };
  function fakeClientUser() {
    return { id: 'bot', displayAvatarURL: () => 'https://cdn.discordapp.com/avatars/1/abc.png?size=256' };
  }

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mvb-panel-'));
  const store = new Store({ file: path.join(dir, 'state.json'), logger });
  await store.load();
  let snapshot = offlineSnapshot();
  const statusService = {
    get snapshot() {
      return snapshot;
    },
    async query() {
      return snapshot;
    },
  };
  const config = { ...baseConfig, panel: { ...baseConfig.panel, channelId: '', notifyChannelId: '', thumbnailUrl: '' } };
  const service = new PanelService({ client: fakeClient, config, store, statusService, logger });

  // Sem canal configurado → erro amigável
  await assert.rejects(() => service.publish(), (error) => error instanceof UserError);

  // Publica
  const first = await service.publish({ channelId: channel.id, actorId: 'u1' });
  assert.equal(first.created, true);
  assert.equal(channel.sent.length, 1);
  assert.equal(store.state.panel.messageId, first.message.id);
  assert.equal(first.message.payload.flags, MessageFlags.IsComponentsV2);
  assert.equal(JSON.stringify(first.message.payload).includes('"embeds"'), false);

  // Publicar de novo no mesmo canal → edita a mesma mensagem (sem duplicar)
  const second = await service.publish({ channelId: channel.id, actorId: 'u1' });
  assert.equal(second.created, false);
  assert.equal(second.message.id, first.message.id);
  assert.equal(channel.sent.length, 1);
  assert.equal(first.message.edits, 1);

  // Refresh com nova consulta online → edita a mesma mensagem e reflete o estado
  snapshot = onlineSnapshot();
  const refreshed = await service.refresh({ snapshot, force: true, reason: 'teste' });
  assert.equal(refreshed.updated, true);
  assert.equal(refreshed.recreated, false);
  assert.equal(channel.sent.length, 1);
  assert.equal(first.message.edits, 2);
  const payloadJson = JSON.stringify(first.message.lastEditPayload);
  assert.match(payloadJson, /Online/);
  assert.equal(first.message.lastEditPayload.flags, MessageFlags.IsComponentsV2);
  assert.ok(service.lastEditAt > 0);

  // Mensagem apagada por engano → recria no mesmo canal e atualiza o ID persistido
  channel.messages.cache.delete(first.message.id);
  const recreated = await service.refresh({ snapshot, force: true, reason: 'teste' });
  assert.equal(recreated.recreated, true);
  assert.equal(channel.sent.length, 2);
  assert.notEqual(store.state.panel.messageId, first.message.id);
  assert.equal(store.state.panel.messageId, recreated.message.id);

  // replace: true → apaga a atual e envia outra
  const replaced = await service.publish({ channelId: channel.id, replace: true, actorId: 'u1' });
  assert.equal(replaced.created, true);
  assert.equal(replaced.message.deleted, false);
  assert.equal(recreated.message.deleted, true);
  assert.equal(channel.sent.length, 3);

  // Remover → apaga e limpa registro
  const removed = await service.remove();
  assert.equal(removed.removed, true);
  assert.equal(removed.messageDeleted, true);
  assert.equal(store.state.panel.messageId, null);

  // Sem painel → refresh é ignorado
  const skipped = await service.refresh();
  assert.equal(skipped.skipped, true);

  await fs.rm(dir, { recursive: true, force: true });
});

// ───────────────────────────────────────────────────────────────────────
// 3c. Announcer (avisos V2)
// ───────────────────────────────────────────────────────────────────────
await test('Announcer envia avisos V2 com botões dentro do Container e menções controladas', async () => {
  const { Announcer } = await import('../src/services/anunciador.js');
  const sent = [];
  const channel = {
    id: '456',
    isTextBased: () => true,
    isDMBased: () => false,
    async send(payload) {
      sent.push(payload);
      return { id: `msg-${sent.length}` };
    },
  };
  const client = { channels: { fetch: async () => channel } };
  const config = {
    ...baseConfig,
    panel: { ...baseConfig.panel, notifyChannelId: '456', adminRoleId: '777', ownerIds: ['888'], thumbnailUrl: '' },
    notifications: { enabled: true },
  };
  const store = { state: { panel: { channelId: '456' } } };
  const announcer = new Announcer({ client, config, store, logger });
  const request = {
    id: 'req-1',
    status: REQUEST_STATUS.PENDING,
    requestedBy: '100',
    requestedAt: Date.now(),
    expiresAt: Date.now() + 600000,
  };

  await announcer.notifyStartRequested(request);
  await announcer.notifyOnline({ snapshot: onlineSnapshot(), request });
  await announcer.notifyOffline(offlineSnapshot());
  await announcer.notifyStartEnded({ request, outcome: 'cancelled', actorId: '900', note: 'teste' });
  assert.equal(sent.length, 4);

  const containerOf = (payload) => payload.components[0].toJSON();

  // 1) Nova solicitação: botões em ActionRow dentro do Container + menções configuradas
  const requested = sent[0];
  assert.equal(requested.flags, MessageFlags.IsComponentsV2);
  assert.equal('content' in requested, false);
  assert.equal('embeds' in requested, false);
  assert.equal(containerOf(requested).type, 17);
  const requestedJson = JSON.stringify(containerOf(requested));
  assert.match(requestedJson, /ainda tá dormindo/);
  assert.match(requestedJson, /<@&777>/);
  assert.match(requestedJson, /<@888>/);
  const requestedButtons = walkComponents(requested.components).filter((entry) => entry.type === 2);
  assert.equal(requestedButtons.length, 3);
  for (const button of requestedButtons) assert.equal(button.parentType, 1, 'Botão de aviso fora de ActionRow');
  assert.deepEqual(requested.allowedMentions, { parse: [], roles: ['777'], users: ['888'] });

  // 2) Online / 3) Offline / 4) Encerrada: sem botões e sem pings
  for (const [index, expected] of [
    [1, /Servidor online/],
    [2, /servidor offline/],
    [3, /cancelado/],
  ]) {
    const payload = sent[index];
    assert.equal(payload.flags, MessageFlags.IsComponentsV2);
    assert.equal('content' in payload, false);
    assert.equal(containerOf(payload).type, 17);
    assert.match(JSON.stringify(containerOf(payload)), expected);
    assert.equal(walkComponents(payload.components).some((entry) => entry.type === 2), false);
    assert.deepEqual(payload.allowedMentions, { parse: [] });
  }
});

await test('Announcer desligado por padrão não envia nenhuma mensagem (só o painel é editado)', async () => {
  const { Announcer } = await import('../src/services/anunciador.js');
  const sent = [];
  const channel = {
    id: '456',
    isTextBased: () => true,
    isDMBased: () => false,
    async send(payload) {
      sent.push(payload);
      return { id: `msg-${sent.length}` };
    },
  };
  const client = { channels: { fetch: async () => channel } };
  const config = {
    ...baseConfig,
    panel: { ...baseConfig.panel, notifyChannelId: '456', adminRoleId: '777', ownerIds: ['888'], thumbnailUrl: '' },
  };
  const store = { state: { panel: { channelId: '456' } } };
  const announcer = new Announcer({ client, config, store, logger });
  assert.equal(announcer.enabled, false);
  const request = {
    id: 'req-2',
    status: REQUEST_STATUS.PENDING,
    requestedBy: '100',
    requestedAt: Date.now(),
    expiresAt: Date.now() + 600000,
  };

  await announcer.notifyStartRequested(request);
  await announcer.notifyOnline({ snapshot: onlineSnapshot(), request });
  await announcer.notifyOffline(offlineSnapshot());
  await announcer.notifyStartEnded({ request, outcome: 'cancelled', actorId: '900', note: 'teste' });
  assert.equal(sent.length, 0);
});

// ───────────────────────────────────────────────────────────────────────
// 4. Fluxo de inicialização (StartFlow)
// ───────────────────────────────────────────────────────────────────────

function createFlowHarness(overrides = {}) {
  const config = {
    ...baseConfig,
    timing: {
      ...baseConfig.timing,
      startConfirmTtlMs: 150,
      startAvailabilityTtlMs: 300,
      ...overrides.timing,
    },
  };
  const store = {
    state: createDefaultState(),
    update(mutator) {
      mutator(this.state);
      return this.state;
    },
    async flush() {},
  };
  const calls = { refresh: [], notifyRequested: [], notifyOnline: [], notifyStartEnded: [] };
  const statusService = {
    snapshot: null,
    next: offlineSnapshot(),
    escalated: 0,
    rescheduled: 0,
    async query() {
      await new Promise((resolve) => setTimeout(resolve, 5));
      this.snapshot = this.next;
      return this.next;
    },
    escalate(ms) {
      this.escalated = ms;
    },
    rescheduleSoon() {
      this.rescheduled += 1;
    },
  };
  const panelService = {
    async refresh(options) {
      calls.refresh.push(options.reason ?? 'auto');
      return { updated: true };
    },
  };
  const announcer = {
    async notifyStartRequested(request) {
      calls.notifyRequested.push(request.id);
      return null;
    },
    async notifyOnline(payload) {
      calls.notifyOnline.push(payload.request?.id ?? 'organic');
      return null;
    },
    async notifyStartEnded(payload) {
      calls.notifyStartEnded.push(payload.outcome);
      return null;
    },
    async notifyOffline() {
      return null;
    },
  };
  const flow = new StartFlow({ config, store, statusService, panelService, announcer, aternos: overrides.aternos ?? null, logger });
  return { flow, store, statusService, panelService, announcer, calls, config };
}

const userA = { id: '100', tag: 'userA#0001' };
const userB = { id: '200', tag: 'userB#0002' };
const admin = { id: '900', tag: 'admin#0001' };

await test('Iniciar com servidor online responde "já está ligado" e não cria solicitação', async () => {
  const h = createFlowHarness();
  h.statusService.next = onlineSnapshot();
  const result = await h.flow.requestStart({ user: userA });
  assert.equal(result.outcome, 'online');
  const notice = startOutcomeNotice(result, h.config);
  assert.match(notice.title, /Já tá ligado! Entra aí e vem jogar\./);
  assert.equal(h.store.state.startRequest, null);
  assert.equal(h.calls.notifyRequested.length, 0);
});

await test('Iniciar com falha de conexão não comprova offline e não cria solicitação', async () => {
  const h = createFlowHarness();
  h.statusService.next = unknownSnapshot();
  const result = await h.flow.requestStart({ user: userA });
  assert.equal(result.outcome, 'unknown');
  assert.equal(h.store.state.startRequest, null);
});

await test('Cliques simultâneos: apenas uma solicitação é criada e o segundo recebe "já está sendo iniciado"', async () => {
  const h = createFlowHarness();
  h.statusService.next = offlineSnapshot();
  const [first, second] = await Promise.all([
    h.flow.requestStart({ user: userA }),
    h.flow.requestStart({ user: userB }),
  ]);
  assert.deepEqual([first.outcome, second.outcome], ['requested', 'starting']);
  assert.equal(h.store.state.stats.startsRequested, 1);
  assert.equal(h.store.state.startRequest.status, REQUEST_STATUS.PENDING);
  assert.equal(h.calls.notifyRequested.length, 1);
  const notice = startOutcomeNotice(second, h.config);
  assert.match(notice.title, /Calma que já tá ligando! Aguarda aí\./);
  // Ainda não pode afirmar que está online
  assert.equal(h.calls.notifyOnline.length, 0);
  assert.equal(h.store.state.stats.startsCompleted, 0);
});

await test('Confirmar início ativa polling acelerado, mas não afirma online sem protocolo', async () => {
  const h = createFlowHarness();
  h.statusService.next = offlineSnapshot();
  await h.flow.requestStart({ user: userA });
  const result = await h.flow.confirmStart({ user: admin });
  assert.equal(result.outcome, 'confirmed');
  assert.equal(h.store.state.startRequest.status, REQUEST_STATUS.CONFIRMED);
  assert.ok(h.statusService.escalated >= h.config.timing.startAvailabilityTtlMs);
  assert.ok(h.statusService.rescheduled >= 1);
  assert.equal(h.calls.notifyOnline.length, 0);
  const again = await h.flow.confirmStart({ user: admin });
  assert.equal(again.outcome, 'already-confirmed');
});

await test('Solicitação só é concluída quando o servidor responde online de verdade', async () => {
  const h = createFlowHarness();
  h.statusService.next = offlineSnapshot();
  await h.flow.requestStart({ user: userA });
  await h.flow.confirmStart({ user: admin });

  // Ainda offline: nada muda
  await h.flow.handleUpdate({ snapshot: offlineSnapshot(), previous: offlineSnapshot(), changed: false, reason: 'loop' });
  assert.equal(h.store.state.startRequest.status, REQUEST_STATUS.CONFIRMED);
  assert.equal(h.calls.notifyOnline.length, 0);

  // Agora sim: online comprovado
  await h.flow.handleUpdate({ snapshot: onlineSnapshot(), previous: offlineSnapshot(), changed: true, reason: 'loop' });
  assert.equal(h.store.state.startRequest, null);
  assert.equal(h.store.state.lastStart.status, REQUEST_STATUS.COMPLETED);
  assert.equal(h.store.state.lastStart.outcome, 'online');
  assert.equal(h.store.state.stats.startsCompleted, 1);
  assert.equal(h.calls.notifyOnline.length, 1);
  assert.ok(h.calls.refresh.includes('start-completed'));
});

await test('Cancelar encerra a solicitação sem anunciar online', async () => {
  const h = createFlowHarness();
  h.statusService.next = offlineSnapshot();
  await h.flow.requestStart({ user: userA });
  const result = await h.flow.cancelStart({ user: userA });
  assert.equal(result.outcome, 'cancelled');
  assert.equal(h.store.state.startRequest, null);
  assert.equal(h.store.state.lastStart.status, REQUEST_STATUS.CANCELLED);
  assert.deepEqual(h.calls.notifyStartEnded, ['cancelled']);
  assert.equal(h.calls.notifyOnline.length, 0);
});

await test('Expiração encerra solicitação pendente e confirmada sem disponibilidade', async () => {
  const h = createFlowHarness({ timing: { startConfirmTtlMs: 25, startAvailabilityTtlMs: 30 } });
  h.statusService.next = offlineSnapshot();
  await h.flow.requestStart({ user: userA });
  await new Promise((resolve) => setTimeout(resolve, 45));
  await h.flow.sweepExpired();
  assert.equal(h.store.state.startRequest, null);
  assert.equal(h.store.state.lastStart.outcome, 'expired');
  assert.deepEqual(h.calls.notifyStartEnded, ['expired']);

  // Confirmação sem o servidor responder a tempo → timeout (nunca "online")
  await new Promise((resolve) => setTimeout(resolve, 15));
  await h.flow.requestStart({ user: userB });
  await h.flow.confirmStart({ user: admin });
  await new Promise((resolve) => setTimeout(resolve, 50));
  await h.flow.handleUpdate({ snapshot: offlineSnapshot(), previous: offlineSnapshot(), changed: false, reason: 'loop' });
  assert.equal(h.store.state.startRequest, null);
  assert.equal(h.store.state.lastStart.outcome, 'timeout');
  assert.equal(h.calls.notifyStartEnded.includes('timeout'), true);
  assert.equal(h.store.state.stats.startsCompleted, 0);
});

await test('Iniciar com solicitação confirmada e servidor online conclui sem travar (sem deadlock)', async () => {
  const h = createFlowHarness();
  h.statusService.next = offlineSnapshot();
  await h.flow.requestStart({ user: userA });
  await h.flow.confirmStart({ user: admin });
  h.statusService.next = onlineSnapshot();

  const result = await Promise.race([
    h.flow.requestStart({ user: userB }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('deadlock: requestStart não retornou')), 1000)),
  ]);
  assert.equal(result.outcome, 'online');
  assert.equal(h.store.state.startRequest, null);
  assert.equal(h.calls.notifyOnline.length, 1);
  assert.equal(h.store.state.stats.startsCompleted, 1);
});

await test('Transição orgânica offline → online anuncia; boot ("inicial") não anuncia', async () => {
  const h = createFlowHarness();
  await h.flow.handleUpdate({ snapshot: onlineSnapshot(), previous: offlineSnapshot(), changed: true, reason: 'inicial' });
  assert.equal(h.calls.notifyOnline.length, 0);
  await h.flow.handleUpdate({ snapshot: onlineSnapshot(), previous: offlineSnapshot(), changed: true, reason: 'loop' });
  assert.equal(h.calls.notifyOnline.length, 1);
  assert.equal(h.calls.notifyOnline[0], 'organic');
});

await test('Aternos: classificação do painel, parser do aceite e detecção de login', async () => {
  assert.equal(classifyAternosPanel({ hasStart: true }), 'offline');
  assert.equal(classifyAternosPanel({ hasStop: true }), 'online');
  assert.equal(classifyAternosPanel({ hasConfirm: true }), 'starting');
  assert.equal(classifyAternosPanel({ label: 'Iniciando ...' }), 'starting');
  assert.equal(classifyAternosPanel({ label: 'Preparando...' }), 'starting');
  assert.equal(classifyAternosPanel({ label: 'Conectado' }), 'online');
  assert.equal(classifyAternosPanel({ label: 'Offline' }), 'offline');
  assert.equal(classifyAternosPanel({ label: 'qualquer' }), 'unknown');
  assert.equal(classifyAternosPanel({ hasStop: true, hasStart: true }), 'online');

  assert.equal(parseStartResponse('{"success":true}').success, true);
  assert.equal(parseStartResponse('{"success":false,"error":"sem creditos"}').success, false);
  assert.match(parseStartResponse('{"success":false,"error":"sem creditos"}').detail, /sem creditos/);
  assert.equal(parseStartResponse('').success, false);
  assert.equal(parseStartResponse('<html>').success, false);

  assert.equal(isAternosLoginUrl('https://aternos.org/go/?ret=abc'), true);
  assert.equal(isAternosLoginUrl('https://aternos.org/servers/abc/'), false);
  assert.equal(isAternosLoginUrl('https://example.com/go/'), false);
  assert.equal(isAternosLoginUrl('nao-e-url'), false);

  // Sem credenciais/desligado não tenta abrir navegador e falha de forma clara.
  const disabled = new AternosService({
    config: { ...baseConfig, aternos: { ...baseConfig.aternos, autoStart: false, username: '', password: '' } },
    logger,
  });
  assert.equal(disabled.enabled, false);
  await assert.rejects(() => disabled.ensureStarted(), (error) => error.code === 'DISABLED');
});

await test('Painel no modo automático não pede confirmação manual e não publica aviso no canal', async () => {
  const now = Date.now();
  const request = {
    id: 'auto1',
    status: REQUEST_STATUS.PENDING,
    requestedBy: '10',
    requestedAt: now,
    expiresAt: now + 60000,
    autoStart: true,
  };
  const payload = buildPanelPayload({ snapshot: offlineSnapshot(), request, config: baseConfig, client: fakeClient });
  const json = JSON.stringify(payload);
  assert.equal(payload.components[0].toJSON().accent_color, THEME.starting.color);
  assert.match(json, /robô tá ligando/i);
  assert.equal(json.includes(BUTTON_IDS.CONFIRM), false, 'Confirmar não deve aparecer no modo automático');
  assert.equal(json.includes(BUTTON_IDS.CANCEL), true);
  const buttons = walkComponents(payload.components).filter((entry) => entry.type === 2);
  for (const button of buttons) assert.equal(button.parentType, 1);

  const { Announcer } = await import('../src/services/anunciador.js');
  const sent = [];
  const channel = {
    id: '456',
    isTextBased: () => true,
    isDMBased: () => false,
    async send(payload2) {
      sent.push(payload2);
      return { id: `msg-${sent.length}` };
    },
  };
  const client = { channels: { fetch: async () => channel } };
  const config = {
    ...baseConfig,
    panel: { ...baseConfig.panel, notifyChannelId: '456', adminRoleId: '777', ownerIds: ['888'] },
    notifications: { enabled: true },
  };
  const store = { state: { panel: { channelId: '456' } } };
  const announcer = new Announcer({ client, config, store, logger });
  await announcer.notifyStartRequested(request);
  assert.equal(sent.length, 0, 'Início automático não deve publicar aviso no canal');

  await announcer.notifyStartEnded({ request, outcome: 'auto-failed', note: 'motivo de teste' });
  assert.equal(sent.length, 1);
  assert.match(JSON.stringify(sent[0]), /não foi concluído/);
  assert.match(JSON.stringify(sent[0]), /não foi anunciado como online/);
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(predicate, timeoutMs = 800) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(5);
  }
  return predicate();
}

await test('Início automático: Aternos aceita → confirmado sozinho, online só com protocolo', async () => {
  let resolveStart;
  let received = null;
  const fakeAternos = {
    enabled: true,
    ensureStarted(options) {
      received = options;
      return new Promise((resolve) => {
        resolveStart = resolve;
      });
    },
  };
  const h = createFlowHarness({ aternos: fakeAternos });
  h.statusService.next = offlineSnapshot();
  const result = await h.flow.requestStart({ user: userA });
  assert.equal(result.outcome, 'requested');
  assert.equal(h.calls.notifyRequested.length, 0, 'Início automático não publica aviso no canal');
  assert.equal(h.store.state.startRequest.autoStart, true);
  assert.equal(h.store.state.startRequest.status, REQUEST_STATUS.PENDING);
  assert.ok(received && received.requestId === result.request.id);

  // Aviso de "pedido registrado" no modo automático não fala em admin confirmar
  const notice = startOutcomeNotice(result, h.config);
  assert.match(notice.title, /Deixei o robô ligando o servidor pra você/);
  assert.equal(h.calls.notifyOnline.length, 0);

  resolveStart({ status: 'accepted', via: 'server-start' });
  assert.equal(await waitFor(() => h.store.state.startRequest?.status === REQUEST_STATUS.CONFIRMED), true);
  assert.equal(h.store.state.startRequest.confirmedBy, 'auto');
  assert.equal(h.store.state.startRequest.autoStartResult, 'accepted');
  assert.equal(h.calls.notifyOnline.length, 0, 'aceite da Aternos não é online');

  // Ainda offline no protocolo: continua aguardando, sem anunciar
  await h.flow.handleUpdate({ snapshot: offlineSnapshot(), previous: offlineSnapshot(), changed: false, reason: 'loop' });
  assert.equal(h.store.state.startRequest?.status, REQUEST_STATUS.CONFIRMED);

  // Só quando o protocolo responde online é que conclui e anuncia
  await h.flow.handleUpdate({ snapshot: onlineSnapshot(), previous: offlineSnapshot(), changed: true, reason: 'loop' });
  assert.equal(h.store.state.startRequest, null);
  assert.equal(h.store.state.lastStart.status, REQUEST_STATUS.COMPLETED);
  assert.equal(h.calls.notifyOnline.length, 1);
  assert.equal(h.store.state.stats.startsCompleted, 1);
});

await test('Início automático: falha do navegador encerra como failed e nunca anuncia online', async () => {
  const fakeAternos = {
    enabled: true,
    async ensureStarted() {
      throw new Error('A Aternos recusou o pedido de início (sem créditos)');
    },
  };
  const h = createFlowHarness({ aternos: fakeAternos });
  h.statusService.next = offlineSnapshot();
  const result = await h.flow.requestStart({ user: userA });
  assert.equal(result.outcome, 'requested');
  assert.equal(await waitFor(() => h.store.state.startRequest === null), true);
  assert.equal(h.store.state.lastStart.status, REQUEST_STATUS.FAILED);
  assert.equal(h.store.state.lastStart.outcome, 'auto-failed');
  assert.deepEqual(h.calls.notifyStartEnded, ['auto-failed']);
  assert.equal(h.calls.notifyOnline.length, 0);
  assert.equal(h.store.state.stats.startsCompleted, 0);
});

await test('Início automático: cancelar interrompe o navegador e não sobrescreve o cancelamento', async () => {
  let aborted = false;
  const fakeAternos = {
    enabled: true,
    ensureStarted({ signal }) {
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          aborted = true;
          reject(Object.assign(new Error('cancelado'), { code: 'ABORTED' }));
        });
      });
    },
  };
  const h = createFlowHarness({ aternos: fakeAternos });
  h.statusService.next = offlineSnapshot();
  await h.flow.requestStart({ user: userA });
  const result = await h.flow.cancelStart({ user: userA });
  assert.equal(result.outcome, 'cancelled');
  assert.equal(aborted, true);
  await sleep(20);
  assert.equal(h.store.state.startRequest, null);
  assert.equal(h.store.state.lastStart.outcome, 'cancelled');
  assert.deepEqual(h.calls.notifyStartEnded, ['cancelled']);
  assert.equal(h.calls.notifyOnline.length, 0);
});

// ───────────────────────────────────────────────────────────────────────
console.log(results.join('\n'));
console.log(`\n${passed}/${results.length} verificações concluídas.`);
