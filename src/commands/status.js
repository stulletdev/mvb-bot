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
    .setDescription('Dá uma espiada ao vivo no servidor Minecraft.')
    .setDMPermission(false),

  async execute({ interaction, services }) {
    const { config, statusService, store } = services;
    await deferEphemeral(interaction);

    const snapshot = await statusService.query({ force: true, reason: 'comando:status' });
    const { content } = describeStatus(snapshot, config);

    const hints = ['Consultei o protocolo do Minecraft agorinha.'];
    const request = store.state.startRequest;
    if (isRequestActive(request)) {
      hints.unshift(
        request.status === REQUEST_STATUS.CONFIRMED
          ? `🟡 Início confirmado — tô esperando o servidor responder (prazo ${discordTimestamp(request.expiresAt)}).`
          : `🟡 Pedido esperando algum admin confirmar (expira ${discordTimestamp(request.expiresAt)}).`,
      );
    }

    await sendEphemeral(interaction, [
      buildNotice({ tone: 'info', title: '📡 Status na real', body: content, hints }),
    ]);
  },
};
