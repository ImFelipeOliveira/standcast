# Como funciona

Um dia na vida de um time, com esta configuração:

```text
time backend · timezone America/Sao_Paulo · workdays seg–sex
remind_at 09:30 · digest_at 10:00 · canal #daily-backend
```

## 08:50 · Alice monta a daily

Alice roda `/daily` no Claude Code. A skill pede um rascunho ao Standcast. O Standcast olha a atividade da Alice no GitHub da organização desde a última daily dela:

- pull requests que ela abriu;
- pull requests que ela mergeou;
- pull requests que ela revisou (não os dela), quando ela enviou a revisão nesse período;
- commits de autoria dela, agrupados por repositório;
- pull requests dela que chegaram na branch de staging ou de produção do [relatório de produção](/pt-BR/admin/production-report) do time, quando o relatório está ligado: `pr_deployed`, com a `branch` e o `environment`;
- os cards dela no Linear, quando a organização conectou o Linear: `card_started` quando um card foi para em andamento, `card_done` quando foi concluído e `card_moved` quando mudou de status de outro jeito, como de em andamento para em revisão, com o novo `state` e o `previousState`.
- as suas issues do Jira, quando a organização conectou o Jira: `card_started` quando a categoria do status de uma issue mudou para em andamento e `card_done` quando mudou para concluído. O Standcast lê a categoria do status e o horário em que ela mudou, não o histórico, então uma mudança entre dois status da mesma categoria, como de Em andamento para Em revisão, não aparece.

A janela começa no envio da última daily, se ela foi no dia útil anterior ou depois. Senão, começa à meia-noite do dia útil anterior. Na segunda, o dia útil anterior é sexta, então o fim de semana entra. Os cards usam a mesma janela. O rascunho tem até 50 itens no total, do mais recente para o mais antigo. Se o Linear ou o Jira falhar, o rascunho ainda vem com a atividade do GitHub.

Alice ajusta o ontem, escreve o hoje e um impedimento, pede um review da migração dela como pedido de apoio e confirma. O Standcast guarda a daily na data de hoje e publica na hora no `#daily-backend`, como mensagem própria, nesta ordem: o que foi realizado ontem, com os dias que cobre (na segunda, de sexta a domingo), o foco para hoje com a data, impedimentos e solicitações de apoio. Uma seção vazia diz isso, como "Nenhum impedimento.", e cada link vai numa linha própria abaixo do item, depois de 🔗. No Google Chat, uma linha em branco separa as seções. Ela pode reenviar: a última versão fica guardada, vai para os webhooks e conta no consolidado, mas nada novo é publicado no canal naquele dia.

## 09:30 · Lembrete

No `remind_at`, no fuso do time e só em dias úteis, quem ainda não enviou a daily recebe uma mensagem direta no Slack ou no Google Chat, conforme o time. A mensagem diz a que horas sai o consolidado. Se a pessoa está em vários times, vale o consolidado pendente mais próximo.

