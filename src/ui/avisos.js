/**
 * Avisos efêmeros (respostas a comandos e botões) em Components V2.
 * Nenhum embed é utilizado em nenhum lugar do bot.
 */
import { ContainerBuilder, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder } from 'discord.js';
import { NOTICE_COLORS } from '../constantes.js';

/**
 * Monta um Container de aviso.
 * @param {{ tone?: keyof typeof NOTICE_COLORS, title?: string, body?: string, hints?: string[] }} options
 */
export function buildNotice({ tone = 'info', title = '', body = '', hints = [] }) {
  const container = new ContainerBuilder().setAccentColor(NOTICE_COLORS[tone] ?? NOTICE_COLORS.info);

  const parts = [];
  if (title) parts.push(`### ${title}`);
  if (body) parts.push(body);
  if (parts.length > 0) {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(parts.join('\n')),
    );
  }

  const filteredHints = hints.filter(Boolean);
  if (filteredHints.length > 0) {
    container.addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
    );
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(filteredHints.map((hint) => `-# ${hint}`).join('\n')),
    );
  }

  return container;
}

/** Atalho: Container de aviso já dentro de um array de componentes. */
export function noticeComponents(options) {
  return [buildNotice(options)];
}
