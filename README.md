# 🤖 MVB Bot — Painel de Controle do Minecraft Vida Boa

Bot em **Node.js** + **discord.js 14.28+** para gerenciar o servidor **Minecraft Vida Boa (MVB)** direto do Discord, usando **Discord Components V2** — **sem embeds tradicionais**.

> O painel é uma única mensagem viva, com botões dentro de `ActionRow`s dentro de um `Container`, atualizada automaticamente conforme o estado real do servidor.

---

## 💡 Como eu pensei o bot

Eu tenho um servidor de Minecraft com os amigos hospedado na Aternos, e o problema era sempre o mesmo: **ninguém queria abrir o site, fazer login, esperar o anúncio e clicar em Iniciar.** No fim, o servidor ficava offline porque dava preguiça.

Foi daí que surgiu a ideia do **MVB Bot**: transformar tudo isso em um botão dentro do Discord.

---

### 🧩 As decisões que tomei

Cada uma veio de algo que me incomodava antes.

#### 📌 Uma mensagem só, sempre

Odeio canal de servidor cheio de mensagens repetidas de bot. Então o painel é uma mensagem única que o bot **edita** conforme o status muda — nunca duplica o painel a cada atualização.

#### 🎨 Sem embeds

Quando vi que o Discord já tinha os **Components V2**, quis montar o painel inteiro com `Container`, `Section`, `Thumbnail`, `Separator`, `TextDisplay` e `ActionRow`. Fica com cara de app nativo, e não com os embeds quadrados de sempre.

#### ✅ Status só com prova real

O bot nunca podia dizer "online" só porque eu cliquei no botão ou porque a Aternos aceitou o pedido. Ele só mostra 🟢 quando o **protocolo do Minecraft responde de verdade**.

Se a consulta falhar (timeout, DNS, rede), aparece ⚠️ **sem resposta** em vez de mentir que o servidor caiu.

#### 🖱️ Um botão que resolve tudo

O botão 🟢 **Iniciar servidor** já consulta o servidor antes de decidir:

| Situação | O que o bot faz |
| :--- | :--- |
| 🟢 Servidor já online | Responde "já está ligado, entre e aproveite" |
| 🔴 Offline comprovado | Cria a solicitação e cuida do resto |
| ⚠️ Sem resposta | Avisa que não conseguiu confirmar e não cria nada |

#### 🔇 Sem spam no canal

Por padrão o bot **não manda aviso separado nenhum** — só edita o painel.

O aviso de *"Inicialização automática acionada"* eu tirei justamente porque era ruído: quem clicou já recebe a resposta efêmera explicando o que vai acontecer.

#### 🤖 Modo manual e modo automático

Nem todo mundo quer (ou pode) usar automação na Aternos. Então deixei os dois:

- **Manual** — um admin liga o servidor e clica em **Confirmar início**.
- **Automático** — o bot abre o Chromium, espera o anúncio, clica em **Iniciar** e aguarda a Aternos aceitar o pedido.

Sem usuário/senha no `.env`, ele usa o manual.

#### 🔒 Seguro contra clique duplo

Todo mundo clica no botão ao mesmo tempo quando o servidor cai. Coloquei `Mutex`, cooldown por usuário e bloqueio de solicitação duplicada para o bot não abrir dois navegadores nem criar duas solicitações.

#### 🪟 Fácil para quem não mexe com terminal

Fiz o `start.bat` para o pessoal só dar dois cliques: ele confere o Node, instala as dependências, cria o `.env` se faltar e inicia o bot.

---

## ✨ Funcionalidades

### 🖼️ Painel

- **Painel nativo Components V2**: `ContainerBuilder`, `SectionBuilder`, `ThumbnailBuilder`, `TextDisplayBuilder`, `SeparatorBuilder`, `ActionRowBuilder` e `ButtonBuilder`, com `MessageFlags.IsComponentsV2`.
- **Sem embeds**: nenhuma mensagem do bot usa `EmbedBuilder`. Em mensagens V2 também não há `content` misturado.
- **Painel auto-atualizável**: monitoramento periódico; o loop acelera enquanto há uma inicialização em andamento.
- **Persistência** do ID da mensagem do painel, solicitação em andamento e último status em `data/state.json` (escrita atômica).
- **Tratamento de erros** centralizado em todas as interações.

