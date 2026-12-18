# Escreva sua primeira daily

Envie a sua primeira daily em poucos minutos. Antes de começar, o admin precisa ter [instalado o Standcast](/pt-BR/admin/install) e colocado você num time do `standcast.yml`. Você precisa do Claude Code e do [Node.js](https://nodejs.org) 18 ou mais novo.

## 1. Instale o plugin

No Claude Code, adicione o marketplace e instale o plugin:

```text
/plugin marketplace add ImFelipeOliveira/standcast
/plugin install standcast@standcast
```

Você não instala a CLI e não precisa reiniciar. O plugin inicia o servidor MCP do Standcast sozinho: usa a `standcast` instalada se ela for da mesma versão do plugin ou mais nova, e senão baixa a CLI pelo `npx`. Na primeira vez o download pode levar um instante.

## 2. Rode `/daily`

Digite `/daily`. Na primeira vez:

1. Se você ainda não entrou, ou a sua conta não tinha organização com o Standcast da última vez que você entrou, o Claude mostra um link do GitHub e um código, e o navegador abre. Digite o código e autorize o Standcast. O Claude espera você autorizar. Se mesmo assim não houver organização, peça a um admin para instalar o Standcast.
2. O Claude lista o que ainda falta ligar à sua conta, uma linha para cada, com o que fazer: Slack, Google Chat, Linear e Jira. Isso nunca trava a daily; você pode corrigir depois.
3. Você escreve e confirma a daily como de costume. Veja [Skill do Claude Code](/pt-BR/members/claude-code).

O Standcast monta um rascunho do ontem a partir da sua atividade no GitHub desde a última daily, mais os seus cards do Linear ou issues do Jira se a sua organização conectou o Linear ou o Jira. Você corrige o ontem, escreve o hoje, os impedimentos e, se precisar de algo de alguém, um pedido de apoio. Você vê a daily final e confirma. Nada é enviado antes disso.

Os vínculos que a `/daily` pode listar:

- **Slack:** o Standcast procura você pelo e-mail do seu GitHub. Se o e-mail do Slack for outro, peça a um admin para vincular você em Configuração → Pessoas.
- **Linear:** igual ao Slack, pelo e-mail do seu GitHub.
- **Jira:** o Standcast liga você à sua conta da Atlassian pelo e-mail. A Atlassian costuma esconder e-mails, então, se ele não achar você, rode `standcast link jira` (use `--org <login>` para outra organização). Ele mostra uma URL e abre o navegador, onde você entra no app web e na Atlassian. Você também pode clicar em **Vincular minha conta do Jira** na página da sua conta no app web. O Standcast lê só o id da sua conta e não guarda os tokens da Atlassian. O admin também pode definir `members.<seu-login>.jira` no `standcast.yml`. Se você é quem conectou o Jira para a organização, já está vinculado: não vincule de novo, porque, se o Jira passar a aparecer como desconectado, um admin precisa reconectá-lo.
- **Google Chat:** clique em **Vincular minha conta** embaixo do consolidado do time, ou mencione o app do Standcast no espaço do time. Para receber lembretes, mande também uma mensagem direta para o app uma vez: o Google Chat só deixa o app mandar mensagem para você depois disso. Veja [Google Chat](/pt-BR/admin/google-chat#como-as-pessoas-sao-vinculadas).

## Sem Node.js ou em outros clientes MCP

O servidor MCP do plugin precisa do `node` para iniciar. Sem Node.js, ele não inicia, mesmo com a CLI instalada, e a `/daily` usa a CLI: instale a CLI e entre com `standcast login`. Se o download pelo `npx` estiver bloqueado (por exemplo por um proxy), acontece o mesmo.

Em Cursor, Codex, Claude Desktop, VS Code ou outro cliente MCP, instale a CLI, entre e adicione o `standcast mcp` ao cliente. Veja [Servidor MCP](/pt-BR/members/mcp). Só no terminal, use `standcast draft` e `standcast submit`. Veja [CLI](/pt-BR/members/cli).

### Instale a CLI

A CLI `standcast` é um binário único. Ela também roda o servidor MCP.

Baixe o binário do seu sistema na [última release](https://github.com/ImFelipeOliveira/standcast/releases/latest):

| Sistema | Arquivo |
| --- | --- |
| macOS, Apple silicon | `standcast-bun-darwin-arm64` |
| macOS, Intel | `standcast-bun-darwin-x64` |
| Linux, x64 | `standcast-bun-linux-x64` |
| Linux, ARM64 | `standcast-bun-linux-arm64` |
| Windows, x64 | `standcast-bun-windows-x64.exe` |

No macOS ou no Linux, o script de instalação baixa o binário certo, confere com o arquivo `SHA256SUMS` da release e instala em `~/.local/bin/standcast`. Para instalar à mão, baixe o binário e o `SHA256SUMS`, confira o hash do binário e coloque no `PATH` com o nome `standcast`; a aba manual mostra como fazer num Mac com Apple silicon e não instala nada se o hash não bater. No Linux, use `sha256sum -c` no lugar de `shasum -a 256 -c`. A linha `export` coloca `~/.local/bin` no `PATH` só no terminal atual; coloque essa linha no `~/.zshrc`, `~/.bashrc` ou `~/.profile` para mantê-la.

Sem Node.js, use o script de instalação ou baixe o binário. Se você tem Node.js 18 ou mais novo e quer a CLI, dá para instalar pelo npm, no macOS, no Linux ou no Windows: o pacote [`standcast`](https://www.npmjs.com/package/standcast) instala o mesmo binário, só o do seu sistema.

::: code-group

```bash [Script de instalação]
curl -fsSL https://standcast.app/install.sh | sh
```

```bash [npm]
npm install -g standcast
```

```bash [Manual, Mac com Apple silicon]
mkdir -p ~/.local/bin
export PATH="$HOME/.local/bin:$PATH"
cd "$(mktemp -d)"
curl -fsSLO https://github.com/ImFelipeOliveira/standcast/releases/latest/download/standcast-bun-darwin-arm64
curl -fsSLO https://github.com/ImFelipeOliveira/standcast/releases/latest/download/SHA256SUMS
grep ' standcast-bun-darwin-arm64$' SHA256SUMS | shasum -a 256 -c \
  && install -m 755 standcast-bun-darwin-arm64 ~/.local/bin/standcast \
  && standcast --version
```

:::

### Entre

```bash
standcast login
```

A CLI mostra um código e abre o GitHub no navegador. Digite o código e autorize o Standcast. A CLI então mostra "Autenticado como" e o seu login. As credenciais ficam no mesmo lugar em que a `/daily` as grava ao entrar.

Entrar também liga você ao seu usuário do Slack e do Linear, pelo e-mail do GitHub, para o consolidado poder mencionar você, e inicia a ligação com a sua conta da Atlassian quando a sua organização conectou o Jira. A ligação com o Jira só funciona quando o seu e-mail é visível para a conta que conectou o Jira; se não for, vincule a sua própria conta, como descrito acima. Se o admin conectar o Slack depois que você entrou, o Standcast tenta vincular quem já entrou, pelo e-mail do GitHub que tem guardado. Se não conseguir vincular você, por exemplo porque o seu e-mail do Slack não é o do GitHub, deixe os dois iguais e entre de novo, ou peça ao admin para adicionar `members.<login>.slack` ao `standcast.yml`. O Google Chat é vinculado pelo espaço do time, como descrito acima.

Confira quem você é, para quais organizações pode escrever dailies e os seus vínculos:

```bash
standcast whoami
```

```json
{"login":"alice","orgs":[{"installationId":12345678,"login":"acme"}]}
```

A saída também traz `links`, os seus vínculos por organização.

## Depois de enviar

- A sua daily fica guardada na data de hoje. Se você reenviar no mesmo dia, a nova versão substitui a anterior.
- Nos times que publicam cada daily (o padrão), o seu primeiro envio é publicado na hora no canal do time; um reenvio substitui a daily guardada, mas não é publicado de novo. Os seus impedimentos e pedidos de apoio aparecem no consolidado do time no `digest_at`. Times com `chat.post_each_daily: false` não publicam nada quando você envia antes do consolidado e mostram a sua última versão no consolidado.
- Se o consolidado já saiu, o resultado traz `late: true`, e a publicação diz que ela foi enviada depois do consolidado.
- Os webhooks cadastrados pelo admin recebem um evento `daily.submitted`, com os seus pedidos de apoio, e um `blocker.opened` para cada impedimento novo.

Deu algo errado? Veja [Solução de problemas](/pt-BR/troubleshooting).