- No máximo um lembrete por pessoa por dia, mesmo em vários times.
- Ele só sai enquanto o `remind_at` já passou e o `digest_at` ainda não. Se o worker estava fora do ar, ele ainda pode sair até 60 minutos depois do `remind_at`, mas nunca no `digest_at` ou depois, e nunca depois que o consolidado do time foi publicado.
- Quem não tem identidade no chat gera a entrega com falha `no_chat_identity` na página de setup. Veja os erros de entrega do [Slack](/pt-BR/admin/slack#erros-de-entrega) e do [Google Chat](/pt-BR/admin/google-chat#erros-de-entrega).
- O `remind_at` tem que ser antes do `digest_at`, senão o arquivo é inválido.

## 10:00 · O consolidado

No `digest_at`, no fuso do time e só em dias úteis, o Standcast publica uma mensagem no `#daily-backend`:

1. o título, com o time e a data;
2. **Impedimentos**, com quem reportou cada um;
3. **Pedidos de apoio**, com quem pediu cada um, quando alguém pediu;
4. quem não enviou a daily.

As dailies em si não se repetem: elas foram publicadas no envio. Quando ninguém está impedido, ninguém pediu apoio e todos enviaram, o consolidado diz isso numa linha.

Com `chat.post_each_daily: false`, as dailies não são publicadas no envio. O consolidado então traz, depois do título, a daily de cada pessoa no mesmo formato da daily publicada, na ordem de `members` no `standcast.yml`, seguida de quem não enviou. Impedimentos e pedidos de apoio aparecem na seção de cada pessoa, e não no topo.

As pessoas são mencionadas no Slack ou no Google Chat quando o Standcast conhece o usuário delas lá. Senão, aparecem como `@` seguido do login do GitHub, em texto. Veja [Slack](/pt-BR/admin/slack#como-as-pessoas-sao-mencionadas) e [Google Chat](/pt-BR/admin/google-chat#como-as-pessoas-sao-vinculadas).

Existe exatamente um consolidado por time por dia. Se o worker estiver fora do ar às 10:00, o consolidado sai quando ele voltar, desde que dentro de 120 minutos. Depois das 12:00, o worker não o envia mais sozinho: a primeira daily enviada naquele dia depois das 12:00 dispara o consolidado: o resumo de impedimentos, pedidos de apoio e quem não enviou, ou, com `chat.post_each_daily: false`, todas as dailies enviadas até então. Uma publicação com falha é tentada até 3 vezes no total, e o erro aparece na página de setup.

## 10:40 · Bob manda uma daily atrasada

Bob envia a daily depois do consolidado. O Standcast publica como mensagem própria, começando com "Daily enviada depois do consolidado". Com `chat.post_each_daily: false`, ela vai como resposta na thread do consolidado. A CLI e as tools do MCP devolvem `late: true`.

A daily de cada pessoa é publicada uma vez por dia. Se o Bob reenviar, o Standcast guarda a nova versão e dispara o webhook, mas não publica de novo.

## Encaminhamento de impedimentos

Cada impedimento novo de uma daily enviada vai uma vez, por mensagem direta, para quem pode ajudar, nesta ordem:

1. As pessoas escolhidas em `mentions` no impedimento, quando há alguma. O resto desta lista é ignorado.
2. Um link de pull request da sua própria organização vai para os revisores solicitados e os membros dos times solicitados. Sem nenhum deles, vai para os CODEOWNERS dos arquivos alterados no pull request, na branch base, com os times expandidos nos membros.
3. Um link de card do workspace do Linear conectado, ou de issue do site do Jira conectado, vai para as pessoas de quem ele depende, nesta ordem:
   1. os responsáveis pelos cards que o travam ("bloqueado por"; no Jira, as issues ligadas como bloqueio);
   2. senão, o responsável pelo próprio card;
   3. senão, quem criou o card (quem reportou, no Jira);
   4. senão, os gestores do primeiro time do autor.
4. Qualquer outra coisa vai para os gestores do primeiro time do autor.

Regras:

- O autor nunca recebe o próprio impedimento, e no máximo 5 pessoas recebem.
- Para cards, só entram pessoas ligadas ao Standcast, e cards de outro workspace do Linear ou site do Jira nunca são lidos: vão para os gestores. Se o Linear ou o Jira não está conectado ou o acesso foi revogado, o impedimento de card vai para os gestores.
- Se nenhuma das pessoas escolhidas ou encontradas tem identidade no chat, o impedimento vai para os gestores; se só algumas têm, só elas recebem, e os gestores não. Sem pessoas escolhidas, um pull request que o GitHub não conseguiu ler também manda o impedimento para os gestores.
- Pull requests de outras organizações não são lidos e vão para os gestores.
- Um impedimento com link é identificado pelo link, então reescrever o texto, trocar as pessoas escolhidas ou enviar a daily de novo não envia outra vez. Sem link, o texto o identifica. No máximo 10 impedimentos diferentes por daily são encaminhados.
- A mensagem diz por que a pessoa a recebeu: escolhida pelo autor, revisor solicitado, dono de código, responsável pelo card que trava, responsável, criador ou gestor do time.
- A mensagem traz só quem reportou, o texto do impedimento, o link e a data. Nunca o resto da daily.
- Se não há nenhum destinatário, por exemplo quando o autor é o único gestor do time, a entrega com falha `no_route_target` aparece na página de setup. Um gestor sem identidade no chat aparece como `no_chat_identity`.

Os impedimentos também aparecem no topo do consolidado, no webhook `blocker.opened` e nas tools de gestor.

## Alerta de impedimento parado

Um time pode pedir que o Standcast avise quando um impedimento fica aberto tempo demais. Defina [`signals.blocker_alert_days`](/pt-BR/admin/configuration#signals) no time, por exemplo `5`. Sem a chave, nada é enviado.

Em cada dia útil, depois que o consolidado do dia é publicado, o Standcast olha os impedimentos abertos do time. Um impedimento conta quando ainda está na daily mais recente de quem o informou, ninguém o marcou como resolvido e passaram pelo menos esse número de dias desde o dia em que foi informado pela primeira vez. Para cada um, o Standcast publica uma mensagem no canal ou espaço do time, o mesmo do consolidado, com:

- uma menção aos gestores do time (no máximo 20, em ordem de login), usando a identidade deles no Slack ou no Google Chat quando o Standcast a conhece;
- o texto do impedimento e o link;
- há quantos dias ele está aberto e quem o informou;
- para quem ele foi encaminhado, quando foi [encaminhado](#encaminhamento-de-impedimentos) a alguém.

Regras:

- Cada impedimento recebe um alerta só uma vez por time. Ele não é alertado de novo nos dias seguintes, nem depois de sair da daily e voltar, nem depois de ser marcado como resolvido e voltar. Um impedimento com outro link, ou com outro texto quando não tem link, é um impedimento diferente e pode receber alerta.
- Quando quem informou o impedimento está em mais de um time com o alerta ligado, cada um desses times recebe a sua mensagem, uma vez.
- No máximo 10 impedimentos por time por dia, os mais antigos primeiro. Os outros saem no próximo dia útil.
- Nada é enviado quando o time não tem gestores que o Standcast consiga encontrar, por exemplo quando os gestores são um time do GitHub sem membros.
- Se o consolidado do dia não é publicado, o alerta espera o próximo dia útil.

O alerta é sobre o impedimento, para destravá-lo. Ele nunca conta impedimentos por pessoa nem compara pessoas.

## Pedidos de apoio

Um pedido de apoio é algo que você precisa de outra pessoa sem estar travado: um review, uma decisão, um pareamento. É uma seção opcional da daily, perguntada logo depois dos impedimentos, e vai exatamente como você escreveu.

- Ele aparece no consolidado logo depois dos impedimentos, com quem pediu, e numa daily atrasada depois dos impedimentos dela.
- Ele não é encaminhado por mensagem direta, e o Standcast não acompanha se alguém respondeu.
- Ele está no campo `support` das dailies na API da organização, no webhook `daily.submitted` e nas tools de gestor. Não existe um evento separado.
- Um impedimento sugerido nunca vira pedido de apoio.
- Assim como os impedimentos, os pedidos de apoio são conteúdo que você escolheu compartilhar. O Standcast nunca os conta nem os transforma em métrica sobre ninguém.

## Impedimentos sugeridos

O Standcast pode perceber impedimentos que você deixou passar. São três sinais:

- um pull request seu, aberto e que não é rascunho, sem revisão há `pr_review_hours` (padrão 48) desde que ficou pronto para revisão;
- o CI falhando no commit head do seu pull request há 24 horas;
- um card seu no Linear ou uma issue sua no Jira (`card_stale`) em andamento há `signals.card_stale_days` (padrão 5) dias ou mais, contando de quando foi iniciado.

Eles são verificados cerca de uma hora antes do `remind_at`, e, para sugestões de pull request, também em tempo real quando um pull request, uma revisão ou um check suite muda. Sugestões de card só são verificadas na varredura diária. Só quem já entrou pelo menos uma vez recebe sugestões. Se a sua ligação com o Linear ou com o Jira some, as suas sugestões de card pendentes são resolvidas.

Uma sugestão aparece só para você, no seu rascunho. Ela nunca aparece no consolidado, nas tools de organização ou de gestor, nos webhooks nem na página de setup. O gestor só vê um impedimento depois que você o coloca na sua daily. Com `signals.direct_message: true` (padrão `false`) você também recebe uma mensagem direta, uma vez por sugestão.

Para responder:

- **Confirmar:** adicione aos seus impedimentos com o link. Enviar a daily confirma. Pelo terminal, `standcast suggestion confirm <id>`.
- **Ignorar:** `standcast suggestion ignore <id>`, a tool MCP `standcast_decide_suggestion`, ou responda quando a skill `/daily` perguntar.

Uma sugestão ignorada só volta se o sinal mudar: um novo commit head que ainda falha, ou um novo período sem revisão, depois que uma revisão é descartada ou o pull request volta a ficar pronto para revisão. Um card parado só volta se o card for reiniciado. O agente nunca adiciona uma sugestão sem a sua resposta. Veja [CLI](/pt-BR/members/cli#standcast-suggestion).

## Férias

Uma pessoa pode marcar um período de férias, ou de licença. Ela faz isso com o `standcast away` ou com as tools do MCP, e gestores e admins podem marcar por ela no [app web](/pt-BR/admin/web-app#ferias). O período é por organização e tem no máximo 90 dias. Em cada dia dentro dele:

- a pessoa não recebe lembrete, e **Lembrar agora** responde que ela está de férias;
- o consolidado não lista a pessoa em "Não enviaram". O consolidado não diz nada sobre quem está de férias;
- Hoje mostra **Férias até** a data no lugar de **Lembrar agora**, para quem não enviou a daily;
- a varredura de impedimentos sugeridos não roda para ela.

Uma daily enviada durante o período conta normalmente. O webhook `digest.sent` e o `/v1/org/digests` listam em `missing` só quem não enviou e não estava de férias. O `/v1/org/digests` devolve a lista guardada quando o consolidado foi publicado. Um consolidado publicado antes desta mudança não tem lista guardada, então `missing` é calculado na leitura, a partir dos membros atuais do time e de quem já enviou a daily daquela data. As férias são gerenciadas só pelas rotas de sessão que a CLI, o servidor MCP e o app web usam. Nada sobre elas chega à API da organização (`/v1/org/*`), à API de gestão (`/v1/manage/*`), aos webhooks nem à página de setup.

## Fuso, dias úteis e vários times

- **Todos os horários são no fuso do time.** `remind_at` e `digest_at` são horários locais, `HH:MM`, 24 horas.
- **Consolidados só em dias úteis.** Com `workdays: [mon, tue, wed, thu, fri]`, não há consolidado no sábado nem no domingo.
- **A data da daily segue o seu primeiro time.** "Hoje" e "dia útil anterior" usam o fuso e os dias úteis do primeiro time do `standcast.yml` que lista você. Uma daily enviada num dia de folga conta para o próximo dia útil.
- **Uma daily, todos os times.** Se você está em dois times, a sua daily aparece nos dois consolidados. Você escreve uma vez.
- **Uma daily por organização.** Se você está em duas organizações que usam o Standcast, escreve uma daily para cada. A CLI e as tools do MCP perguntam qual, ou recebem `--org` / `org`.
- **Mudanças no arquivo.** O Standcast recarrega o `standcast.yml` a cada push na branch padrão do repositório `.github-private` ou `.github`, inclusive force push. O `.github-private` vale quando tem o arquivo. Se um push deixar o arquivo inválido, o Standcast continua usando a última versão válida até você corrigir: o consolidado sai, e o rascunho e o envio continuam funcionando. Apagar o arquivo desliga o Standcast para a organização. Sem uma versão válida em uso, o rascunho e o envio recebem `org_not_configured`. Veja [Instalação](/pt-BR/admin/install#estados-da-configuracao).
- **Conferindo o arquivo antes de ele valer.** Quando um push em qualquer branch do `.github-private` ou do `.github` altera o `standcast.yml`, ou um pull request em um deles o altera, o Standcast cria um check run chamado `Standcast config` nesse repositório. Em repositório público, overrides de identidade em `members` fazem o check falhar. Veja [Instalação](/pt-BR/admin/install#estados-da-configuracao).