### 🎮 Botões dentro do Container

| Botão | O que faz |
| :--- | :--- |
| 🟢 **Iniciar servidor** | Consulta o servidor antes de decidir; nunca diz que iniciou sem confirmação real. |
| 🔄 **Atualizar** | Consulta agora, edita o painel (sem duplicar mensagens) e informa o resultado de forma efêmera. |
| 📋 **Copiar IP** | Envia endereço e porta em mensagem efêmera. |

### 🔍 Monitoramento real

- **Consulta real ao protocolo do Minecraft** (`minecraft-server-util`), com timeout, cache e single-flight (uma consulta por vez).
- **Três estados principais** — 🟢 Online, 🔴 Offline, 🟡 Iniciando — e tratamento separado para **falha de conexão** (⚠️ Sem resposta), que **não** é tratada como servidor offline.

### 🚀 Inicialização (Aternos)

- **Dois modos de inicialização**:
  - 🤖 **Automático** (com credenciais no `.env`): o bot abre o Chromium, aguarda o anúncio, clica em **Iniciar** e espera a Aternos aceitar o pedido; depois verifica o protocolo do Minecraft e edita o painel para 🟢 somente quando o servidor **responde online de verdade**.
  - ✋ **Manual** (fallback sem credenciais ou com `ATERNOS_AUTO_START=false`): solicitação → confirmação no painel → verificação acelerada → painel editado para 🟢 somente com online comprovado.
- **Sem mensagens de spam**: por padrão o bot não envia avisos separados no canal — ele apenas **edita a mensagem do painel** quando o estado muda (ex.: 🔴 offline → 🟢 online). Para voltar a receber avisos no canal de notificações, use `NOTIFY_MESSAGES_ENABLED=true`.
- **Proteção contra cliques simultâneos**: `Mutex` serializa o fluxo; cooldown por usuário; solicitações duplicadas são bloqueadas.
- **Comandos administrativos** para publicar, atualizar, remover e inspecionar o painel.

