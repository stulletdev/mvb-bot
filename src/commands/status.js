import { SlashCommandBuilder } from 'discord.js';
import { REQUEST_STATUS } from '../constants.js';
import { deferEphemeral, sendEphemeral } from '../ui/messages.js';
import { buildNotice } from '../ui/notices.js';
import { describeStatus } from '../ui/outcomes.js';
import { isRequestActive } from '../ui/panel.js';
import { discordTimestamp } from '../utils/time.js';

export default {
  data: new SlashCommandBuilder()
    .setName('status')
    .setDescription('Consulta o status real do servidor Minecraft neste instante.')
    .setDMPermission(false),

  async execute({ interaction, services }) {
    const { config, statusService, store } = services;
    await deferEphemeral(interaction);

    const snapshot = await statusService.query({ force: true, reason: 'comando:status' });
    const { content } = describeStatus(snapshot, config);

    const hints = ['Consulta real ao protocolo do Minecraft feita agora.'];
    const request = store.state.startRequest;
    if (isRequestActive(request)) {
      hints.unshift(
        request.status === REQUEST_STATUS.CONFIRMED
          ? `🟡 Inicialização confirmada — aguardando o servidor responder (prazo ${discordTimestamp(request.expiresAt)}).`
          : `🟡 Inicialização pendente de confirmação por um administrador (expira ${discordTimestamp(request.expiresAt)}).`,
      );
    }

    await sendEphemeral(interaction, [
      buildNotice({ tone: 'info', title: '📡 Status do servidor', body: content, hints }),
    ]);
  },
};
