/**
 * Textos padronizados de retorno para comandos e botões.
 * Todos são renderizados como avisos efêmeros em Components V2.
 */
import { REQUEST_STATUS, STATES, THEME } from '../constants.js';
import { discordTimestamp } from '../utils/time.js';
import { plainText } from './messages.js';

function line(label, value) {
  return `**${label}:** ${value}`;
}

/** Resumo do status real do servidor para avisos. */
export function describeStatus(snapshot, config) {
  const theme = THEME[snapshot?.state ?? STATES.UNKNOWN] ?? THEME[STATES.UNKNOWN];
  const lines = [
    line('Servidor', config.server.name),
    line('Status', `${theme.emoji} ${theme.label}`),
  ];

  if (snapshot?.state === STATES.ONLINE) {
    const max = snapshot.maxPlayers || config.server.maxPlayersFallback;
    lines.push(line('Jogadores', `${snapshot.players ?? 0}/${max}`));
    if (snapshot.version) lines.push(line('Versão', `\`${plainText(snapshot.version, 40)}\``));
    if (Number.isFinite(snapshot.latency)) lines.push(line('Ping', `\`${snapshot.latency} ms\``));
    if (snapshot.motd) lines.push(line('MOTD', plainText(snapshot.motd, 80)));
  } else if (snapshot?.state === STATES.OFFLINE) {
    lines.push(line('Motivo', `conexão recusada/inexistente (\`${plainText(snapshot.error?.code ?? 'OFFLINE', 32)}\`)`));
  } else {
    lines.push(
      line('Falha', `\`${plainText(snapshot?.error?.code ?? 'SEM_RESPOSTA', 32)}\` — não comprova que o servidor está offline`),
    );
  }

  lines.push(line('Endereço', `\`${plainText(config.server.host, 80)}:${config.server.port}\``));
  lines.push(line('Última atualização', `${discordTimestamp(snapshot?.checkedAt)}`));
  return { theme, content: lines.join('\n') };
}

/** Retorno do botão "Iniciar servidor" / comando /iniciar. */
export function startOutcomeNotice(result, config) {
  const { snapshot, request } = result;
  switch (result.outcome) {
    case 'online': {
      const max = snapshot.maxPlayers || config.server.maxPlayersFallback;
      return {
        tone: 'success',
        title: '🟢 O servidor já está ligado! Entre e aproveite.',
        body: [
          `**Jogadores:** ${snapshot.players ?? 0}/${max}`,
          `**Endereço:** \`${plainText(config.server.host, 80)}:${config.server.port}\``,
        ].join('\n'),
      };
    }
    case 'unknown': {
      const code = plainText(snapshot?.error?.code ?? 'SEM_RESPOSTA', 32);
      return {
        tone: 'warning',
        title: '⚠️ Não consegui consultar o servidor agora',
        body: [
          `A consulta falhou (\`${code}\`) e **não comprova** que o servidor está offline.`,
          'Nenhuma solicitação foi criada. Tente novamente em instantes.',
        ].join('\n'),
        hints: ['Falhas de conexão são tratadas separadamente de um servidor comprovadamente offline.'],
      };
    }
    case 'starting': {
      let detail;
      if (request?.status === REQUEST_STATUS.CONFIRMED) {
        detail =
          request.confirmedBy === 'auto'
            ? 'O início automático já foi acionado e a Aternos aceitou o pedido. O bot está aguardando o servidor responder de verdade.'
            : 'A inicialização já foi confirmada e o bot está aguardando o servidor responder de verdade.';
      } else if (request?.autoStart) {
        detail =
          'Já existe uma solicitação em andamento com início automático: o bot está conduzindo o anúncio e o pedido de início no painel da Aternos.';
      } else {
        detail = 'Já existe uma solicitação aguardando confirmação de um administrador no painel da Aternos.';
      }
      return {
        tone: 'warning',
        title: '⏳ O servidor já está sendo iniciado. Aguarde!',
        body: detail,
        hints: [
          request?.expiresAt ? `Prazo atual: ${discordTimestamp(request.expiresAt)}.` : '',
          'Você receberá um aviso aqui quando o servidor ficar online.',
        ],
      };
    }
    case 'cooldown': {
      const seconds = Math.max(1, Math.ceil((result.remainingMs ?? 0) / 1000));
      return {
        tone: 'neutral',
        title: '⏳ Aguarde um instante',
        body: `Você acabou de enviar uma solicitação. Tente novamente em **${seconds}s**.`,
      };
    }
    case 'requested':
    default: {
      const host = plainText(config.server.host, 80);

      if (request?.autoStart) {
        return {
          tone: 'info',
          title: '🤖 Inicialização automática acionada',
          body: [
            '**O servidor ainda não está online.**',
            `Sua solicitação foi registrada ${discordTimestamp(request.requestedAt)} e expira ${discordTimestamp(request.expiresAt)}.`,
            '',
            '**O que vai acontecer agora:**',
            '1. O bot abre o painel da Aternos em uma janela visível do navegador.',
            '2. Ele aguarda o anúncio e clica em **Iniciar** como um usuário faria (o anúncio precisa terminar).',
            '3. Quando a Aternos aceita, o bot passa a verificar o servidor pelo protocolo do Minecraft.',
            '4. O aviso de 🟢 Online só é enviado quando o servidor responde de verdade.',
          ].join('\n'),
          hints: [
            'Não feche a janela do navegador enquanto o anúncio estiver passando.',
            `Durante o processo o painel exibe 🟡 Iniciando. Endereço: \`${host}:${config.server.port}\``,
          ],
        };
      }

      const steps = [
        '**O servidor ainda não foi iniciado.**',
        `Sua solicitação foi registrada ${discordTimestamp(request.requestedAt)} e expira ${discordTimestamp(request.expiresAt)}.`,
        '',
        '**Próximos passos:**',
        config.aternos.panelUrl
          ? `1. Um administrador abre o [painel da Aternos](${config.aternos.panelUrl}) e liga o servidor manualmente.`
          : '1. Um administrador abre o painel da Aternos e liga o servidor manualmente.',
        '2. O administrador clica em **Confirmar início** no painel (ou usa `/confirmar`).',
        '3. O bot verifica o servidor pelo protocolo do Minecraft e avisa quando ele responder de verdade.',
      ];
      return {
        tone: 'warning',
        title: '⏳ Solicitação de inicialização registrada',
        body: steps.join('\n'),
        hints: [
          'Os administradores foram notificados.',
          `Enquanto isso o painel exibe 🟡 Iniciando. Endereço: \`${host}:${config.server.port}\``,
        ],
      };
    }
  }
}

