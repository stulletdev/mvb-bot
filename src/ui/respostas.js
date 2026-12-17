/**
 * Textos padronizados de retorno para comandos e botões.
 * Todos são renderizados como avisos efêmeros em Components V2.
 */
import { REQUEST_STATUS, STATES, THEME } from '../constantes.js';
import { discordTimestamp } from '../utils/tempo.js';
import { plainText } from './mensagens.js';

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
        title: '🟢 Já tá ligado! Entra aí e vem jogar.',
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
        title: '⚠️ Deu ruim na consulta agora',
        body: [
          `A consulta falhou (\`${code}\`) e **não comprova** que o servidor está offline.`,
          'Não criei nenhum pedido. Tenta de novo daqui a pouco.',
        ].join('\n'),
        hints: ['Falha de conexão é diferente de servidor offline de verdade — não misturo as duas.'],
      };
    }
    case 'starting': {
      let detail;
      if (request?.status === REQUEST_STATUS.CONFIRMED) {
        detail =
          request.confirmedBy === 'auto'
            ? 'O robô já pediu o início e a Aternos aceitou. Agora é só esperar o servidor responder de verdade.'
            : 'O início já foi confirmado e tô esperando o servidor responder de verdade.';
      } else if (request?.autoStart) {
        detail =
          'Já tem um pedido rolando com início automático: tô passando pelo anúncio e mandando o pedido de início no painel da Aternos.';
      } else {
        detail = 'Já tem um pedido esperando algum admin confirmar no painel da Aternos.';
      }
      return {
        tone: 'warning',
        title: '⏳ Calma que já tá ligando! Aguarda aí.',
        body: detail,
        hints: [
          request?.expiresAt ? `Prazo atual: ${discordTimestamp(request.expiresAt)}.` : '',
          'Quando o servidor ficar online, eu aviso aqui.',
        ],
      };
    }
    case 'cooldown': {
      const seconds = Math.max(1, Math.ceil((result.remainingMs ?? 0) / 1000));
      return {
        tone: 'neutral',
        title: '⏳ Respira!',
        body: `Você acabou de mandar um pedido. Tenta de novo em **${seconds}s**.`,
      };
    }
    case 'requested':
    default: {
      const host = plainText(config.server.host, 80);

      if (request?.autoStart) {
        return {
          tone: 'info',
          title: '🤖 Deixei o robô ligando o servidor pra você',
          body: [
            '**Ainda não tá online, calma.**',
            `Seu pedido entrou ${discordTimestamp(request.requestedAt)} e expira ${discordTimestamp(request.expiresAt)}.`,
            '',
            '**O que vai rolar agora:**',
            '1. Eu abro o painel da Aternos no navegador.',
            '2. Espero o anúncio terminar e clico em **Iniciar** (o anúncio tem que rolar até o fim).',
            '3. Quando a Aternos aceitar, passo a checar o servidor pelo protocolo do Minecraft.',
            '4. Só solto o 🟢 Online quando o servidor responder de verdade.',
          ].join('\n'),
          hints: [
            'Não fecha a janela do navegador enquanto o anúncio tiver rolando.',
            `No meio do processo o painel fica em 🟡 Iniciando. Endereço: \`${host}:${config.server.port}\``,
          ],
        };
      }

      const steps = [
        '**O servidor ainda não foi iniciado.**',
        `Seu pedido entrou ${discordTimestamp(request.requestedAt)} e expira ${discordTimestamp(request.expiresAt)}.`,
        '',
        '**Próximos passos:**',
        config.aternos.panelUrl
          ? `1. Um admin abre o [painel da Aternos](${config.aternos.panelUrl}) e liga o servidor na mão.`
          : '1. Um admin abre o painel da Aternos e liga o servidor na mão.',
        '2. O admin clica em **Confirmar início** no painel (ou manda `/confirmar`).',
        '3. Eu checo o servidor pelo protocolo do Minecraft e aviso quando ele responder de verdade.',
      ];
      return {
        tone: 'warning',
        title: '⏳ Pedido de início registrado',
        body: steps.join('\n'),
        hints: [
          'Os admins já foram avisados.',
          `Enquanto isso o painel fica em 🟡 Iniciando. Endereço: \`${host}:${config.server.port}\``,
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
        title: '✅ Fechado! Agora é só esperar o servidor',
        body: [
          'Liguei a verificação acelerada.',
          'O servidor **ainda não foi confirmado como online**: só solto o aviso quando o protocolo do Minecraft responder.',
        ].join('\n'),
        hints: [`Fico de olho até ${discordTimestamp(result.request.expiresAt)}.`],
      };
    case 'already-confirmed':
      return {
        tone: 'info',
        title: '⏳ Já tá confirmado, pode deixar',
        body: 'Já tô aqui esperando o servidor responder de verdade. Não precisa confirmar de novo.',
        hints: [`Fico de olho até ${discordTimestamp(result.request.expiresAt)}.`],
      };
    case 'expired':
      return {
        tone: 'warning',
        title: '⌛ O pedido expirou',
        body: 'O prazo pra confirmar o início acabou. Se o servidor já tiver ligado no painel da Aternos, usa **Iniciar servidor** de novo.',
      };
    case 'none':
    default:
      return {
        tone: 'neutral',
        title: 'Nenhum pedido ativo',
        body: 'Não tem nenhuma inicialização esperando confirmação agora.',
        hints: ['Usa **Iniciar servidor** pra abrir um pedido novo.'],
      };
  }
}

/** Retorno do botão "Cancelar" / comando /cancelar. */
export function cancelOutcomeNotice(result) {
  if (result.outcome === 'cancelled') {
    return {
      tone: 'info',
      title: '✖️ Pedido cancelado',
      body: 'Cancelei a espera. O servidor não foi iniciado por mim.',
      hints: ['Pode pedir de novo quando quiser.'],
    };
  }
  return {
    tone: 'neutral',
    title: 'Nenhum pedido ativo',
    body: 'Não tem inicialização rolando pra cancelar.',
  };
}

/** Retorno do botão "Atualizar" / comando /painel atualizar. */
export function refreshOutcomeNotice(snapshot, refreshResult, config) {
  const { content } = describeStatus(snapshot, config);
  if (refreshResult?.skipped) {
    return {
      tone: 'warning',
      title: '🔄 Consultei o status — mas o painel não tá publicado',
      body: `${content}\n\nNão tem painel registrado. Usa \`/painel publicar\` pra criar.`,
    };
  }
  if (refreshResult?.recreated) {
    return {
      tone: 'warning',
      title: '🔄 Painel recriado e atualizado',
      body: `${content}\n\nA mensagem antiga não existia mais; mandei uma nova e registrei.`,
    };
  }
  return {
    tone: 'info',
    title: '🔄 Painel atualizado na régua',
    body: content,
    hints: ['Editei a mensagem do painel no mesmo lugar — nenhuma mensagem nova foi criada.'],
  };
}

