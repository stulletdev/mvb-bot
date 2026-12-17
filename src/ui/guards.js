/**
 * Guardas reutilizáveis por comandos e botões.
 */
import { isAdminMember } from '../permissions.js';
import { buildNotice } from './notices.js';
import { sendEphemeral } from './messages.js';

/**
 * Garante que o membro é administrador do MVB.
 * Se não for, responde de forma efêmera e retorna false.
 */
export async function ensureAdmin(interaction, services) {
  if (isAdminMember(interaction.member, services.config)) return true;
  await sendEphemeral(interaction, [
    buildNotice({
      tone: 'danger',
      title: '🛡️ Área restrita',
      body: 'Só admins do MVB podem fazer isso.',
      hints: [
        'Precisa ter o cargo configurado (`ADMIN_ROLE_ID`), estar em `OWNER_IDS` ou ter a permissão **Gerenciar Servidor**.',
      ],
    }),
  ]);
  return false;
}

/** Container padrão para erros inesperados. */
export function unexpectedNotice(error, logger) {
  logger?.error?.(`Deu ruim numa interação: ${error?.stack ?? error}`);
  return buildNotice({
    tone: 'danger',
    title: '❌ Opa, algo deu errado',
    body: 'Não consegui concluir a ação agora. O erro foi anotado no console do bot.',
    hints: ['Tenta de novo daqui a pouco.'],
  });
}
