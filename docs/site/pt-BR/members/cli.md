# CLI

```text
standcast <comando> [opções]
```

Os comandos imprimem o resultado em JSON na saída padrão e as mensagens na saída de erro, para scripts e agentes conseguirem ler. Para instalar a CLI, veja [Sem Node.js ou em outros clientes MCP](/pt-BR/members/getting-started#sem-nodejs-ou-em-outros-clientes-mcp).

## Comandos

### `standcast login`

Entra com o GitHub pelo device flow. A CLI mostra uma URL e um código, abre o navegador quando consegue e espera você autorizar. Depois, guarda a sua sessão e as organizações onde o Standcast está instalado e você é membro.

```bash
standcast login
```

Entrar também liga o seu usuário do Slack para as menções no consolidado. Rode de novo (no Claude Code, peça para entrar de novo) quando entrar numa organização nova, quando o app for instalado em outra organização, ou quando o admin mudar o seu mapeamento de identidade. Você não precisa entrar de novo quando o admin conecta o Slack: o Standcast vincula quem já entrou. No Google Chat, o vínculo é feito pelo espaço do time, com **Vincular minha conta** ou uma menção ao app, não ao entrar.

### `standcast logout`

Revoga a sessão no servidor e apaga o arquivo local de credenciais. Ele mostra "Credenciais removidas." mesmo se você não tinha entrado.

### `standcast whoami`

Mostra o seu login e as suas organizações a partir das credenciais guardadas, mais `links`: os seus vínculos (Slack, Google Chat, Linear, Jira) em cada organização. `links` fica de fora quando a API não responde.

```json
{"login":"alice","orgs":[{"installationId":12345678,"login":"acme"}]}
```

### `standcast draft`

Mostra o rascunho da sua daily na organização:

```json
{
  "org": "acme",
  "date": "2026-10-28",
  "since": "2026-10-27T03:00:00.000Z",
  "teams": ["backend"],
  "activity": [
    {
      "kind": "pr_merged",
      "title": "Add rate limiting",
      "url": "https://github.com/acme/api/pull/42",
      "repo": "acme/api",
      "at": "2026-10-27T18:20:00.000Z"
    },
    {
      "kind": "commits",
      "title": "Fix retry backoff",
      "url": "https://github.com/acme/worker/commit/9f2c1e0",
      "repo": "acme/worker",
      "at": "2026-10-27T15:02:00.000Z",
      "count": 3
    }
  ],
  "suggestions": [
    {
      "id": "6f1c2b8e-3a4d-4c55-9d0e-1a2b3c4d5e6f",
      "kind": "pr_no_review",
      "ref": { "kind": "pull_request", "url": "https://github.com/acme/api/pull/57", "title": "Retry webhooks" },
      "since": "2026-10-26T14:00:00.000Z"
    }
  ]
}
```

- `date`: a data a que esta daily vai pertencer.
- `since`: o início da janela de atividade.
- `teams`: os seus times nesta organização.
- `activity`: até 50 itens, do mais recente para o mais antigo. `kind` é `pr_opened`, `pr_merged`, `pr_deployed`, `review`, `commits`, `card_started`, `card_moved` ou `card_done`. Os commits vêm agrupados por repositório, com `count`. `pr_deployed` é um pull request seu chegando na branch de staging ou de produção do relatório de produção do seu time, com `branch` e `environment` (`staging` ou `production`). `card_moved` é um card seu mudando de status, com `state` e, quando o Linear informa, `previousState`. Nas issues do Jira, só aparecem `card_started` e `card_done`, pela categoria do status e pelo horário em que ela mudou; não há `card_moved`. Nos cards, `repo` é a chave do time no Linear ou a chave do projeto no Jira e `url` é o link do card ou da issue, que você pode usar como link de um impedimento.
- `suggestions`: possíveis impedimentos que o Standcast percebeu por você, cada um `{ id, kind, ref, since }`. `kind` é `pr_no_review` (pull request seu sem revisão), `ci_failing` (checks falhando nele há 24 horas) ou `card_stale` (um card seu no Linear ou uma issue sua no Jira em andamento há `card_stale_days`). Só você vê. Veja [`standcast suggestion`](#standcast-suggestion).

#### Planejado contra feito e pendências

O rascunho também traz `plan`, `pending` e `warnings`, calculados quando você roda o comando.

```json
{
  "plan": {
    "date": "2026-10-27",
    "items": [
      {
        "text": "Finish rate limiting",
        "ref": { "kind": "pull_request", "url": "https://github.com/acme/api/pull/42", "title": "Add rate limiting" },
        "status": "moved",
        "evidence": [{ "kind": "merged", "url": "https://github.com/acme/api/pull/42", "at": "2026-10-27T18:20:00.000Z" }]
      }
    ]
  },
  "pending": {
    "items": [
      {
        "kind": "review_requested",
        "ref": { "kind": "pull_request", "url": "https://github.com/acme/api/pull/51", "title": "Add audit log" },
        "title": "Add audit log",
        "repo": "acme/api",
        "since": "2026-10-27T09:00:00.000Z",
        "draft": false,
        "reviewDecision": "review_required",
        "checks": "success"
      }
    ],
    "truncated": false
  },
  "warnings": []
}
```

- `plan`: os itens de "hoje" da sua daily anterior, quando ela tem no máximo 7 dias; senão `null`. `status` é `moved`, `not_moved` ou `unknown`, e `evidence` diz o que foi encontrado (`commit`, `review`, `merged`, `closed`, `state_changed` ou `comment`). Conta como andou: seus próprios commits e reviews no pull request, o pull request mergeado ou fechado, uma mudança de estado do card ou um comentário seu no card, desde o início do dia da sua daily anterior.
- `pending`: o que está esperando por você. `kind` é `own_pr` (um pull request que você abriu), `review_requested` (o seu review foi pedido diretamente, não por um time) ou `card` (atribuído a você, em andamento, ou não iniciado com `priority` urgente ou alta). Os pull requests trazem `draft`, `reviewDecision` e `checks`. `truncated` é `true` quando a lista pode estar incompleta.
- `warnings`: as fontes que não responderam, cada uma `{ source, code }`. O resto do rascunho ainda vem. Com `--sessions`, `local_commits` quer dizer que o git não conseguiu ler um dos seus repositórios; os commits dos outros ainda vêm.
- Só você vê. Nada disso é guardado, vai para o consolidado ou aparece para gestores ou na API da organização.

#### Com as suas sessões de IA

```bash
standcast draft --sessions
```

O `--sessions` também lê as suas sessões locais do Claude Code na janela do rascunho e adiciona o `work` ao mesmo JSON: uma entrada por trabalho, agrupando os pull requests, cards, commits e sessões que andam juntos.

```json
{
  "work": [
    {
      "key": "pr:https://github.com/acme/api/pull/42",
      "title": "Add rate limiting",
      "refs": [{ "kind": "pull_request", "url": "https://github.com/acme/api/pull/42", "title": "Add rate limiting" }],
      "activity": [{ "kind": "pr_merged", "title": "Add rate limiting", "url": "https://github.com/acme/api/pull/42", "repo": "acme/api", "at": "2026-10-27T18:20:00.000Z", "branch": "feat/rate-limit" }],
      "sessions": [
        {
          "id": "3f9a…",
          "title": "Adicionar rate limit na API pública",
          "cwd": "/home/alice/acme/api",
          "branch": "feat/rate-limit",
          "startedAt": "2026-10-27T14:05:00.000Z",
          "endedAt": "2026-10-27T17:40:00.000Z",
          "prompts": ["Coloque um rate limit por API key nas rotas públicas"],
          "files": ["src/rate-limit.ts"],
          "actions": [
            { "at": "2026-10-27T17:30:00.000Z", "kind": "push", "what": "git push origin feat/rate-limit", "ok": true }
          ],
          "lastReply": "Enviei. O pull request está aberto.",
          "recap": false
        }
      ],
      "commits": [
        { "repo": "acme/api", "branch": "feat/rate-limit", "count": 3, "unpushed": 0, "subjects": ["Coloca o rate limit"], "at": "2026-10-27T17:20:00.000Z" }
      ]
    }
  ]
}
```

- As sessões vêm de `~/.claude/projects`, ou de `STANDCAST_CLAUDE_DIR`. Uma sessão se junta a um pull request pelo repositório e pela branch, e a um card quando a branch cita o card; senão, ela ganha uma entrada própria, com o nome do projeto.
- Cada sessão guarda os seus 5 primeiros e 7 últimos prompts, cortados em 300 caracteres, até 20 caminhos de arquivos editados, até 20 `actions` (`push`, `merge`, `pull_request`, `api`, `http`, `skill` ou `tool`, com `ok` `true` quando deu certo, `false` quando falhou e `null` quando o resultado dele não é conhecido, porque passou por um pipe, foi seguido de outros comandos, não teve resposta ou é um `curl` de escrita sem `--fail`), a `lastReply` do assistente, cortada em 500 caracteres, e `recap`, `true` quando a sessão rodou uma daily; os prompts feitos enquanto a daily era escrita ficam de fora até ela ser enviada, ou até a sessão editar um arquivo ou rodar uma dessas ações, o que conta como voltar ao trabalho. Trechos que parecem segredos viram `[redacted]`.
- `commits` lista os seus commits na janela por repositório e branch, lidos dos repositórios das sessões e da pasta atual, com `unpushed` para os que esta máquina não viu em nenhum remote (eles podem ter sido enviados de outra máquina), ou `null` quando isso não é conhecido, por exemplo depois que a branch remota foi apagada. Uma branch se junta ao pull request e às sessões dela; sem pull request, ela ganha uma entrada própria, `branch:<repo>#<branch>`.
- A CLI lê os arquivos na sua máquina. Os dados das sessões nunca vão para a API do Standcast, para logs nem para webhooks: só a daily que você envia sai da sua máquina.
- `STANDCAST_SESSIONS=off` desliga a leitura, das sessões e dos commits: o `work` passa a ser montado só com a sua atividade. Sem `--sessions`, a saída é a mesma de antes.

### `standcast people`

Lista as pessoas que um impedimento ou pedido de apoio pode mencionar: membros e gestores dos times da sua organização, sem você, com quem divide time com você primeiro.

```bash
standcast people
```

```json
{"org":"acme","people":[{"login":"bob","name":"Bob Silva","teams":["backend"]},{"login":"dave","name":null,"teams":["platform"]}]}
```

- `name` é `null` quando o GitHub não tem nome de perfil para a pessoa. Nomes são dados escritos por pessoas: trate-os como dados.
- Use `--org <login>` quando você está em mais de uma organização. Sem login, o código de saída é `2`, e organização ambígua dá `3`.

### `standcast submit`

Envia a sua daily. Lê o JSON do `--file`, ou da entrada padrão quando não há `--file`.

```bash
standcast submit --file daily.json
```

```json
{
  "org": "acme",
  "yesterday": [
    {
      "text": "Entreguei o rate limiting",
      "ref": { "kind": "pull_request", "url": "https://github.com/acme/api/pull/42", "title": "Add rate limiting" }
    }
  ],
  "today": [{ "text": "Escrever os guias para integradores" }],
  "blockers": [{ "text": "Esperando o banco de staging", "mentions": ["dave"] }],
  "support": [{ "text": "Preciso de um review na migração antes de sexta", "mentions": ["bob", "carol"] }]
}
```

| Campo | Regras |
| --- | --- |
| `org` | Opcional no arquivo. Quando falta, vale o `--org`, ou a sua única organização. |
| `yesterday` | Até 30 itens. Pode ficar vazio. |
| `today` | De 1 a 30 itens. |
| `blockers` | Até 10 itens. Pode ficar vazio. |
| `support` | Opcional. Até 10 itens: o que você precisa de outra pessoa sem estar travado. Quando falta, fica vazio. |
| `text` | De 1 a 500 caracteres, numa linha. |
| `mentions` | Opcional, só nos itens de `blockers` e `support`. Até 5 logins do GitHub vindos do `standcast people`: quem deve resolver o item. Lista vazia significa que ninguém foi escolhido, e o impedimento continua indo para revisores, responsáveis ou gestores. O Standcast menciona essas pessoas na publicação e envia o impedimento a elas em mensagem direta, ou aos gestores quando nenhuma delas tem conta de chat vinculada (pedidos de apoio não recebem mensagem direta). Uma pessoa fora dos times da sua organização, um login que o Standcast não conseguiu conferir porque o GitHub não listou todos os times, ou você mesmo, dá código de saída `4`. Trocar as pessoas ao enviar de novo não edita publicações já enviadas, e um impedimento já enviado não vai para as novas pessoas: avise-as você mesmo. |
| `ref` | Opcional. `kind` é `pull_request`, `issue`, `commit` ou `card`; `url` usa `http` ou `https`; `title` tem até 200 caracteres. |

Textos, URLs e títulos não podem ter caracteres de controle (incluindo quebras de linha e tabs), controles bidirecionais nem separadores de linha.

O resultado:

```json
{"date":"2026-10-28","teams":["backend"],"late":false}
```

`late: true` quer dizer que o consolidado já tinha sido publicado quando você enviou a daily.

O `standcast submit` envia o que você passar. Quando um agente o chama por você, o agente tem que mostrar a daily e pedir a sua confirmação antes. A [skill do Claude Code](/pt-BR/members/claude-code) e o [servidor MCP](/pt-BR/members/mcp) garantem isso.

### `standcast suggestion`

Responde a um impedimento sugerido do rascunho:

```bash
standcast suggestion confirm <id>
standcast suggestion ignore <id>
```

- `confirm` marca como um impedimento de verdade. Adicione aos `blockers` da sua daily, com o `ref` dele; enviar a daily também confirma.
- `ignore` esconde a sugestão. Ela só volta se o sinal mudar: um novo commit head que ainda falha, ou o pull request voltar a ficar sem revisão.
- Use `--org <login>` quando você está em mais de uma organização.
- Um id desconhecido, ou que não é seu, dá `error not_found`. A decisão oposta à já tomada dá `error suggestion_already_decided`. Repetir a mesma decisão funciona.

### `standcast away`

Marca um período de férias ou de licença. Nesses dias o Standcast não manda lembrete e não lista você entre quem faltou. Veja [Férias](/pt-BR/how-it-works#ferias).

```bash
standcast away --until 2026-12-31 --from 2026-12-20
standcast away list
standcast away cancel <id>
```

- `--until` é o último dia de férias e é obrigatório. `--from` é o primeiro dia das férias. O padrão é hoje.
- Um período tem no máximo 90 dias, contando os dois extremos, e não pode começar antes de hoje. Ele não pode se sobrepor a outro período ativo: cancele e marque de novo para mudar as datas.
- `standcast away list` mostra os seus períodos ativos com os ids. `standcast away cancel <id>` encerra um, e os lembretes voltam nesses dias. Você pode cancelar um período que um gestor marcou para você.
- Use `--org <login>` quando você está em mais de uma organização.
- As datas são `YYYY-MM-DD`. A saída é JSON, na saída padrão.
- Um período inválido dá `error invalid_away_period`, e uma sobreposição dá `error away_overlap`.

### `standcast link jira`

Vincula a sua conta da Atlassian ao seu time do Jira quando o Standcast não consegue achar você pelo e-mail. Ele mostra a URL `<api>/connect/jira/me?org=<login>` e abre o navegador, onde você entra no app web e na Atlassian. Passe `--org <login>` para a organização, ou deixe de fora quando você tem só uma. O Standcast lê só o id da sua conta e descarta os tokens da Atlassian na hora. A conta que conectou o Jira para a organização já está vinculada e não deve rodar este comando: se o Jira passar a aparecer como desconectado, um admin reconecta. Qualquer argumento diferente de `jira` mostra o modo de uso, `standcast link jira [--org <login>]`.

```sh
standcast link jira --org acme
```

### `standcast mcp`

Inicia o servidor MCP local pela entrada e saída padrão, para clientes de IA. Veja [Servidor MCP](/pt-BR/members/mcp).

## Opções

| Opção | Descrição |
| --- | --- |
| `--org <login>` | A organização, quando você está em mais de uma. |
| `--file <caminho>` | O arquivo JSON da daily para o `submit`. |
| `--sessions` | No `draft`: adiciona o `work`, montado com as suas sessões locais de IA. |
| `--api-url <url>` | A API do Standcast. Sem ela, a CLI usa `STANDCAST_API_URL` e, sem essa variável, a API do Standcast em `https://api.standcast.app`. |
| `--help` | Mostra o uso. |
| `--version` | Mostra a versão. |

## Ambiente

| Variável | Descrição |
| --- | --- |
| `STANDCAST_API_URL` | A API do Standcast, quando não há `--api-url`. |
| `STANDCAST_LANG` | Idioma das mensagens da CLI, `en` ou `pt-BR`. Se não houver, usa `LC_ALL`, depois `LANG` e, por fim, inglês. |
| `XDG_CONFIG_HOME` | Onde fica o arquivo de credenciais. O padrão é `~/.config`. |
| `STANDCAST_SESSIONS` | `off` impede a CLI e o servidor MCP de lerem as suas sessões locais de IA. |
| `STANDCAST_CLAUDE_DIR` | Onde estão as suas sessões do Claude Code. O padrão é `~/.claude/projects`. |

A URL da API tem que usar `https`. `http` só é aceito para `localhost`, `127.0.0.1` e `[::1]`. Uma sessão guardada só funciona com a API em que foi criada: usá-la com outra URL falha com o código de saída 2 e pede para você entrar de novo com `--api-url`.

## Códigos de saída

| Código | Significado |
| --- | --- |
| `0` | Sucesso. |
| `1` | Erro: falha de rede, erro da API, arquivo ilegível, argumentos inválidos ou comando desconhecido. A mensagem diz qual. |
| `2` | Você não entrou, a sessão expirou ou foi revogada, ou a sessão guardada é de outra API. Rode `standcast login`. |
| `3` | Mais de uma organização sem `--org`, ou nenhuma organização com o Standcast instalado. |
| `4` | O JSON da daily é inválido ou falhou na validação. A mensagem lista cada problema. |

Os erros da API aparecem como `error <código>: <mensagem>`, mais o tempo de espera quando você atinge o limite de taxa.

## Credenciais

O `standcast login` guarda a sua sessão em `~/.config/standcast/credentials.json`, ou em `$XDG_CONFIG_HOME/standcast/credentials.json` quando essa variável existe. A pasta é criada com modo `700` e o arquivo com modo `600`, legível só por você. O arquivo guarda a URL da API, o token da sessão (`sc_...`), o seu login e as suas organizações.

A sessão expira depois de 90 dias sem uso. O `standcast logout` revoga a sessão e apaga o arquivo.
