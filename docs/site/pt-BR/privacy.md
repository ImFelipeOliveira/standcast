# Privacidade

O que o Standcast lê, o que guarda, o que nunca faz e quem vê o quê. Esta página descreve o serviço como ele funciona hoje.

## Sem IA do nosso lado

Nenhum LLM processa os seus dados nos servidores do Standcast. O rascunho é montado com buscas simples no GitHub, e o consolidado é montado com o que as pessoas confirmaram. Quando você escreve a daily com um agente de IA, esse agente roda na sua máquina, com a sua conta no provedor dele. O Standcast não vê essa conversa.

## O que o Standcast lê

### GitHub

O Standcast usa as permissões do GitHub App dele: Metadata (read), Contents (read), Pull requests (read), Checks (write), Commit statuses (read), Members (read) e a permissão de conta Email addresses (read). Com elas, ele lê:

- o `standcast.yml` do repositório `.github-private` do dono da instalação ou, quando ele não tem o arquivo, do repositório `.github`, e se esse repositório é privado;
- os membros dos times do GitHub citados no `standcast.yml` (`@org/time`), e o nome de perfil do GitHub desses membros e dos gestores, para oferecê-los na lista de pessoas que uma daily pode mencionar;
- a participação e o papel na organização, para saber quem é membro e quem é admin;
- para a pessoa que pede o rascunho, para comparar o planejado com o feito e listar o que está pendente: os pull requests que ela abriu e aqueles em que o review dela foi pedido diretamente, com título, link, repositório, estado de rascunho, decisão de review e o estado dos checks no commit head; e, para os pull requests dos itens de "hoje" da daily anterior dela, as datas dos commits de autoria dela, os reviews dela e se foi mergeado ou fechado;
- para os impedimentos sugeridos e o encaminhamento de impedimentos, em pull requests da organização: título, url, estado de rascunho, o momento em que ficou pronto para revisão, o estado das revisões (só contadas), as conclusões dos check runs no commit head, os caminhos dos arquivos alterados (só para achar os donos do código) e o arquivo `CODEOWNERS`;
- para a pessoa que pede o rascunho: títulos, links, repositórios e datas dos pull requests que ela abriu, mergeou e revisou, e dos commits de autoria dela, na organização;
- quando você entra: o seu id de usuário no GitHub, o seu login, o seu e-mail principal verificado, os seus outros e-mails verificados (só para vincular você no Google Chat) e as instalações que você acessa.

Ele não lê o conteúdo do seu código nem outros arquivos além do `standcast.yml` e do `CODEOWNERS`. A permissão Checks (write) é usada só para criar o check run `Standcast config` no `standcast.yml`. O Standcast não escreve nos seus repositórios.

### Slack

O token do bot do app do Slack permite que o Standcast:

- busque um usuário do Slack pelo e-mail, para mencionar as pessoas no consolidado;
- liste canais, para transformar `#canal` no id do canal;
- publique cada daily, o consolidado e as respostas na thread dele;
- envie mensagens diretas: lembretes, impedimentos encaminhados e, se o time ativar `signals.direct_message`, impedimentos sugeridos.

Ele não lê mensagens de nenhum canal ou conversa.

### Google Chat

O app do Standcast para o Google Chat chama a API do Google Chat como ele mesmo, com o escopo `chat.bot`. Ele permite que o Standcast:

- publique cada daily, o consolidado e as respostas na thread dele, nos espaços que têm o app e estão vinculados à sua organização;
- confira se o espaço de um time existe e tem o app;
- confira se um usuário definido em `members.<login>.google_chat` participa de um dos seus espaços vinculados, antes de mandar uma mensagem direta para ele;
- encontre o espaço de mensagem direta com uma pessoa e envie mensagens diretas: lembretes, impedimentos encaminhados e, se o time ativar `signals.direct_message`, impedimentos sugeridos.

O Google só manda um evento para o Standcast quando o app é adicionado a um espaço, removido de um espaço, recebe uma mensagem direta, é mencionado num espaço, ou quando alguém clica em **Vincular minha conta** embaixo de um consolidado. Desses eventos, o Standcast usa:

- o nome do espaço (`spaces/...`) e o nome de exibição dele, para vincular o espaço à sua organização;
- de uma menção ou de um clique, o id de usuário no Google Chat e o e-mail dessa pessoa, só para vincular a pessoa à conta dela no Standcast, na organização desse espaço. Uma mensagem direta só recebe resposta, sem vínculo. A resposta a uma menção ou a um clique só aparece para essa pessoa.

