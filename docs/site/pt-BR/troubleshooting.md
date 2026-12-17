# Solução de problemas

Os problemas mais comuns e como resolver. Se nada disto ajudar, mande um e-mail para <SupportEmail />.

## Não recebi lembrete

Os lembretes vão só para quem ainda não enviou a daily, no máximo uma vez por dia, no `remind_at` e antes do `digest_at`. Se o worker estava fora do ar, um lembrete pode atrasar até 60 minutos, mas nunca sai no `digest_at` ou depois. Confira se você já não enviou a daily, se hoje é dia útil nos `workdays` do time e se a página de setup não tem uma entrega `no_chat_identity` para você.

## `no_chat_identity`

O Standcast não conhece o seu usuário no Slack, então não consegue mandar um lembrete nem um impedimento encaminhado. A entrega com falha aparece na página de setup. O Standcast vincula quem já entrou quando o Slack é conectado, pelo e-mail do GitHub, então confira se o seu e-mail do Slack é o mesmo, ou peça ao admin para adicionar `members.<seu-login>.slack` no `standcast.yml`. Veja [Meu nome aparece como @login](#meu-nome-aparece-como-login).

No Google Chat, o Standcast não conhece o seu usuário no Google Chat. Clique em **Vincular minha conta** embaixo do consolidado do time, ou peça ao admin para adicionar `members.<seu-login>.google_chat`. Vincular a conta não abre uma mensagem direta, então mande uma mensagem direta para o app do Standcast para receber lembretes. Veja [O Google Chat não me vincula](#o-google-chat-nao-me-vincula).

## `no_route_target`

Um impedimento foi reportado, mas não havia ninguém para recebê-lo. Isso acontece, por exemplo, quando o autor é o único gestor do time: o autor nunca recebe o próprio impedimento, então a lista de destinatários fica vazia. Peça ao admin para adicionar outro gestor ao time e avise as pessoas certas manualmente. Um gestor que existe mas não tem identidade no Slack aparece como `no_chat_identity` com o login dele.

## Ninguém recebeu o meu impedimento

1. **Cada impedimento é encaminhado uma vez.** Um impedimento com link é identificado pelo link: reescrever o texto ou enviar a daily de novo não envia outra vez. Um impedimento sem link é identificado pelo texto. No máximo 10 impedimentos diferentes por daily são encaminhados.
2. **As pessoas escolhidas decidem, depois o link.** Se você escolheu pessoas para o impedimento, ele vai para elas. Senão, um pull request da sua própria organização vai para os revisores solicitados, depois para os CODEOWNERS. Um link de outra organização, um link malformado ou um pull request que não existe vai para os gestores. Sem link, vai para os gestores.
3. **Você nunca é destinatário** do seu próprio impedimento.
4. **As pessoas precisam de identidade no chat**, no Slack ou no Google Chat, conforme o time. Se nenhuma das pessoas encontradas tem, o impedimento vai para os gestores. Um gestor sem identidade aparece na página de setup como `no_chat_identity` com o login dele. Se não há nenhum gestor para receber, a página de setup mostra `no_route_target`.

## Meu nome aparece como @login

O consolidado mostra `@` e o seu login do GitHub, em texto, quando o Standcast não conhece o seu usuário no Slack. O seu usuário do Slack é ligado quando você entra e, para quem já entrou, quando um admin conecta o Slack. Confira:

1. **Você entrou no Standcast.** Quem entrou antes de o Slack ser conectado é vinculado quando ele é conectado, e você não precisa entrar de novo. Se você nunca entrou, rode `/daily` no Claude Code ou `standcast login`.
2. **O `standcast.yml` tinha uma versão válida.** Se não existia ou nunca tinha sido válido, peça ao admin para corrigir. Conectar o Slack de novo, ou um `standcast.yml` válido, vincula quem já entrou.
3. **Os seus e-mails batem.** O Standcast busca o seu usuário do Slack pelo e-mail principal verificado da sua conta do GitHub. Se a sua conta do Slack usa outro e-mail, peça ao admin para adicionar `members.<seu-login>.slack` com o seu id de membro do Slack no `standcast.yml` (veja [Mapeamento de identidades](/pt-BR/admin/configuration#mapeamento-de-identidades)). O mapeamento vale a partir do próximo consolidado.

## A página de setup mostra um aviso sobre um time do GitHub

O aviso diz que um time do GitHub citado no `standcast.yml` não foi encontrado ou é grande demais. Se não foi encontrado, confira o nome em `members` e se o GitHub App tem a permissão **Members** da organização, que um dono da organização precisa aprovar. Se é grande demais, só os primeiros 5.000 membros são usados; liste os demais pelo login. O aviso some quando a próxima leitura da configuração não encontra mais o problema.

## Como saio da página de setup?

Use **Sair** no topo da página de setup. Isso encerra a sessão web no servidor. A sessão da CLI é separada: rode `standcast logout`.

Para encerrar o app web em todos os navegadores de uma vez (por exemplo, num computador compartilhado ou perdido), abra **Conta** pelo menu com o seu nome e escolha **Sair de todas as sessões do painel**. A CLI e o plugin continuam conectados. Se a sua sessão neste navegador já expirou, o app web pede para você entrar de novo antes, e nada é encerrado até você tentar outra vez.

## O Google Chat não me vincula

Você se vincula no Google Chat pelo espaço do seu time, clicando em **Vincular minha conta** embaixo do consolidado do time ou mencionando o app do Standcast ali. Uma mensagem direta para o app não vincula. Veja a resposta do app, que só você vê:

1. **"Nenhuma conta do Standcast nesta organização usa o e-mail voce@empresa.com"**: abra o link para entrar que vem na resposta, entre com o GitHub e confirme. Funciona mesmo quando o seu e-mail do Google não está na sua conta do GitHub. Se o link expirou, clique de novo. Se você não consegue entrar, peça ao admin para adicionar `members.<seu-login>.google_chat` com o seu id de usuário, como `users/123456789`.
2. **"Este espaço ainda não está vinculado a uma organização no Standcast. Peça a um admin para vinculá-lo e depois clique em Vincular minha conta de novo."**: um admin precisa vincular o espaço antes. Veja [Google Chat](/pt-BR/admin/google-chat#_2-vincule-o-espaco).
3. **Nenhuma resposta**: o app pode ainda não estar disponível no seu Google Workspace. Veja [Disponibilidade](/pt-BR/admin/google-chat#disponibilidade).

## `no_dm_space`

Você está vinculado ao Google Chat, mas nunca abriu uma mensagem direta com o app do Standcast, então o Google Chat não deixa o app mandar mensagem para você. Mande uma mensagem direta para o app uma vez. Essas entregas não são tentadas de novo.

## `space_not_linked`

O `chat.channel` do time aponta para um espaço do Google Chat que não está vinculado à sua organização. Nada é publicado. Adicione o app do Standcast ao espaço e peça a um admin para abrir o link que ele publica, ou colar o código no card do Google Chat. Mencione o app no espaço para receber um código novo. Se o código disser que o espaço está vinculado a outra organização, um admin de lá precisa desvinculá-lo antes.

## O Slack parou de me encontrar

Quando o Slack responde `user_not_found` ou `user_disabled` para uma pessoa, o Standcast remove a identidade do Slack guardada automaticamente, para não continuar enviando mensagens para o lugar errado. Para vincular o seu usuário atual do Slack, peça ao Claude Code para entrar de novo (ou rode a `/daily` e peça para entrar de novo), ou rode `standcast login` na CLI.

## A página de setup diz que a conexão com o Linear parou de funcionar

A página de setup diz que a conexão com o seu workspace do Linear "parou de funcionar". O Linear parou de aceitar a conexão, em geral porque o acesso foi revogado no workspace do Linear. Peça a um admin para clicar em **Reconectar o Linear** na página de setup. Até lá, os recursos do Linear pausam em silêncio: os rascunhos ficam sem cards, os impedimentos de card vão para os gestores e as sugestões de card ficam como estão. Se o admin reconectar um workspace diferente, as ligações com o Linear são apagadas e refeitas quando as pessoas entram.

## Os meus cards não aparecem no rascunho

1. **O Linear está conectado.** Veja a página de setup. Se ela diz que a conexão com o workspace "parou de funcionar", peça a um admin para reconectar. O botão **Reconectar o Linear** aparece sempre para admins, então ele sozinho não quer dizer que há algo errado.
2. **O seu primeiro time usa o Linear.** Os cards vêm do tracker do seu primeiro time no `standcast.yml`, o primeiro que lista você. Confira `tracker: { provider: linear, team: <CHAVE> }` nesse time. A chave do time limita os cards a esse time do Linear.
3. **Você está ligado ao seu usuário no Linear.** O Standcast usa `members.<seu-login>.linear` (um e-mail) ou, sem ele, o seu e-mail principal verificado do GitHub. Se o seu e-mail no Linear é outro, peça ao admin para definir `members.<seu-login>.linear`. As ligações são feitas quando você entra depois que o Linear foi conectado, e a `/daily` procura de novo a cada rascunho, então a próxima `/daily` pega assim que os e-mails baterem.
4. **O card mudou na janela.** Só aparecem os cards seus que foram para em andamento, ou foram concluídos, desde a sua última daily. Cards de outro workspace do Linear nunca são lidos.

## A página de setup diz que a conexão com o Jira parou de funcionar

O cartão do Jira diz "O Jira parou de funcionar" e mostra a data em que o Standcast apaga os vínculos do Jira. A Atlassian parou de aceitar a conexão, em geral porque o acesso foi revogado ou a conta que conectou o Jira perdeu permissões. Peça a um admin para clicar em **Reconectar o Jira**. Até lá, os recursos do Jira pausam em silêncio: os rascunhos ficam sem issues do Jira e os impedimentos de issue vão para os gestores. Se o Jira não for reconectado, o Standcast apaga os vínculos do Jira 14 dias depois que a conexão quebrou, e as pessoas precisam ser ligadas de novo ou vincular as próprias contas. O mesmo pode acontecer com a outra organização quando uma mesma conta da Atlassian foi conectada a duas organizações do Standcast: use uma conta diferente para cada uma. Também pode acontecer depois que a conta que conectou o Jira usou **Vincular minha conta do Jira** ou `standcast link jira`: essa conta já está vinculada, então reconecte o Jira e não vincule de novo.

## As minhas issues do Jira não aparecem no rascunho

1. **O Jira está conectado.** Veja a página de setup. "O Jira não está disponível neste servidor." quer dizer que o servidor não tem app do Jira; fale com quem o administra. Se ela diz que o Jira parou de funcionar, peça a um admin para reconectar.
2. **O seu primeiro time usa o Jira.** As issues vêm do tracker do seu primeiro time no `standcast.yml`, o primeiro que lista você. Confira `tracker: { provider: jira, team: ENG }` nesse time, onde `team` é a chave do projeto no Jira. Ela limita as issues a esse projeto.
3. **Você está ligado à sua conta da Atlassian.** O Standcast liga você pelo e-mail, o que exige que a conta que conectou o Jira tenha a permissão **Browse users and groups** e que o seu e-mail seja visível para ela. Senão, rode `standcast link jira` ou clique em **Vincular minha conta do Jira** na página da sua conta. A aba **Pessoas e vínculos** mostra o seu vínculo e de onde ele veio. Um admin também pode definir `members.<seu-login>.jira` com o seu account id da Atlassian, que então vale mais que o e-mail e que o seu próprio vínculo.
4. **A issue mudou de categoria de status na janela.** Só aparecem as issues atribuídas a você que foram para em andamento, ou para concluído, desde a sua última daily. Uma mudança entre dois status da mesma categoria não aparece.

## O consolidado não chegou

Abra a página de setup e confira, nesta ordem:

1. **O estado da configuração.** Se não estiver configurado, ou estiver inválido sem uma versão válida em uso, o Standcast não roda. Se estiver inválido depois de uma versão válida, o Standcast continua usando a última versão válida, então uma mudança que você acabou de enviar ainda não vale. Veja [Estados da configuração](/pt-BR/admin/install#estados-da-configuracao).
2. **O chat está conectado.** O Slack está conectado ou, no Google Chat, o espaço do time está vinculado. Senão, a entrega falha com `no_chat_connection` ou `space_not_linked`. Só um admin pode conectar o Slack ou vincular um espaço.
3. **"Últimas entregas com falha"** para o time e a data. O código do erro diz o que aconteceu; veja os erros de entrega do [Slack](/pt-BR/admin/slack#erros-de-entrega) ou do [Google Chat](/pt-BR/admin/google-chat#erros-de-entrega). Um canal privado do Slack precisa do bot convidado, senão o erro é `channel_not_found`.
4. **Hoje é dia útil** nos `workdays` do time, e o `digest_at` está no `timezone` do time. O consolidado não é enviado mais de 120 minutos depois do `digest_at`.
5. **O `chat.provider` combina com o canal.** `slack` com um canal do Slack, ou `google-chat` com um nome `spaces/...`.

## "Mais de uma organização" ou código de saída 3

Você está em mais de uma organização com o Standcast. Passe `--org` para a CLI (por exemplo `standcast draft --org acme`) ou diga ao seu agente qual organização usar. Se a mensagem disser que nenhuma organização tem o Standcast instalado, veja o próximo problema.

## A minha organização não aparece, ou `org_not_found`

A sua sessão guardada lista as organizações do momento em que você entrou. Se o app foi instalado na sua organização depois disso, ou se você acabou de entrar nela, peça ao Claude Code para entrar de novo (ou rode a `/daily` e peça para entrar de novo); na CLI, rode `standcast login` de novo. Se continuar falhando, confira se você é membro da organização no GitHub.

## `org_not_configured`

A organização não tem um `standcast.yml` válido em uso: o arquivo não existe, ou está inválido desde que foi criado ou desde que foi apagado. Um push inválido logo depois de uma versão válida não causa este erro, porque o Standcast continua usando a última versão válida. Peça ao admin para olhar a página de setup.

## `not_in_team`

Você não está em nenhum time do `standcast.yml`. Peça ao admin para adicionar o seu login do GitHub, ou um time do GitHub do qual você faz parte, em `members`.

## Meu token expirou, ou código de saída 2

A sessão expirou (depois de 90 dias sem uso) ou foi revogada. No Claude Code com o plugin, rode a `/daily` de novo: ela faz você entrar pela própria conversa. No terminal, rode:

```bash
standcast login
```

Se a mensagem disser que as credenciais guardadas pertencem a outra API, você está usando uma URL de API diferente daquela em que entrou. Entre de novo com essa URL: `standcast login --api-url <url>`.

## A daily é inválida, ou código de saída 4

Cada item tem que ser uma linha de 1 a 500 caracteres, sem tabs nem caracteres de controle, e o `today` precisa de pelo menos um item. As URLs dos links têm que usar `http` ou `https`. A mensagem lista cada problema por campo, como `today: Too small: expected array to have >=1 items`.

## `rate_limited`

Você mandou requisições demais em um minuto. Espere os segundos indicados na mensagem e tente de novo.

## A minha API key recebe 401 ou 403

- `401 unauthorized`: a key está ausente, digitada errado ou revogada. As API keys só funcionam em `/v1/org`.
- `403 insufficient_scope`: falta à key o escopo indicado em `required_scope`. Crie uma key com esse escopo.

## O meu endpoint de webhook foi desativado

Ele falhou 20 entregas seguidas. Corrija o receptor, adicione o endpoint de novo na página de setup e use o novo segredo. Use **Enviar evento de teste** para conferir. Veja [Webhooks](/pt-BR/admin/webhooks).

## O check `Standcast config` falhou

Um push ou pull request no repositório `.github-private` ou `.github` alterou o `standcast.yml` e ele tem erros. Abra o check: cada erro é uma anotação na linha dele, e o resumo lista todos. Corrija e faça push de novo. Enquanto isso, a última versão válida continua valendo. Se o arquivo não existe, não há check.

Quando o título é "standcast.yml expõe dados pessoais", o arquivo é válido mas está em um repositório público com overrides de identidade em `members`. Mova o arquivo para o `.github-private` (ou torne o repositório privado), ou remova os overrides e deixe as pessoas se vincularem pelo e-mail verificado da conta do GitHub no `standcast login` e, no Google Chat, por um clique ou uma menção no espaço do time. Veja [Mapeamento de identidades](/pt-BR/admin/configuration#mapeamento-de-identidades).
