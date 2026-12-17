/**
 * Painel principal do MVB em Discord Components V2.
 *
 * Estrutura (tudo dentro de um único ContainerBuilder):
 *   Section  → título + thumbnail
 *   Separator
 *   TextDisplay → status do servidor
 *   Separator
 *   TextDisplay → central de controle
 *   ActionRow → [Iniciar servidor] [Atualizar] [Copiar IP]
 *   (quando há solicitação ativa)
 *     Separator
 *     TextDisplay → detalhes da solicitação
 *     ActionRow → [Confirmar início] [Cancelar] [Abrir Aternos]
 *   Separator
 *   TextDisplay → rodapé MVB
 *
 * Nenhum embed é usado. Todos os botões ficam em ActionRows dentro do Container.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
} from 'discord.js';
import { BRAND, BUTTON_IDS, EMOJI, REQUEST_STATUS, STATES, THEME } from '../constantes.js';
import { discordTimestamp, formatDuration } from '../utils/tempo.js';
import { plainText, v2Message } from './mensagens.js';

const ACTIVE_REQUEST_STATUSES = new Set([REQUEST_STATUS.PENDING, REQUEST_STATUS.CONFIRMED]);
const FALLBACK_THUMBNAIL = 'https://cdn.discordapp.com/embed/avatars/0.png';

/** Solicitação de início ainda válida? */
export function isRequestActive(request, now = Date.now()) {
  return Boolean(
    request &&
      ACTIVE_REQUEST_STATUSES.has(request.status) &&
      Number(request.expiresAt) > now,
  );
}

/** Estado exibido no painel (considera solicitação em andamento). */
export function effectiveState(snapshot, request, now = Date.now()) {
  if (isRequestActive(request, now)) return STATES.STARTING;
  return snapshot?.state ?? STATES.UNKNOWN;
}

function progressBar(current, max) {
  const total = 10;
  if (!max || max <= 0) return '';
  const ratio = Math.min(1, Math.max(0, (current ?? 0) / max));
  const filled = Math.min(total, Math.max(current > 0 ? 1 : 0, Math.round(ratio * total)));
  return `${'▰'.repeat(filled)}${'▱'.repeat(total - filled)}`;
}

function buildStatusContent({ snapshot, request, state, config, theme }) {
  const lines = [];
  lines.push(`### ${theme.emoji} RADAR DO SERVIDOR`);
  lines.push(`**Servidor:** ${config.server.name}`);
  lines.push(`**Status:** ${theme.emoji} ${theme.label}`);

  const host = plainText(config.server.host, 80);
  const port = config.server.port;
  const online = state === STATES.ONLINE;

  if (online) {
    const players = snapshot?.players ?? 0;
    const max = snapshot?.maxPlayers || config.server.maxPlayersFallback;
    lines.push(`**Jogadores:** ${players}/${max} ${progressBar(players, max)}`.trim());
  } else {
    lines.push('**Jogadores:** —');
  }

  lines.push(`**Endereço:** \`${host}\``);
  lines.push(`**Porta:** \`${port}\``);

  if (online) {
    const details = [];
    if (snapshot?.version) details.push(`**Versão:** \`${plainText(snapshot.version, 40)}\``);
    if (Number.isFinite(snapshot?.latency)) details.push(`**Ping:** \`${snapshot.latency} ms\``);
    if (details.length > 0) lines.push(details.join(' • '));
    if (snapshot?.motd) lines.push(`**MOTD:** ${plainText(snapshot.motd, 80)}`);
  }

  lines.push(`**Última atualização:** ${discordTimestamp(snapshot?.checkedAt)}`);

  if (state === STATES.OFFLINE) {
    lines.push('');
    lines.push('-# O servidor tá dormindo 😴. Clica em **Iniciar servidor** que eu acordo ele pra galera.');
  } else if (state === STATES.UNKNOWN) {
    lines.push('');
    const code = plainText(snapshot?.error?.code ?? 'SEM_RESPOSTA', 32);
    lines.push(`-# ⚠️ Deu ruim na consulta (\`${code}\`). Isso **não comprova** que o servidor caiu — já vou tentar de novo sozinho.`);
  } else if (state === STATES.STARTING && request) {
    lines.push('');
    lines.push(`**Solicitado por:** <@${request.requestedBy}> • ${discordTimestamp(request.requestedAt)}`);
    if (request.status === REQUEST_STATUS.PENDING) {
      if (request.autoStart) {
        lines.push('**Confirmação:** 🤖 o robô tá mexendo na Aternos agora…');
      } else {
        lines.push('**Confirmação:** 🟡 esperando algum admin confirmar no painel da Aternos');
      }
      lines.push(`**Expira:** ${discordTimestamp(request.expiresAt)} (${formatDuration(request.expiresAt - Date.now())})`);
      lines.push('-# Só considero o servidor no ar quando ele responder de verdade no protocolo do Minecraft.');
    } else if (request.confirmedBy === 'auto') {
      lines.push(`**Confirmação:** 🤖 Aternos aceitou o pedido em ${discordTimestamp(request.confirmedAt ?? request.requestedAt)}`);
      lines.push('-# Tô de olho: o status vira 🟢 sozinho assim que o servidor responder.');
    } else {
      lines.push(
        `**Confirmação:** ✅ <@${request.confirmedBy ?? request.requestedBy}> • ${discordTimestamp(request.confirmedAt ?? request.requestedAt)}`,
      );
      lines.push('-# Tô de olho: o status vira 🟢 sozinho assim que o servidor responder.');
    }
  }

  return lines.join('\n');
}

function mainActionRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(BUTTON_IDS.START)
      .setLabel('Iniciar servidor')
      .setEmoji(EMOJI.start)
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(BUTTON_IDS.REFRESH)
      .setLabel('Atualizar')
      .setEmoji(EMOJI.refresh)
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(BUTTON_IDS.COPY_IP)
      .setLabel('Copiar IP')
      .setEmoji(EMOJI.copy)
      .setStyle(ButtonStyle.Secondary),
  );
}

function requestActionRow(request, config) {
  const row = new ActionRowBuilder();

  if (request.status === REQUEST_STATUS.PENDING && !request.autoStart) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(BUTTON_IDS.CONFIRM)
        .setLabel('Confirmar início')
        .setEmoji(EMOJI.confirm)
        .setStyle(ButtonStyle.Primary),
    );
  }

  row.addComponents(
    new ButtonBuilder()
      .setCustomId(BUTTON_IDS.CANCEL)
      .setLabel(request.status === REQUEST_STATUS.PENDING ? 'Cancelar' : 'Cancelar espera')
      .setEmoji(EMOJI.cancel)
      .setStyle(ButtonStyle.Danger),
  );

  if (config.aternos.panelUrl) {
    row.addComponents(
      new ButtonBuilder()
        .setLabel('Abrir Aternos')
        .setEmoji(EMOJI.link)
        .setStyle(ButtonStyle.Link)
        .setURL(config.aternos.panelUrl),
    );
  }

  return row;
}