O Standcast não guarda nada do texto das mensagens que as pessoas mandam para o app. Ele não lê mensagens nos espaços e não busca pessoas pelo e-mail no Google Chat. Um clique vincula só a pessoa que clicou; ninguém fica sabendo nada de outra pessoa por ele.

### Linear

Se um admin conectar o Linear, o Standcast usa um app OAuth que age como ele mesmo (`actor=app`), com o escopo só de leitura `read`, para um workspace do Linear por instalação. Ele lê:

- para quem pede o rascunho e para os sinais de cards: o identificador da issue, o título, a url, o tipo do estado, as datas de início e de conclusão, o responsável, quem criou, as relações "bloqueia" e a chave do time;
- para encaminhar um impedimento de card: o responsável e quem criou o card citado, e os responsáveis pelos cards que o bloqueiam, só para saber quem avisar;
- para a pessoa que pede o rascunho, os cards atribuídos a ela que estão em andamento, ou não iniciados com prioridade urgente ou alta, com o nome do estado e a prioridade; e, para os cards dos itens de "hoje" da daily anterior dela, as datas das mudanças de estado do card e dos comentários da própria pessoa nele, nunca o texto dos comentários;
- o e-mail dos usuários do Linear, só para ligar as pessoas ao usuário delas no Linear.

Ele lê o título e a descrição de um card ligado só para escrever o [relatório de produção](/pt-BR/admin/production-report), e nunca o texto de comentários. Nunca escreve no Linear. Cards de outro workspace nunca são lidos. Os cards de uma pessoa aparecem só no rascunho dela e nunca são usados para medir pessoas.

### Jira

Se um admin conectar o Jira, o Standcast usa um app OAuth da Atlassian (3LO) com os escopos só de leitura `read:jira-work` e `read:jira-user`, para um site do Jira Cloud por instalação. Ele pede também `read:me` e `offline_access`, para ler o id da conta de quem entra e manter a conexão funcionando. Ele lê:

- para quem pede o rascunho e para os sinais de issues: a chave da issue, o resumo, o nome e a categoria do status, o horário em que a categoria do status mudou e a prioridade;
- os ids de conta do responsável e de quem reportou, só para saber de quem é a issue e quem avisar;
- os links de bloqueio de uma issue, para encaminhar um impedimento;
- o autor e a data dos comentários da própria pessoa nas issues dos itens de "hoje" da daily anterior dela, nunca o texto;
- a descrição e as labels de uma issue, só para escrever o [relatório de produção](/pt-BR/admin/production-report).

A Atlassian costuma esconder e-mails, e por isso algumas pessoas vinculam a própria conta (`standcast link jira` ou **Vincular minha conta do Jira**). A tela de consentimento da Atlassian para esse vínculo lista as mesmas permissões do Jira da conexão do admin, porque a Atlassian guarda uma autorização por app por conta. O Standcast lê só o id da conta e descarta os tokens na hora.

- A conta que conecta o Jira precisa da permissão **Browse users and groups** (ver usuários e grupos), para o Standcast ligar as pessoas à conta da Atlassian pelo e-mail.
- Use uma conta da Atlassian diferente para cada organização do Standcast. Conectar uma conta a duas organizações pode fazer cada uma desconectar a outra.
- O Standcast informa à Atlassian os ids de conta que guarda a cada ciclo (7 dias por padrão), como a Atlassian exige.
- Quando uma conexão quebra e não é refeita, o Standcast apaga os vínculos do Jira da instalação 14 dias depois.
- Ele nunca escreve no Jira. As issues de uma pessoa aparecem só no rascunho dela e nunca são usadas para medir pessoas.

### Suas sessões de IA, na sua máquina

Quando você escreve a daily com a skill do Claude Code, o servidor MCP ou o `standcast draft --sessions`, a CLI `standcast` na sua máquina lê os arquivos das suas sessões do Claude Code (`~/.claude/projects`, ou `STANDCAST_CLAUDE_DIR`) na janela do rascunho. Ela lê:

- o título da sessão, a pasta de trabalho, a branch e os horários de início e fim;
- os seus 5 primeiros e 7 últimos prompts por sessão, cortados em 300 caracteres, sem saída de ferramentas nem texto do sistema;
- os comandos e ferramentas que mudaram algo fora da sessão (`git push` e `git merge`, comandos `gh pr`, chamadas de escrita com `gh api` ou `curl`, skills e ferramentas de escrita de outros servidores MCP), cortados em 120 caracteres, com o resultado de cada um;
- a última resposta do assistente na janela, cortada em 500 caracteres;
- os caminhos dos arquivos editados na sessão, nunca o conteúdo deles;
- o remote `origin` da pasta de trabalho, para ligar a sessão a um repositório.

