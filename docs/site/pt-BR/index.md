# Standcast

::: warning Beta público
O Standcast está em beta público. Espere arestas e mudanças de comportamento, de configuração e na API antes da versão 1.0. Relate problemas nas [issues do GitHub](https://github.com/ImFelipeOliveira/standcast/issues) ou por e-mail (veja [Privacidade](/pt-BR/privacy)).
:::

O Standcast organiza a daily do seu time. Cada pessoa escreve a própria daily com o agente de IA dela, a partir de um rascunho do que fez no GitHub. O Standcast junta as dailies e publica um consolidado por time no Slack ou no Google Chat, no horário que você escolher.

## O que é

O Standcast tem duas partes que trabalham juntas:

- **Um GitHub App** que o admin da organização instala. Ele lê a configuração dos times no arquivo `standcast.yml`, recebe as dailies e publica o consolidado do time no Slack ou no Google Chat.
- **Uma skill, uma CLI e um servidor MCP** que cada pessoa usa com o agente de IA dela (Claude Code, Cursor, Codex, Claude Desktop, VS Code). O agente busca um rascunho do trabalho de ontem, a pessoa corrige, escreve o plano de hoje e os impedimentos e confirma antes de qualquer envio.

Ele resolve três problemas que aparecem quando o time escreve a daily com IA:

- **Dailies soltas.** Cada mensagem vem num formato diferente, num lugar diferente.
- **Gestor sem visão consolidada.** O gestor lê mensagens espalhadas e não tem um retrato único do time.
- **Ninguém orquestra.** Ninguém acompanha quem mandou a daily, e os impedimentos ficam parados até alguém perceber.

## Para quem é

- **Membros** escrevem a própria daily pelo agente de IA. Comece por [Escreva sua primeira daily](/pt-BR/members/getting-started).
- **Gestores** recebem o consolidado do time no Slack ou no Google Chat e leem as dailies, os consolidados e os impedimentos do time pela própria IA. Comece pelo [Servidor MCP](/pt-BR/members/mcp).
- **Admins** instalam o GitHub App, conectam o Slack ou o Google Chat e escrevem o `standcast.yml`. Comece pela [Instalação](/pt-BR/admin/install).
- **Integradores** leem os dados da organização com uma API key e recebem webhooks. Comece pela [visão geral da API](/pt-BR/api/overview).

## Como funciona

```text
  Agente de IA da pessoa                Standcast                      Slack / Google Chat
 ┌──────────────────────┐ rascunho  ┌────────────────────────┐      ┌───────────────────┐
 │ skill /daily         │ ◀──────── │ API                    │      │ #daily-backend    │
 │ CLI standcast        │           │  · lê o GitHub         │      │                   │
 │ standcast mcp        │ ────────▶ │  · guarda a daily      │ ───▶ │ cada daily no     │
 │ (pessoa confirma)    │   envio   │ Worker                 │      │ envio, um         │
 └──────────────────────┘           │  · publica cada daily  │      │ consolidado por   │
                                    │  · consolidado no      │      │ time por dia      │
                                    │    digest_at           │      └───────────────────┘
                                    └────────────────────────┘
                                                 │
                                                 └──▶ API keys e webhooks para os seus sistemas
```

1. A pessoa roda `/daily` no Claude Code, ou pede a daily a qualquer cliente MCP.
2. O Standcast monta um rascunho do "ontem" a partir da atividade da pessoa no GitHub desde a última daily: pull requests abertos e mergeados, revisões e commits.
3. A pessoa ajusta o ontem, escreve o hoje e os impedimentos e confirma. Nada é enviado antes disso.
4. O Standcast publica a daily no canal do time assim que ela é confirmada.
5. No `digest_at`, no fuso do time, o Standcast publica o consolidado: impedimentos, pedidos de apoio e quem não enviou. Com `chat.post_each_daily: false`, as dailies esperam o consolidado, que então traz a daily de cada pessoa.

Em volta disso, o Standcast orquestra o dia:

- no `remind_at`, quem ainda não enviou a daily recebe uma mensagem direta;
- cada impedimento novo vai por mensagem direta para as pessoas que você escolheu (os gestores do time quando nenhuma delas tem conta de chat vinculada) ou, sem escolha, para quem pode ajudar: os revisores do pull request, os CODEOWNERS dele ou os gestores do time;
- impedimentos sugeridos, como um pull request esperando revisão ou com CI falhando, aparecem só para você, no seu rascunho;
- toda mudança no `standcast.yml` é validada por um check run no GitHub.

Os cards do Linear e as issues do Jira aparecem no rascunho e no encaminhamento de impedimentos. O que está conectado hoje, e o que ainda vem, está em [Integrações](/pt-BR/integrations).

Veja [Como funciona](/pt-BR/how-it-works) para o ciclo completo de um dia.

## O que o Standcast não faz

- **Não é ferramenta de vigilância.** A pessoa tem sempre a palavra final sobre a própria daily. Nada é enviado em nome de ninguém sem a confirmação explícita da pessoa.
- **Não mede produtividade.** Não há ranking, nota, contagem de commits por pessoa nem agregados por pessoa, nem no consolidado, nem na API, nem nas tools do MCP.
- **Não escreve a daily por você.** O rascunho é um ponto de partida. O plano de hoje e os impedimentos são escritos pela pessoa.
- **Não lê o seu código nem as suas mensagens no Slack ou no Google Chat.** Veja [Privacidade](/pt-BR/privacy).
- **Não manda os seus dados para um modelo de IA.** Nenhum LLM processa os seus dados nos servidores do Standcast. O seu agente roda na sua máquina, com a sua conta.

## Comece aqui

| Você é | Leia |
| --- | --- |
| Admin configurando a organização | [Instalação](/pt-BR/admin/install) e depois a [referência do standcast.yml](/pt-BR/admin/configuration) |
| Membro escrevendo a primeira daily | [Escreva sua primeira daily](/pt-BR/members/getting-started) |
| Usuário do Claude Code | [Skill do Claude Code](/pt-BR/members/claude-code) |
| Usuário do Cursor, Codex, Claude Desktop ou VS Code | [Servidor MCP](/pt-BR/members/mcp) |
| Gestor | [Servidor MCP](/pt-BR/members/mcp#tools-de-gestor) e [Como funciona](/pt-BR/how-it-works) |
| Integrador | [Visão geral da API](/pt-BR/api/overview) e [Webhooks](/pt-BR/api/webhooks) |

Não conhece os termos? Veja [Conceitos](/pt-BR/concepts).

## Para agentes de IA

O Standcast publica a documentação em um formato feito para agentes de IA. O [llms.txt](/pt-BR/llms.txt) lista todas as páginas, o [llms-full.txt](/pt-BR/llms-full.txt) reúne a documentação inteira em um só arquivo, e cada página também está disponível em Markdown ao adicionar `.md` ao endereço dela.