function requestContent(request, config) {
  const lines = [];
  if (request.status === REQUEST_STATUS.PENDING) {
    if (request.autoStart) {
      lines.push('**🤖 O robô tá ligando o servidor pra você**');
      lines.push(
        '-# Tô passando pelo anúncio da Aternos e clicando em Iniciar. Quando a Aternos aceitar, a confirmação aparece aqui e eu sigo de olho até o Minecraft responder de verdade.',
      );
    } else {
      lines.push('**⏳ Falta um admin ligar o servidor**');
      lines.push(
        '-# 1. Abre o painel da Aternos e liga o servidor na mão.\n-# 2. Um admin clica em **Confirmar início**.\n-# 3. Eu checo o servidor de verdade e troco o painel pra 🟢.',
      );
    }
  } else if (request.confirmedBy === 'auto') {
    lines.push('**🟡 Tá quase! O servidor tá acordando**');
    lines.push(
      '-# A Aternos já aceitou o pedido. Tô esperando o servidor responder no protocolo do Minecraft — só marco 🟢 quando ele responder de verdade.',
    );
  } else {
    lines.push('**🟡 Tá quase! O servidor tá acordando**');
    lines.push(
      '-# Um admin confirmou o início. Tô esperando o servidor responder no protocolo do Minecraft — nada de dizer que tá ligado antes da hora.',
    );
  }
  if (!config.aternos.panelUrl) {
    lines.push('-# Configura ATERNOS_PANEL_URL pra aparecer o botão de acesso ao painel da Aternos.');
  }
  return lines.join('\n');
}

function buildThumbnail(config, client) {
  const url =
    config.panel.thumbnailUrl ||
    client?.user?.displayAvatarURL?.({ extension: 'png', size: 256, forceStatic: true }) ||
    FALLBACK_THUMBNAIL;
  return new ThumbnailBuilder().setURL(url).setDescription(`${BRAND.name} — logo`);
}

/**
 * Monta o Container completo do painel.
 * @returns {ContainerBuilder}
 */
export function buildPanelContainer({ snapshot, request, config, client, now = Date.now() }) {
  const activeRequest = isRequestActive(request, now) ? request : null;
  const state = effectiveState(snapshot, activeRequest, now);
  const theme = THEME[state] ?? THEME[STATES.UNKNOWN];

  const container = new ContainerBuilder().setAccentColor(theme.color);

  // ── Cabeçalho: Section com texto + thumbnail ─────────────────────────
  container.addSectionComponents(
    new SectionBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
          `## ${EMOJI.city} MINECRAFT VIDA BOA\n*O QG da galera — bora jogar?*`,
        ),
      )
      .setThumbnailAccessory(buildThumbnail(config, client)),
  );

  container.addSeparatorComponents(
    new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
  );

  // ── Status do servidor ───────────────────────────────────────────────
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      buildStatusContent({ snapshot, request: activeRequest, state, config, theme }),
    ),
  );

  container.addSeparatorComponents(
    new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
  );

  // ── Central de controle ──────────────────────────────────────────────
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      `### ${EMOJI.control} CENTRAL DE CONTROLE\n-# Manda ver nos botões abaixo. Só admins conseguem confirmar ou cancelar um início.`,
    ),
  );
  container.addActionRowComponents(mainActionRow());

  // ── Solicitação de início em andamento ───────────────────────────────
  if (activeRequest) {
    container.addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
    );
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(requestContent(activeRequest, config)),
    );
    container.addActionRowComponents(requestActionRow(activeRequest, config));
  }

  // ── Rodapé ───────────────────────────────────────────────────────────
  container.addSeparatorComponents(
    new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
  );
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      `**${BRAND.short} — ${BRAND.name}**\n-# *${BRAND.tagline}*`,
    ),
  );

  return container;
}

/** Payload pronto para enviar/editar o painel. */
export function buildPanelPayload(options) {
  return v2Message([buildPanelContainer(options)]);
}

/** Hash simples do conteúdo para evitar edições idênticas. */
export function panelFingerprint(payload) {
  return JSON.stringify(payload.components.map((component) => component.toJSON?.() ?? component));
}

/** Conteúdo do aviso efêmero "copiar IP". */
export function buildIpNoticeContent(config) {
  const host = plainText(config.server.host, 80);
  return {
    title: `${EMOJI.copy} IP do servidor na mão`,
    body: [
      `**Endereço:** \`${host}\``,
      `**Porta:** \`${config.server.port}\``,
      `**Para conectar:** \`${host}:${config.server.port}\``,
    ].join('\n'),
    hints: ['No Minecraft, vai em “Multijogador → Adicionar servidor” e cola isso aí.'],
  };
}