Ela também lê os seus commits na janela, nos repositórios dessas sessões e da pasta em que o agente roda: a branch, o assunto, o horário e se o commit foi enviado, quando o git consegue saber. Ela reconhece os seus commits pelo `user.email` de cada repositório e nunca lê o diff deles.

Trechos que parecem segredos (API keys, tokens do GitHub, do Slack, do Standcast e da AWS, sequências aleatórias longas) viram `[redacted]` nos títulos, nos prompts, nos comandos, nas respostas, nos assuntos dos commits, na pasta de trabalho, na branch e nos caminhos dos arquivos. O Standcast lê esses dados na sua máquina: não os envia para a API do Standcast, para logs nem para webhooks, e não guarda nada deles. O cliente de IA com que você escreve a daily (o Claude Code ou outro cliente MCP) recebe esses dados e pode enviá-los ao provedor do modelo dele, com a sua conta e nos termos desse provedor. Só o texto da daily que você confirma é enviado ao Standcast.

Para desligar, tanto as sessões quanto os commits, defina `STANDCAST_SESSIONS=off` no seu ambiente, ou peça ao agente para não usar as suas sessões.

Antes de enviar uma daily, a CLI e o servidor MCP recusam a que tem, no texto ou no título de um link, algo que parece token ou senha, e-mail, telefone do Brasil, CPF ou CNPJ, e apontam o item, para que ele seja reescrito sem esse dado. Nada é enviado antes disso. A checagem conhece só os formatos comuns: telefones de outros países e formatos incomuns podem passar, então revise a daily antes de confirmar.

### Ainda não conectados <Badge type="info" text="em breve" />

O Standcast ainda não se conecta ao ClickUp, ao Asana, ao GitHub Projects, ao Microsoft Teams nem ao Discord, então não lê nada deles. Veja [Integrações](/pt-BR/integrations).

## O que o Standcast guarda

| Dado | O que fica guardado | Proteção |
| --- | --- | --- |
| Instalação | Id da instalação no GitHub, login, tipo e id da conta, estado da configuração, o `standcast.yml` interpretado e os erros de validação | |
| Pessoa | Id de usuário no GitHub, login e e-mails verificados, com o principal marcado | |
| Participação em organizações | A quais instalações cada pessoa pertence | |
| Identidade no Slack | O id de usuário do Slack de cada pessoa, por instalação | |
| Conexão com o Slack | Id e nome do workspace e o token do bot | Token do bot criptografado com AES-256-GCM |
| Espaços do Google Chat | Para cada espaço que tem o app: o nome e o nome de exibição, quando o app foi adicionado e, depois do vínculo, a organização e quando foi vinculado. Enquanto há um código de vínculo pendente, um hash SHA-256 do código e quando ele expira. Um código expirado é apagado, e um espaço que nunca foi vinculado também, por uma limpeza que roda uma vez por dia, no máximo no dia seguinte ao vencimento do código | Só o hash do código de vínculo |
| Identidade no Google Chat | O id de usuário do Google Chat de cada pessoa, por instalação. O e-mail nunca é guardado | |
| Token de login do Google Chat | Criado quando alguém clica em **Vincular minha conta** ou menciona o app e nenhum membro da organização do espaço tem o e-mail dela: um hash SHA-256 do token, o id de usuário no Google Chat, o e-mail do Google, a organização, o nome do espaço e quando foi criado, vence e foi usado. O token vence em 15 minutos e só funciona uma vez. Uma limpeza que roda uma vez por dia o apaga na primeira execução pelo menos 1 dia depois que ele vence, então ele pode ficar guardado por até uns 2 dias depois de vencer | Só o hash do token |
| Conexão com o Google Chat | Marca o Google Chat como conectado na instalação, com o nome do primeiro espaço vinculado | |
| Conexão com o Linear | Id, nome e chave da URL do workspace e os tokens de acesso e de renovação | Tokens criptografados com AES-256-GCM |
| Identidade no Linear | O id de usuário do Linear de cada pessoa, por instalação. O e-mail nunca é guardado | |
| Conexão com o Jira | Id, nome e host do site e os tokens de acesso e de renovação | Tokens criptografados com AES-256-GCM |
| Escolha do site do Jira | Guardada enquanto um admin escolhe o site depois de um consentimento que cobre vários sites: os tokens de acesso e de renovação e o id, o nome e o host de cada site. Ela vence em 10 minutos e é apagada quando um site é escolhido ou o Jira é desconectado, ou pela limpeza que roda uma vez por dia depois que ela vence | Tokens criptografados com AES-256-GCM |
| Identidade no Jira | O id de conta da Atlassian de cada pessoa, por instalação, e se veio do e-mail ou da própria pessoa vinculando a conta. O e-mail nunca é guardado | |
| Sessões | Um hash SHA-256 de cada token de sessão da CLI e da web, o tipo e quando foi criada e usada pela última vez | Só o hash; o token em si nunca é guardado |
| Dailies | Data, horário do primeiro e do último envio, os itens de ontem, hoje, impedimentos e pedidos de apoio com os links, e os logins do GitHub escolhidos para resolver cada impedimento ou pedido de apoio (menções), e se quem confirmou foi a pessoa (`human`) ou o agente (`agent`) | |
| Estados de impedimentos | Para cada impedimento que alguém listou: o texto e o link, o primeiro e o último dia em que apareceu, e quando foi resolvido e quem resolveu. Ficam guardados até o app ser desinstalado | |
| Períodos de férias | Para cada período: a organização, o login do GitHub da pessoa, o primeiro e o último dia, quem marcou e quando, e quem cancelou e quando | Visíveis à pessoa, aos gestores dos times dela e aos admins da organização. Os colegas de time veem só que a pessoa está de férias hoje, em Hoje no app web |
| Lista de quem faltou no consolidado | Para cada consolidado, as pessoas que não tinham enviado a daily quando ele foi publicado, sem quem estava de férias | |
| Sugestões | Para cada impedimento sugerido: o link e o título do pull request (ou do card), o tipo, quando foi percebido e a sua decisão | Visível só para você |
| Entregas | Para cada consolidado, daily, daily atrasada, lembrete e impedimento encaminhado: time, data, estado, tentativas, o canal e o id da mensagem no Slack ou o espaço e a thread no Google Chat, e o erro, se falhou | |
| API keys | Nome, os 8 primeiros caracteres depois de `sck_`, escopos, quem criou, datas de criação, último uso e revogação | Só um hash SHA-256 do segredo |
| Endpoints de webhook | URL, eventos, estado e número de falhas | Segredo de assinatura criptografado com AES-256-GCM |
| Entregas de webhook | O payload do evento enviado (que pode conter o texto da daily), estado, tentativas, último código de resposta ou erro | |
| Limites de taxa | Um contador por credencial ou endereço IP por minuto | Linhas apagadas depois de uns 10 minutos |