> [!WARNING]
> **Aviso importante (Aternos):** os Termos de Serviço da Aternos proíbem automação do site (seção 5.2). O modo automático é opcional, roda por conta e risco do dono da conta e pode levar à suspensão/exclusão da conta e dos servidores. Veja [Início automático e Termos da Aternos](#-início-automático-e-termos-da-aternos).

---

## 🖥️ Requisitos

| Requisito | Versão / observação |
|---|---|
| Windows | 10/11 (o projeto também roda em Linux/macOS com `npm start`) |
| Node.js | **20.18 ou superior** (recomendado 22 LTS) |
| Discord.js | 14.28.1 (instalado pelo `npm install`) |
| Minecraft Server Util | 5.4.4 (consultas Java Edition) |
| dotenv | 18.x |
| Playwright Core | 1.65.2 (instalado pelo `npm install`; usado só no início automático) |
| Navegador | Chrome, Edge ou Chromium instalado (o modo automático abre uma **janela real na tela**) |

---

## 🚀 Instalação no Windows (passo a passo)

### 1. Instale o Node.js
Baixe o instalador LTS em <https://nodejs.org> e instale. Confirme no Prompt de Comando:

```bat
node -v
npm -v
```

### 2. Crie o bot no Discord Developer Portal
1. Acesse <https://discord.com/developers/applications> → **New Application** → dê o nome **MVB Bot** (pode subir um ícone/logo).
2. Em **General Information**, copie o **Application ID** (será o `DISCORD_CLIENT_ID`).
3. Em **Bot**, clique em **Reset Token**, copie o token (será o `DISCORD_TOKEN`). **Nunca compartilhe o token.**
4. Ainda em **Bot**, não é necessário ativar nenhum *Privileged Gateway Intent* — o bot usa apenas o intent `Guilds` (necessário para comandos de barra e componentes).
5. Em **OAuth2 → URL Generator**, marque:
   - Scopes: `bot` e `applications.commands`
   - Bot Permissions: **View Channels**, **Send Messages**, **Read Message History** (opcional: *Embed Links*)
   - Para canais de texto, o valor de permissões `84992` cobre Ver canal, Enviar mensagens, Ler histórico e Inserir links. Se for usar threads, conceda também *Send Messages in Threads*.
6. Copie a URL gerada, abra no navegador e convide o bot para o seu servidor.

> Atalho: `https://discord.com/api/oauth2/authorize?client_id=SEU_CLIENT_ID&permissions=84992&scope=bot%20applications.commands`

### 3. Baixe/abra o projeto
Coloque a pasta do projeto em qualquer diretório (ex.: `D:\Projetos\MVB-Bot`). Todos os comandos abaixo são executados nela.

### 4. Configure o `.env`
Você pode simplesmente executar `start.bat`: se o `.env` não existir, ele copia `.env.example` para `.env` e abre o Bloco de Notas. Ou faça manualmente:

```bat
copy .env.example .env
notepad .env
```

Preencha no mínimo:

```env
DISCORD_TOKEN=seu_token_aqui
DISCORD_CLIENT_ID=seu_application_id
DISCORD_GUILD_ID=id_do_seu_servidor
PANEL_CHANNEL_ID=id_do_canal_do_painel
```

> Para copiar IDs no Discord: **Configurações do Usuário → Avançado → Modo Desenvolvedor** ativado; clique com o botão direito no canal/servidor/cargo → **Copiar ID**.

### 5. Inicie o bot
Dê **duplo clique em `start.bat`** (ou execute no terminal):

```bat
start.bat
```

O `start.bat`:
1. verifica se o Node.js está instalado;
2. instala as dependências (`npm install`) na primeira execução;
3. cria/abre o `.env` caso esteja faltando;
4. executa `node src\index.js` e pausa em caso de erro.

Ao conectar, o bot registra automaticamente os comandos de barra (veja `AUTO_DEPLOY_COMMANDS`) e publica o painel no canal `PANEL_CHANNEL_ID` se configurado.

### 6. Publique o painel (se não usou `PANEL_CHANNEL_ID`)
No Discord, use:

```
/painel publicar canal:#painel
```

Pronto! O painel aparece no canal e passa a ser atualizado automaticamente.

---

## ⚙️ Configuração (`.env`)

| Variável | Obrigatória | Descrição |
|---|---|---|
| `DISCORD_TOKEN` | ✅ | Token do bot. |
| `DISCORD_CLIENT_ID` | ✅ | Application ID do bot. |
| `DISCORD_GUILD_ID` | recomendado | Registra os comandos instantaneamente neste servidor. Vazio = comandos globais (até 1h para propagar). |
| `PANEL_CHANNEL_ID` | não | Canal onde o painel é publicado automaticamente no boot. |
| `NOTIFY_CHANNEL_ID` | não | Canal dos avisos separados (usado só com `NOTIFY_MESSAGES_ENABLED=true`). Vazio = mesmo canal do painel. |
| `NOTIFY_MESSAGES_ENABLED` | não | `false` (padrão): não envia avisos separados; só edita o painel nas transições de estado. `true`: volta a enviar avisos de nova solicitação, online, offline e encerramento no canal. |
| `ADMIN_ROLE_ID` | não | Cargo que pode confirmar/cancelar início (e é mencionado nos avisos quando `NOTIFY_MESSAGES_ENABLED=true`). |
| `OWNER_IDS` | não | IDs de usuários com permissão total, separados por vírgula. |
| `SERVER_NAME` | não | Nome exibido (padrão: `Minecraft Vida Boa`). |
| `MC_HOST` | ✅ | Endereço do servidor (padrão: `minecraft-vida-boa.aternos.me`). |
| `MC_PORT` | ✅ | Porta (padrão: `41547`). |
| `MC_TIMEOUT_MS` | não | Timeout de cada tentativa de consulta (padrão `7000`). |
| `MC_QUERY_RETRIES` | não | Total de tentativas **apenas** para falhas indeterminadas (padrão `1`; máximo `6`). Offline comprovado não repete. |
| `ATERNOS_PANEL_URL` | não | Link público exibido no botão “Abrir Aternos” (padrão `https://aternos.org/server/`). |
| `ATERNOS_AUTO_START` | não | `true` (padrão) ativa o início automático **se** usuário e senha estiverem preenchidos; `false` usa somente o fluxo manual. |
| `ATERNOS_USERNAME` | não | Usuário da conta Aternos para o início automático. Vazio = fluxo manual. |
| `ATERNOS_PASSWORD` | não | Senha da conta Aternos. Fica somente no `.env`; usada para fazer login no navegador e salvar a sessão em `data/aternos-session.json`. |
| `ATERNOS_SERVER_ID` | não | ID do servidor na URL (`https://aternos.org/servers/<ID>/`). Vazio = detecta no login (primeiro servidor). |
| `ATERNOS_WINDOW_MODE` | não | `visible` (padrão): janela real na tela — único modo testado em que o anúncio recompensado concluiu e liberou o início. `offscreen`: janela fora da tela (não aparece), mas o anúncio **não** foi liberado nos testes. `headless`: sem janela; o anúncio também **não** é liberado. |
| `ATERNOS_MUTE_AUDIO` | não | `false` (padrão). `true` silencia o áudio do anúncio; o vídeo continua sendo assistido. |
| `ATERNOS_BROWSER_PATH` | não | Caminho do `chrome.exe`/`msedge.exe`. Vazio = detecta automaticamente (Chromium do Playwright, Chrome ou Edge). |
| `ATERNOS_START_TIMEOUT_MS` | não | Tempo máximo aguardando o anúncio e o aceite do início (padrão `240000` = 4 min). |
| `POLL_INTERVAL_MS` | não | Intervalo normal de verificação (padrão `60000`). |
| `FAST_POLL_INTERVAL_MS` | não | Intervalo durante inicialização (padrão `15000`). |
| `CACHE_TTL_MS` | não | Cache de consulta para cliques repetidos (padrão `8000`). |
| `PANEL_REFRESH_MS` | não | Edição periódica de segurança do painel (padrão `300000`). |
| `START_CONFIRM_TTL_MS` | não | Prazo para um admin confirmar o início (padrão `900000` = 15 min). |
| `START_AVAILABILITY_TTL_MS` | não | Prazo de espera pelo servidor ficar disponível após confirmar (padrão `1200000` = 20 min). |
| `PANEL_THUMBNAIL_URL` | não | URL https de uma imagem para o thumbnail do painel. Vazio = avatar do bot. |
| `LOG_LEVEL` | não | `error`, `warn`, `info` (padrão) ou `debug`. |
| `DATA_DIR` | não | Pasta de dados persistidos (padrão `./data`). |
| `AUTO_DEPLOY_COMMANDS` | não | Registra os comandos ao conectar (padrão `true`). |

---

## 🧭 Comandos

| Comando | Quem pode usar | O que faz |
|---|---|---|
| `/painel publicar [canal] [substituir]` | Administradores | Publica o painel no canal. Se já existir painel no mesmo canal, **edita** a mensagem existente (não duplica). `substituir: true` apaga a antiga e envia outra. |
| `/painel atualizar` | Administradores | Consulta o servidor agora, atualiza o painel e mostra o resultado. |
| `/painel remover` | Administradores | Apaga a mensagem do painel e limpa o registro salvo. |
| `/painel info` | Administradores | Mostra canal/mensagem persistidos, monitoramento, solicitação ativa e estatísticas. |
| `/status` | Todos | Consulta real ao servidor neste instante (resposta efêmera). |
| `/iniciar` | Todos | Mesmo fluxo do botão 🟢 Iniciar servidor. |
| `/confirmar` | Administradores | Confirma que o servidor foi ligado no painel da Aternos. |
| `/cancelar` | Administradores (ou autor da solicitação pelo botão) | Cancela a solicitação em andamento. |

**Administrador** = possui a permissão **Gerenciar Servidor**, ou tem o cargo `ADMIN_ROLE_ID`, ou está em `OWNER_IDS`.

Os comandos administrativos também usam `setDefaultMemberPermissions(ManageGuild)` e `setDMPermission(false)`; a checagem é refeita em tempo de execução (inclusive pelos botões).

---

## 🎮 O painel

Estrutura real gerada (tudo dentro de **um único** `ContainerBuilder`):

```
┌─ Container (cor de destaque conforme o estado) ───────────────────┐
│  Section:  ## 🌆 MINECRAFT VIDA BOA + Thumbnail (avatar/logo)     │
│            *Central de gerenciamento do servidor Minecraft.*      │
│  Separator                                                        │
│  TextDisplay: ### 🟢/🔴/🟡/⚠️ STATUS DO SERVIDOR                  │
│     Servidor • Status • Jogadores (com barra) • Endereço • Porta  │
│     Versão/Ping/MOTD (quando online) • Última atualização (<t:R>) │
│  Separator                                                        │
│  TextDisplay: ### 🎮 CENTRAL DE CONTROLE                          │
│  ActionRow: [🟢 Iniciar servidor] [🔄 Atualizar] [📋 Copiar IP]   │
│  ── apenas com solicitação ativa ──                               │
│  Separator                                                        │
│  TextDisplay: ⏳ detalhes da solicitação (autor, prazo, situação) │
│  ActionRow: [✅ Confirmar início*] [✖️ Cancelar] [🔗 Abrir Aternos] │
│            * só aparece no modo manual (sem início automático)     │
│  Separator                                                        │
│  TextDisplay: **MVB — Minecraft Vida Boa** / *Divirta-se...*     │
└───────────────────────────────────────────────────────────────────┘
```

- Flags: `MessageFlags.IsComponentsV2` (32768). Respostas efêmeras usam `IsComponentsV2 | Ephemeral`.
- “Última atualização” usa timestamp relativo nativo do Discord (`<t:…:R>`), que continua contando sozinho no cliente.
- Nenhum botão fica fora de `ActionRow`; nenhum `ActionRow` fica fora do `Container`; nenhum embed ou `content` é misturado.

---

## 🔄 Como funciona o fluxo de inicialização (Aternos)

1. **Clique em 🟢 Iniciar servidor** (ou `/iniciar`).
2. O bot faz uma **consulta real** ao protocolo do Minecraft (ignorando cache).
   - **Online** → responde efemeramente: `🟢 O servidor já está ligado! Entre e aproveite.`
   - **Falha de conexão / sem resposta** → avisa que não foi possível confirmar; **não** cria solicitação.
   - **Offline comprovado e já existe solicitação ativa** → `⏳ O servidor já está sendo iniciado. Aguarde!`
3. **Offline comprovado e sem solicitação** → cria uma solicitação **pendente** e edita o painel para 🟡 Iniciando (nenhuma mensagem nova é enviada por padrão).

### 🤖 Modo automático (quando `ATERNOS_USERNAME` e `ATERNOS_PASSWORD` estão preenchidos)

4. O bot abre o **Chromium com janela real na tela** (Playwright), faz login na Aternos se a sessão salva tiver expirado e abre a página do servidor.
5. Clica em **Iniciar**, aguarda o diálogo de **Publicidade** e clica para o anúncio começar — o anúncio é assistido de verdade, sem bloqueio, corte ou adulteração. Em seguida aguarda a Aternos aceitar o pedido real de início (`/ajax/server/start` com `success: true`).
6. Aceito o pedido, a solicitação vira **confirmada** automaticamente (`confirmedBy: "auto"`), o polling fica rápido e o painel é editado. O bot **fecha o navegador** e salva a sessão para a próxima vez.
7. **Somente quando o protocolo do Minecraft responde** o bot considera o servidor online, edita o painel para 🟢 e conclui a solicitação (com `NOTIFY_MESSAGES_ENABLED=true`, também envia o aviso no canal).
8. Se o navegador falhar (login recusado, anúncio não liberado, tempo esgotado, pedido recusado), a solicitação é encerrada como `failed`, o painel volta ao status real — **nunca** é exibido como online. Nesse caso, ligue manualmente pelo painel e use **Atualizar**, ou tente novamente.
9. Se o bot reiniciar no meio de um início automático pendente, ele **retoma** a automação ao conectar. Cancelar (botão **Cancelar** ou `/cancelar`) fecha o navegador e interrompe a automação.

> O anúncio costuma levar de 60 a 120 segundos (às vezes são 2 anúncios) e a Aternos pode mudar o layout sem aviso. A janela precisa ficar real e na tela até o anúncio terminar: com a janela fora da tela (`ATERNOS_WINDOW_MODE=offscreen`) ou sem janela (`headless`) o anúncio recompensado não foi liberado nos testes. Não feche o navegador enquanto o anúncio estiver passando. Contas com verificação em duas etapas (2FA) não são suportadas no login automático.

### ✋ Modo manual (sem credenciais ou com `ATERNOS_AUTO_START=false`)

4. Um administrador **abre o painel da Aternos pelo link**, liga o servidor manualmente e clica em **✅ Confirmar início** (ou usa `/confirmar`). O bot **não faz login e não guarda senha** nesse modo.
5. Após a confirmação, o bot acelera as verificações (`FAST_POLL_INTERVAL_MS`). **Somente quando o protocolo do Minecraft responde** o bot considera o servidor online, edita o painel para 🟢 e conclui a solicitação.
6. Se o prazo de confirmação ou de disponibilidade expirar, ou alguém cancelar, o painel volta ao status real (🔴 Offline). O bot **nunca** afirma que o servidor foi iniciado sem essa confirmação.

---

## ⚠️ Início automático e Termos da Aternos

- O modo automático dirige a **interface web** da Aternos com um navegador real (janela na tela). Ele **não** usa endpoints privados além das mesmas requisições que a própria página faz, **não** bloqueia nem adultera anúncios, **não** forja tokens de recompensa e **não** tenta burlar o anti-bot.
- Ainda assim, os **Termos de Serviço da Aternos** (seção 5.2) proíbem automação do site e bots de início/reinício. **Usar o modo automático pode resultar em suspensão ou exclusão da conta e dos servidores** (os dados podem ser apagados). Você assume esse risco ao preencher as credenciais.
- O modo automático é **opt-in na prática**: sem `ATERNOS_USERNAME` e `ATERNOS_PASSWORD`, o bot usa o fluxo manual.
- Alternativas sem risco de banimento: **API oficial do exaroton** (servidores sob demanda pagos), um **VPS/PC próprio** com o servidor, ou aceitar o fluxo manual da Aternos.
- A senha fica **somente no `.env`** (ignorado pelo Git). A sessão do navegador é salva em `data/aternos-session.json` (também ignorado). Se a senha foi compartilhada em outro lugar, **troque-a** e não use a mesma senha em outros serviços.

### Estados exibidos

| Estado | Emoji | Cor | Quando |
|---|---|---|---|
| `online` | 🟢 | verde | Consulta ao protocolo respondeu com versão/jogadores. |
| `offline` | 🔴 | vermelho | Falha **comprovada** de serviço (`ECONNREFUSED`, `ENOTFOUND`, `ECONNRESET`…). |
| `starting` | 🟡 | amarelo | Existe solicitação ativa (pendente ou confirmada) dentro do prazo. |
| `unknown` | ⚠️ | cinza | Timeout, erro temporário de rede, DNS instável ou resposta inválida: **não comprova offline**. |

---

## 🗂️ Estrutura do projeto

```
.
├── package.json
├── .env.example
├── start.bat
├── README.md
├── scripts/
│   ├── deploy-commands.js     # registra comandos manualmente (npm run deploy)
│   └── check.js               # autoteste sem token (npm run check)
└── src/
    ├── index.js               # bootstrap, eventos e integração dos serviços
    ├── config.js              # leitura/validação do .env
    ├── constants.js           # estados, cores, emojis, custom_ids
    ├── logger.js              # logs com nível e escopo
    ├── store.js               # persistência JSON atômica (data/state.json)
    ├── permissions.js         # regra de administrador
    ├── commands/              # /painel /status /iniciar /confirmar /cancelar
    ├── interactions/          # roteador de interações + botões
    ├── services/
    │   ├── minecraft.js       # consulta real + classificação de erros
    │   ├── statusService.js   # cache, single-flight e loop de polling
    │   ├── panelService.js    # publicar/editar/remover sem duplicar
    │   ├── startFlow.js       # máquina de estados (manual + início automático)
    │   ├── aternos.js         # navegador visível: login, anúncio e pedido de início
    │   └── announcer.js       # avisos V2 no canal (desligados por padrão)
    ├── ui/
    │   ├── panel.js           # Container do painel (Components V2)
    │   ├── notices.js         # containers de aviso efêmeros
    │   ├── messages.js        # payloads V2 / respostas efêmeras
    │   ├── outcomes.js        # textos padronizados de retorno
    │   └── guards.js          # verificação admin + erro inesperado
    └── utils/
        ├── lock.js            # Mutex, KeyedMutex, Cooldown
        ├── time.js            # datas/durações em pt-BR
        └── errors.js          # UserError e helpers
```

### Persistência (`data/state.json`)

```json
{
  "version": 1,
  "panel": { "guildId": "…", "channelId": "…", "messageId": "…", "publishedAt": 0, "updatedAt": 0, "publishedBy": "…" },
  "startRequest": null,
  "lastStart": null,
  "status": { "state": "online", "players": 1, "maxPlayers": 61, "checkedAt": 0 },
  "stats": { "panelsPublished": 1, "startsRequested": 0, "startsCompleted": 0 }
}
```

- O `messageId` salvo é reutilizado em todas as edições: **não há mensagens duplicadas**.
- Se a mensagem for apagada manualmente, o bot recria o painel no mesmo canal e atualiza o registro.
- Se uma solicitação confirmada estava em andamento quando o bot reiniciou, o polling acelerado é retomado; solicitações vencidas são encerradas. Uma solicitação **automática ainda pendente** é retomada (o navegador é aberto de novo).
- `data/aternos-session.json` guarda apenas os cookies da sessão do navegador Aternos (criado no primeiro login automático). Apague-o para forçar um novo login.

---

## 🛠️ Scripts npm e verificação

```bat
npm install        :: instala dependências
npm start          :: inicia o bot
npm run dev        :: inicia com --watch (reinicia ao salvar)
npm run deploy     :: registra os comandos de barra manualmente
npm run check      :: autoteste completo SEM token (estrutura V2, fluxo, locks, store)
```

O `npm run check` valida a árvore de componentes V2 gerada (tipos 17/9/10/11/14/1/2, limite de 40 componentes, botões somente em ActionRows dentro do Container, ausência de embeds/content), a classificação de erros de consulta, a serialização de cliques simultâneos, o `PanelService` com Discord simulado (publicar, editar sem duplicar, recriar se apagado, remover), os avisos do `Announcer`, todo o fluxo manual de inicialização (online, falha de conexão, duplicidade, confirmação, cancelamento, expiração e conclusão somente com online comprovado), os helpers da Aternos (classificação do painel, parser do aceite, detecção de login) e o fluxo automático simulado (aceite → confirmado sozinho → online só pelo protocolo; falha → `failed` sem anunciar online; cancelar → interrompe o navegador). Ele **não** faz login real na Aternos nem acessa o Discord.

---

## 🩺 Solução de problemas

| Sintoma | Causa provável / solução |
|---|---|
| `DISCORD_TOKEN ausente` | Preencha o `.env` (o `start.bat` abre o arquivo para você). |
| `Falha ao conectar no Discord: An invalid token was provided` | Token incorreto/expirado. Gere outro em **Bot → Reset Token**. |
| Comandos não aparecem | Defina `DISCORD_GUILD_ID` para registro instantâneo ou aguarde a propagação global (até 1h). Rode `npm run deploy`. |
| `Missing Access` / `Missing Permissions` | O bot precisa de **Ver canal**, **Enviar mensagens** e **Ler histórico** no canal do painel; e o cargo do bot deve ficar acima dos cargos mencionados. |
| Painel não é editado e é recriado | A mensagem foi apagada ou o bot foi expulso/readicionado. Use `/painel publicar` para reavaliar. |
| Status sempre ⚠️ Sem resposta | Rede/DNS do host bloqueando a porta, ou timeout baixo. Aumente `MC_TIMEOUT_MS` e `MC_QUERY_RETRIES`. Isso é diferente de 🔴 Offline. |
| Servidor demora a aparecer como 🟢 | O servidor Aternos realmente leva tempo para iniciar. O bot verifica a cada `FAST_POLL_INTERVAL_MS` e só anuncia quando o protocolo responde. |
| Botão “Confirmar início” nega acesso | Você precisa de **Gerenciar Servidor**, do cargo `ADMIN_ROLE_ID` ou estar em `OWNER_IDS`. |
| Início automático não acontece / usa fluxo manual | Verifique no log se aparece `Início automático da Aternos ATIVO`. Sem `ATERNOS_USERNAME`/`ATERNOS_PASSWORD` (ou com `ATERNOS_AUTO_START=false`), ele fica desligado de propósito. |
| `Nenhum navegador Chromium/Chrome/Edge encontrado` | Instale o Chrome ou o Edge, ou rode `npx playwright-core install chromium`, ou defina `ATERNOS_BROWSER_PATH`. |
| `Login na Aternos não foi aceito` | Usuário/senha incorretos ou conta com **2FA** (não suportado). Corrija o `.env`, apague `data/aternos-session.json` e tente de novo. |
| `Tempo esgotado ... aguardando a Aternos aceitar o início` | O anúncio não terminou, a janela foi fechada/ficou fora da tela ou atrás de outra, ou a Aternos mudou o fluxo. Use `ATERNOS_WINDOW_MODE=visible` (padrão) e mantenha a janela aberta; aumente `ATERNOS_START_TIMEOUT_MS` se a rede for lenta. Os modos `offscreen` e `headless` **não** liberam o anúncio nos testes. |
| `Não entendi o estado do painel da Aternos` | O layout pode ter mudado ou a página não carregou. Use `LOG_LEVEL=debug`, verifique o painel manualmente e use o fluxo manual enquanto isso. |

Para depuração detalhada, use `LOG_LEVEL=debug` no `.env`.

---

## 🔒 Segurança e conformidade

- **Aternos (modo manual)**: o bot **não** faz login, **não** armazena senha e **não** automatiza nada; apenas exibe o link público do painel e exige confirmação manual do administrador.
- **Aternos (modo automático, opcional)**: com `ATERNOS_USERNAME`/`ATERNOS_PASSWORD` no `.env`, o bot abre o Chromium com janela real na tela e conduz a interface como um usuário (login, anúncio real e clique em Iniciar). Não há bloqueio/adulteração de anúncio, forja de recompensa nem burla de anti-bot. **Contudo, os Termos de Serviço da Aternos proíbem automação do site** — use somente se aceitar o risco de suspensão/exclusão da conta e dos servidores. Em ambos os modos, o estado “online” só é exibido no painel após resposta real do protocolo do Minecraft.
- **Sessão da Aternos**: `data/aternos-session.json` contém cookies de login e é ignorado pelo Git; proteja o acesso à pasta do projeto. Apague o arquivo para revogar a sessão local.
- **Token**: fica somente no `.env` (ignorado pelo `.gitignore`). Nunca commite o `.env`. Se um token ou senha foi exposto em conversa/canal, **troque** (Discord: *Bot → Reset Token*; Aternos: altere a senha).
- **Menções**: o painel é editado com `allowedMentions: { parse: [] }`. Com `NOTIFY_MESSAGES_ENABLED=true`, apenas o aviso de nova solicitação menciona cargo/owners configurados; no padrão (`false`) nenhuma mensagem nova é enviada.
- **Robustez**: erros de consulta, de edição, de permissão e de interação são capturados e registrados sem derrubar o bot; o cache e o `Mutex` evitam sobrecarga e condições de corrida.
