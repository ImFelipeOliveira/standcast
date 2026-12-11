# FAQ

## O meu gestor vê o meu rascunho?

Não. O rascunho é só seu. O gestor vê apenas o que você confirmou e enviou.

## O Standcast pode enviar a daily por mim?

Não. Toda daily precisa da sua confirmação explícita. A skill e o servidor MCP perguntam antes de enviar, e a API pública não tem como enviar daily.

## Posso editar a daily depois de enviar?

Sim, envie de novo no mesmo dia. A nova versão substitui a anterior. Num time que publica cada daily (o padrão), a sua daily é publicada no canal do time uma vez por dia, no primeiro envio; as versões seguintes ficam guardadas, vão para os webhooks e contam no consolidado, mas não são publicadas de novo. Num time com `chat.post_each_daily: false`, nada é publicado quando você envia antes do consolidado, e o consolidado mostra a sua última versão.

## Mandei a daily no sábado. Para onde ela foi?

Ela conta para o próximo dia útil do seu primeiro time, então aparece no consolidado de segunda.

## Estou em dois times. Escrevo duas dailies?

Não. Uma daily por dia por organização. Ela aparece no consolidado de todos os seus times.

## Trabalho em duas organizações que usam o Standcast.

Você escreve uma daily para cada. A CLI pede `--org` e as tools do MCP pedem `org` quando você está em mais de uma.

## Quais agentes posso usar?

Claude Code pela [skill](/pt-BR/members/claude-code). Claude Desktop, Cursor, Codex, VS Code e qualquer outro cliente MCP pelo [servidor MCP](/pt-BR/members/mcp). Sem agente, use a [CLI](/pt-BR/members/cli).

## O Standcast usa IA nos meus dados?

Não. Nenhum LLM processa os seus dados nos servidores do Standcast. O seu agente roda na sua máquina, com a sua conta. Veja [Privacidade](/pt-BR/privacy).

## O Standcast mede produtividade?

Não. Não há ranking, nota, contagem de commits por pessoa nem agregados por pessoa em lugar nenhum.

## Quais integrações funcionam hoje?

GitHub, Linear, Slack e Google Chat funcionam hoje. Jira, ClickUp, Asana, GitHub Projects, Microsoft Teams e Discord vêm a seguir e ainda não estão conectados, então o Standcast não lê nada deles. Veja [Integrações](/pt-BR/integrations).

## Tem lembrete para quem não mandou a daily?

Sim. No `remind_at`, quem ainda não enviou a daily recebe uma mensagem direta no Slack ou no Google Chat, no máximo uma vez por dia. Veja [Como funciona](/pt-BR/how-it-works).

## O meu gestor vê os impedimentos que o Standcast sugere?

Não. Os impedimentos sugeridos aparecem só para você, no seu rascunho. O gestor só vê um impedimento depois que você o adiciona à sua daily.

## Quem recebe o meu impedimento?

Cada impedimento novo vai uma vez, por mensagem direta, para as pessoas que você escolheu para ele ou, sem escolha, para os revisores do pull request ligado, ou os CODEOWNERS dele, ou os gestores do time. Veja [Encaminhamento de impedimentos](/pt-BR/how-it-works#encaminhamento-de-impedimentos).

## Dá para configurar o Standcast sem o repositório `.github-private` ou `.github`?

Não. A configuração mora só no `standcast.yml` da raiz do repositório `.github-private` ou, quando ele não tem o arquivo, do repositório `.github`. Prefira o `.github-private`, ou torne o `.github` privado: o arquivo cita as pessoas dos seus times. Veja [Onde fica o arquivo](/pt-BR/admin/configuration#onde-fica-o-arquivo).

## Posso rodar o Standcast nos meus servidores?

Sim. O Standcast tem código aberto, com licença MIT, e a [seção de self-hosting do README](https://github.com/ImFelipeOliveira/standcast#self-hosting) explica a API, o worker e o Postgres. Durante o beta, o suporte é para o serviço hospedado em `api.standcast.app`.

## Como falo com o suporte?

Mande um e-mail para <SupportEmail />.