O token do GitHub do seu login é usado uma vez para identificar você e não é guardado. As chaves de criptografia ficam no ambiente do servidor, não no banco.

## Pedidos de beta

Quando alguém pede acesso ao beta na página do Standcast, o formulário coleta nome, e-mail de trabalho, tamanho do time, o chat e o tracker que o time usa e o idioma da página. Isso é separado da instalação do app e dos dados acima.

- **Para quê:** para entrar em contato com o time depois que instalar e verificar se está tudo indo bem.
- **Para onde vai:** fica guardado no Standcast e é enviado por e-mail para a caixa de suporte do Standcast através do Resend, um provedor de e-mail. Nunca é compartilhado de outra forma.
- **Por quanto tempo:** é apagado 12 meses depois do pedido.
- **Remoção antecipada:** mande um e-mail para <SupportEmail /> e o pedido é apagado antes.

## O que o Standcast nunca faz

- Enviar uma daily sem a confirmação explícita da pessoa.
- Mostrar a alguém um rascunho ou uma sugestão que a pessoa não confirmou.
- Guardar ou mostrar a alguém, além da própria pessoa, o planejado contra o feito ou as pendências dela: ambos são calculados quando a pessoa abre o rascunho, aparecem só para ela e não vão para o consolidado, as tools de gestor, a API da organização nem os webhooks.
- Mostrar um impedimento sugerido a outra pessoa que não ela, no consolidado, nas tools de organização ou de gestor, nos webhooks ou na página de setup.
- Calcular ranking, nota, métrica de produtividade ou agregado por pessoa.
- Ler o seu código, as suas mensagens no Slack ou no Google Chat, ou as suas mensagens diretas.
- Escrever nos seus repositórios.
- Mandar, por conta própria, os seus dados para um modelo de IA; quem recebe o rascunho é o agente que você escolhe para escrever a sua daily.
- Receber as suas sessões de IA: elas são lidas na sua máquina e nunca vão para o Standcast.
- Vender os seus dados, ou compartilhá-los com alguém além dos provedores que operam o serviço (como a Resend, para os e-mails de pedidos do beta).

## Quem vê o quê