/** Retorno do botão "Confirmar início" / comando /confirmar. */
export function confirmOutcomeNotice(result) {
  switch (result.outcome) {
    case 'confirmed':
      return {
        tone: 'info',
        title: '✅ Início confirmado — aguardando o servidor',
        body: [
          'A verificação acelerada foi ativada.',
          'O servidor **ainda não foi confirmado como online**: o bot só anunciará quando o protocolo do Minecraft responder.',
        ].join('\n'),
        hints: [`Prazo de espera até ${discordTimestamp(result.request.expiresAt)}.`],
      };
    case 'already-confirmed':
      return {
        tone: 'info',
        title: '⏳ Esta inicialização já foi confirmada',
        body: 'O bot já está aguardando o servidor responder de verdade. Não é necessário confirmar novamente.',
        hints: [`Prazo de espera até ${discordTimestamp(result.request.expiresAt)}.`],
      };
    case 'expired':
      return {
        tone: 'warning',
        title: '⌛ A solicitação expirou',
        body: 'O prazo para confirmar o início terminou. Se o servidor estiver ligado no painel da Aternos, use **Iniciar servidor** novamente.',
      };
    case 'none':
    default:
      return {
        tone: 'neutral',
        title: 'Nenhuma solicitação ativa',
        body: 'Não há inicialização aguardando confirmação no momento.',
        hints: ['Use **Iniciar servidor** para abrir uma nova solicitação.'],
      };
  }
}

/** Retorno do botão "Cancelar" / comando /cancelar. */
export function cancelOutcomeNotice(result) {
  if (result.outcome === 'cancelled') {
    return {
      tone: 'info',
      title: '✖️ Solicitação cancelada',
      body: 'A espera pela inicialização foi cancelada. O servidor não foi iniciado pelo bot.',
      hints: ['Você pode solicitar novamente quando quiser.'],
    };
  }
  return {
    tone: 'neutral',
    title: 'Nenhuma solicitação ativa',
    body: 'Não há inicialização em andamento para cancelar.',
  };
}

/** Retorno do botão "Atualizar" / comando /painel atualizar. */
export function refreshOutcomeNotice(snapshot, refreshResult, config) {
  const { content } = describeStatus(snapshot, config);
  if (refreshResult?.skipped) {
    return {
      tone: 'warning',
      title: '🔄 Status consultado — painel não publicado',
      body: `${content}\n\nNenhum painel está registrado. Use \`/painel publicar\` para criar o painel.`,
    };
  }
  if (refreshResult?.recreated) {
    return {
      tone: 'warning',
      title: '🔄 Painel recriado e atualizado',
      body: `${content}\n\nA mensagem anterior não existia mais; uma nova foi enviada e registrada.`,
    };
  }
  return {
    tone: 'info',
    title: '🔄 Painel atualizado',
    body: content,
    hints: ['A mensagem do painel foi editada no mesmo lugar — nenhuma duplicata foi criada.'],
  };
}

