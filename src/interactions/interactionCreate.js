/**
 * Ponto único de entrada das interações (comandos e botões).
 * Todo erro é capturado e respondido de forma efêmera, sem derrubar o bot.
 */
import { Events } from 'discord.js';
import { handleButton } from './buttonHandler.js';
import { buildNotice } from '../ui/notices.js';
import { sendEphemeral } from '../ui/messages.js';
import { unexpectedNotice } from '../ui/guards.js';
import { UserError } from '../utils/errors.js';

const COOLDOWN_COMMANDS = new Set(['status', 'iniciar', 'confirmar', 'cancelar']);
const COMMAND_COOLDOWN_MS = 2_000;

export function registerInteractionHandler(client, services) {
  client.on(Events.InteractionCreate, async (interaction) => {
    try {
      if (interaction.isChatInputCommand()) {
        const command = services.commands.get(interaction.commandName);
        if (!command) return;

        if (COOLDOWN_COMMANDS.has(interaction.commandName)) {
          const key = `cmd:${interaction.commandName}:${interaction.user.id}`;
          const remaining = services.commandCooldown.consume(key, COMMAND_COOLDOWN_MS);
          if (remaining > 0) {
            await sendEphemeral(interaction, [
              buildNotice({
                tone: 'neutral',
                title: '⏳ Calma lá, apressado!',
                body: `Espera **${(remaining / 1000).toFixed(1)}s** pra usar \`/${interaction.commandName}\` de novo.`,
              }),
            ]);
            return;
          }
        }

        await command.execute({ interaction, services });
        return;
      }

      if (interaction.isButton()) {
        await handleButton(interaction, services);
      }
      // Outros tipos (selects/modais) não são utilizados por este bot.
    } catch (error) {
      const scope = interaction.isChatInputCommand?.()
        ? `/${interaction.commandName}`
        : `botão:${interaction.customId ?? '?'}`;
      services.logger.error(`Deu ruim em ${scope}: ${error?.stack ?? error}`);
      await replyError(interaction, error, services);
    }
  });
}

async function replyError(interaction, error, services) {
  if (typeof interaction.isRepliable !== 'function' || !interaction.isRepliable()) return;
  try {
    if (error instanceof UserError) {
      await sendEphemeral(interaction, [
        buildNotice({
          tone: error.tone ?? 'danger',
          title: '⚠️ Não deu pra concluir',
          body: error.message,
          hints: error.hint ? [error.hint] : [],
        }),
      ]);
      return;
    }
    await sendEphemeral(interaction, [unexpectedNotice(error, services.logger)]);
  } catch (replyFailure) {
    services.logger.warn(`Não consegui responder ao erro da interação: ${replyFailure?.message ?? replyFailure}`);
  }
}