| Quem | Vê |
| --- | --- |
| Qualquer membro da organização | O login, o nome e os times dos membros e gestores dos times configurados no `standcast.yml`, pelo `standcast people` e pela `standcast_list_people`, para escolher quem resolve um impedimento ou pedido de apoio |
| Você | O seu rascunho, o seu planejado contra o feito, as suas pendências, os seus impedimentos sugeridos e as suas dailies e os seus períodos de férias, pelo seu agente |
| Membros do canal do time no Slack ou do espaço do time no Google Chat | Cada daily como mensagem própria e o consolidado; com `chat.post_each_daily: false`, o consolidado com todas as dailies e as atrasadas na thread dele |
| Gestores do time | Os consolidados, as dailies e os impedimentos confirmados do time nos últimos 90 dias, pelas tools de gestor do MCP; no app web, os períodos de férias das pessoas dos times deles |
| Admins da organização | Tudo o que os gestores veem, de todos os times; na página de setup, os controles para conectar e reconectar o Slack, os controles para vincular e desvincular espaços do Google Chat, as API keys e os webhooks |
| Membros da organização que entram na página de setup | O estado da configuração, o nome do workspace do Slack e os espaços vinculados do Google Chat, só para leitura, e as últimas entregas com falha: as mensagens do time uma a uma, e as mensagens diretas agrupadas por tipo e erro, com o login do destinatário só quando ele não tem identidade no chat. Nunca o texto de impedimentos nem sugestões. Não podem conectar nem trocar o workspace do Slack |
| Sistemas com uma API key | Times, dailies confirmadas, consolidados e impedimentos, limitados pelos escopos da key |
| Endpoints de webhook | Os eventos que assinaram |

## Retenção

Hoje o Standcast não apaga dailies de forma programada. Dailies e entregas de consolidado ficam guardadas enquanto o app estiver instalado. Os períodos de férias, inclusive os passados e os cancelados, ficam guardados até o GitHub App ser desinstalado. Alguns dados são removidos automaticamente:

- logs de entrega de webhook de saída: depois de 30 dias;
- sessões expiradas: removidas;
- sugestões resolvidas, aquelas cujo sinal deixou de existir: depois de 90 dias;
- registros de entrega sobre uma pessoa (lembretes, impedimentos encaminhados, DMs de sugestão, marcadores de varredura e dailies publicadas): depois de 90 dias;
- espaços do Google Chat que nunca foram vinculados: no dia seguinte ao vencimento do código de vínculo;
- tokens de login do Google Chat: na primeira limpeza diária pelo menos 1 dia depois dos 15 minutos de validade, então até uns 2 dias depois;
- vínculos do Jira: 14 dias depois que a conexão com o Jira quebrou e não foi refeita;
- sugestões ignoradas e confirmadas são mantidas, para não voltarem;
- contadores de limite de taxa: depois de uns 10 minutos.

As sessões da CLI param de funcionar depois de 90 dias sem uso, e as sessões da web depois de 7 dias.

## Remoção dos dados

- **Desinstale o GitHub App.** O Standcast apaga a instalação e tudo o que pertence a ela: configuração, dailies, estados de impedimentos, entregas, conexão com o Slack e identidades, espaços vinculados do Google Chat, a conexão com o Google Chat e as identidades, a conexão com o Linear e as identidades, a conexão com o Jira, a escolha de site pendente e as identidades no Jira, API keys, endpoints de webhook e as entregas deles, e os períodos de férias.
- **Remova o app de um espaço do Google Chat, ou desvincule o espaço.** O Standcast apaga esse espaço. Quando a organização fica sem nenhum espaço vinculado, ele também apaga a conexão com o Google Chat; as identidades no Google Chat ficam até você desinstalar o GitHub App. Um espaço que tem o app mas nunca foi vinculado é apagado depois que o código de vínculo expira, ou quando o app é removido dele.
- **Desconecte o Jira.** Quando um admin desconecta o Jira na Configuração, o Standcast apaga a conexão com o Jira e os tokens dela, uma escolha de site ainda pendente e os vínculos do Jira de todas as pessoas da instalação. Os account ids definidos em `members.<login>.jira` continuam no `standcast.yml`, e na cópia que o Standcast guarda dele, até você removê-los.
- **Saia.** O `standcast logout` revoga a sua sessão da CLI no servidor e apaga o arquivo local de credenciais.
- **O seu cadastro de pessoa.** O seu id de usuário no GitHub, o login e os e-mails verificados não pertencem a uma instalação só, então desinstalar não os remove. Para apagá-los, mande um e-mail ao suporte.

## Contato

Dúvidas ou pedidos de remoção: <SupportEmail />.
