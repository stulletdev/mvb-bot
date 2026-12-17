/**
 * Helpers de envio para Components V2.
 *
 * Regras da API do Discord:
 *  - Mensagens com IS_COMPONENTS_V2 só podem conter `components` (sem content/embeds).
 *  - Em respostas diferidas (defer + editReply), o flag Ephemeral NÃO pode ser
 *    enviado no edit; apenas IS_COMPONENTS_V2.
 */
import { MessageFlags } from 'discord.js';

const NO_MENTIONS = Object.freeze({ parse: [] });

/** Payload padrão de mensagem Components V2 (não efêmera). */
export function v2Message(components, { allowedMentions = NO_MENTIONS } = {}) {
  return {
    flags: MessageFlags.IsComponentsV2,
    components,
    allowedMentions,
  };
}

/** Payload de resposta efêmera Components V2. */
export function ephemeralMessage(components, { allowedMentions = NO_MENTIONS } = {}) {
  return {
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
    components,
    allowedMentions,
  };
}

/**
 * Responde de forma efêmera, funcionando tanto para respostas diretas
 * quanto para interações que já passaram por deferReply.
 */
export async function sendEphemeral(interaction, components, { allowedMentions = NO_MENTIONS } = {}) {
  if (interaction.deferred || interaction.replied) {
    return interaction.editReply({
      flags: MessageFlags.IsComponentsV2,
      components,
      allowedMentions,
    });
  }
  return interaction.reply(ephemeralMessage(components, { allowedMentions }));
}

/** Garante que a interação foi reconhecida (sem enviar flag inválida). */
export async function deferEphemeral(interaction) {
  if (interaction.deferred || interaction.replied) return;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
}

/** Sanitiza texto dinâmico para exibição em Text Display. */
export function plainText(value, maxLength = 120) {
  if (value === null || value === undefined) return '';
  const clean = String(value)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[*_`~|\\<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, maxLength - 3)}...`;
}
