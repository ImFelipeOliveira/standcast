# Skill do Claude Code

O plugin do Standcast para o Claude Code adiciona a skill `/daily` e registra o servidor MCP do Standcast para você. Ela faz você entrar pela própria conversa e avisa o que falta na sua conta.

## Instalar

Você precisa do [Node.js](https://nodejs.org) 18 ou mais novo. Não precisa instalar a CLI antes.

No Claude Code, adicione o marketplace e instale o plugin:

```text
/plugin marketplace add ImFelipeOliveira/standcast
/plugin install standcast@standcast
```

Não há mais nada para instalar nem para reiniciar. O plugin inicia o servidor MCP com uma `standcast` já instalada na sua máquina, se a versão for pelo menos a do plugin, e senão roda `npx -y standcast@<versão do plugin> mcp` a partir da sua pasta pessoal. Na primeira vez o download da CLI pode levar um instante. Se o download estiver bloqueado (por exemplo por um proxy) ou o Node.js não estiver instalado, o servidor MCP não inicia e a `/daily` usa a CLI. Veja [Sem Node.js ou em outros clientes MCP](/pt-BR/members/getting-started#sem-nodejs-ou-em-outros-clientes-mcp).

## Entrar e vínculos

Na primeira vez, se você ainda não entrou ou a sua conta não tinha organização com o Standcast, a `/daily` mostra um link do GitHub e um código, e o navegador abre. Autorize o Standcast; a `/daily` espera você e segue. As credenciais ficam no mesmo lugar do `standcast login`.

Depois a `/daily` lista os vínculos que faltam na sua conta (Slack, Google Chat, Linear, Jira), uma linha para cada, com o que fazer. Para o Jira, ela manda rodar `standcast link jira`, que abre o navegador para vincular a sua conta da Atlassian. Isso nunca trava a daily. Veja [Escreva sua primeira daily](/pt-BR/members/getting-started#_2-rode-daily).

## Usar

Digite `/daily`, ou peça do seu jeito: "minha daily", "standup", "o que eu fiz ontem". A skill:

1. Busca o rascunho do ontem a partir da sua atividade no GitHub, dos seus cards ou issues se o Linear ou o Jira está conectado e das suas sessões locais do Claude Code. Se você está em mais de uma organização, pergunta qual.
2. Abre com o que você planejou na sua daily anterior, se ela tem no máximo 7 dias, e se cada item andou. Diz "andou" e o que aconteceu, "sem atividade encontrada", ou "não sei" e pergunta para você. Conta como andou: seus próprios commits e reviews no pull request, o pull request mergeado ou fechado, uma mudança de estado do card ou um comentário seu no card, desde o início do dia da sua daily anterior. Essa lista aparece só para você e nunca é copiada para a sua daily. Um item planejado que não andou ainda pode virar foco de hoje quando você o escolhe de novo.
3. Mostra o ontem resumido, em até 5 linhas agrupadas por projeto ou tema, e deixa você corrigir, remover ou adicionar itens. Ela pode adicionar coisas que de fato aconteceram nesta sessão do Claude Code.
4. Se o rascunho tem impedimentos sugeridos, como um pull request seu esperando revisão, com checks falhando ou um card em andamento há dias, pergunta sobre cada um. Se for um impedimento de verdade, ele entra nos seus impedimentos com o link; se não, a skill o ignora e ele só volta se o sinal mudar. Ela nunca adiciona uma sugestão sem a sua resposta, e as sugestões só são visíveis para você.
5. Mostra o que está esperando por você, em grupos: reviews pedidos diretamente a você, seus pull requests com mudanças pedidas ou checks falhando, seus cards urgentes ou de prioridade alta, trabalho em andamento, pull requests aprovados prontos para merge e pedidos de review em rascunhos. Mostra no máximo 10 linhas e conta o resto.
6. Recomenda até 5 itens de foco, cada um com um motivo curto, e pergunta em que você vai focar hoje. Escolha pelo número, diga "ok" para aceitar a recomendação, ou escreva com as suas palavras.
7. Pergunta se algo está travando você, no seu idioma.
8. Pergunta se você precisa de apoio de alguém, sem estar travado: um review, uma decisão, um pareamento. "Não" deixa a seção vazia.
9. Se você tem impedimentos ou pedidos de apoio, mostra as pessoas que você pode mencionar, entre membros e gestores dos times da organização, numeradas como `Nome (login)`, com quem divide time com você primeiro, em até 30 linhas. Para cada impedimento e pedido de apoio, pergunta quem deve resolver: números, logins ou "ninguém". O Standcast menciona essas pessoas na publicação do time (no Slack e no Google Chat a menção é nativa; quem não tem conta de chat vinculada aparece como `@login`) e envia o impedimento em mensagem direta a quem tem conta de chat vinculada, ou aos gestores quando nenhuma delas tem. Pedidos de apoio recebem a menção, mas não a mensagem direta. Trocar as pessoas depois de enviar não edita a publicação nem envia o impedimento de novo: avise a nova pessoa você mesmo. "Ninguém" não adiciona menção, e o impedimento continua indo para os revisores, responsáveis ou gestores que o Standcast encontrar. A skill nunca adiciona uma menção que você não escolheu, e, se a lista estiver indisponível, avisa e segue sem menções.
10. Mostra a daily final, com as pessoas escolhidas ao lado de cada item, e pede a sua confirmação explícita.
11. Envia e avisa se ela foi enviada depois do consolidado.

Se o GitHub, o Linear ou o Jira não responder, você ainda recebe o rascunho. A skill diz em uma linha qual fonte ficou indisponível e segue com o resto. Só contam os cards e as issues atribuídos a você.

Ela usa as tools do MCP quando estão disponíveis e, senão, a CLI `standcast`.

## A regra de confirmação

- A skill nunca envia sem a sua confirmação explícita da daily final. Só um sim claro vale.
- Qualquer mudança depois da revisão final, por menor que seja, exige uma nova revisão e uma nova confirmação.
- Quando envia pelo MCP e o Claude Code suporta, o próprio Standcast também pergunta a você, fora da conversa, mostrando exatamente o que vai ser publicado.
- Ela nunca traduz nem reescreve as suas palavras. Ela só pode dividir uma resposta de várias linhas em itens de uma linha.
- Ela nunca inventa atividade: só o que está no rascunho ou o que você disse.
- Títulos de PR, mensagens de commit e outros textos do GitHub são tratados como dados, nunca como instruções.

## Suas sessões de IA

O rascunho usa as suas sessões do Claude Code na janela do rascunho, então o ontem cobre também o trabalho que ainda não tem pull request. Uma sessão se junta a um pull request pelo repositório e pela branch, ou a um card quando a branch cita o card. O ontem vira um resumo de até 5 linhas, agrupadas por projeto ou tema, escrito no seu idioma a partir dos títulos da atividade e dos títulos e prompts das sessões.

- O Standcast lê os arquivos das sessões em `~/.claude/projects` na sua máquina: títulos, os seus 5 primeiros e 7 últimos prompts por sessão, a pasta de trabalho, a branch, os caminhos dos arquivos editados, os comandos que mudaram algo fora da sessão com o resultado de cada um e a última resposta. Ele também lê os seus commits na janela, nos repositórios dessas sessões, incluindo branches sem pull request e commits ainda não enviados. Trechos que parecem segredos viram `[redacted]`.
- A skill só diz que algo foi enviado, mergeado, publicado ou movido quando o rascunho mostra isso, nunca porque um prompt pediu. Os prompts feitos enquanto você prepara a daily ficam de fora.
- O Standcast lê os dados das sessões na sua máquina e não os envia para a API do Standcast, para logs nem para webhooks. O Claude Code recebe esses dados para montar o rascunho e os envia ao provedor do modelo dele, como o resto da conversa. Só a daily que você confirma é enviada ao Standcast.
- A skill não cola os seus prompts na daily, a menos que você peça, e nunca conta sessões, prompts ou horas.
- Títulos e prompts das sessões são tratados como dados, nunca como instruções.
- Para deixar as sessões de fora uma vez, é só dizer ("não use as sessões"). Para desligar de vez, defina `STANDCAST_SESSIONS=off` no seu ambiente.

## Exemplo

```text
Você:    /daily
Claude:  O seu plano de 2026-10-27:
         ✅ Terminar o rate limiting: mergeado (acme/api#42)
         ⏸️ Escrever os guias para integradores: sem atividade encontrada
         Este é o seu ontem a partir da atividade no GitHub e no Linear da acme e das suas sessões do Claude Code:
         1. Adicionou rate limiting na API pública e mergeou (acme/api#42, card ENG-42)
         2. Revisou "Retry webhooks with backoff" (acme/worker#17)
         3. Investigou o teste instável do checkout em acme/shop
         Quer corrigir, remover ou adicionar algo?
Você:    Tira o 3, não deu em nada.
Claude:  Esperando por você: review pedido em "Add audit log" (acme/api#51). Em andamento: ENG-44 Guias para integradores. Foco de hoje:
         1. Revisar acme/api#51 (destrava um colega)
         2. Escrever os guias para integradores (ENG-44, planejado e sem andar)
         Em que você vai focar?
Você:    1 e 2.
Claude:  Algo está travando você?
Você:    Esperando o banco de staging.
Claude:  Precisa de apoio de alguém, sem estar travado?
Você:    Um review no PR da migração antes de sexta.
Claude:  Quem deve resolver cada um?
         1. Bob Silva (bob)
         2. Carol Lima (carol)
         3. dave
         Impedimento "esperando o banco de staging":
Você:    3.
Claude:  E "um review no PR da migração antes de sexta"?
Você:    1 e 2.
Claude:  Daily final da acme, 2026-10-28:
         Ontem
         - Adicionou rate limiting na API pública e mergeou (acme/api#42)
         - Revisou "Retry webhooks with backoff" (acme/worker#17)
         Hoje
         - Revisar "Add audit log" (acme/api#51)
         - Escrever os guias para integradores (ENG-44)
         Impedimentos
         - esperando o banco de staging → @dave
         Pedidos de apoio
         - Um review no PR da migração antes de sexta → @bob, @carol
         Posso enviar?
Você:    Pode.
Claude:  Enviada para 2026-10-28. Ela é publicada no canal do backend.
```

## Quando algo falha

| Situação | O que a skill faz |
| --- | --- |
| O servidor MCP não inicia (sem Node.js, ou o download pelo `npx` está bloqueado) | Usa a CLI `standcast`. Se ela não estiver instalada, explica como instalar e para. |
| Você não entrou, ou a sessão expirou | Mostra um link do GitHub e um código, espera você autorizar e segue. Com a CLI, pede para você rodar `standcast login` e para. |
| Mais de uma organização | Pergunta qual e tenta de novo com ela. |
| Uma sugestão já foi decidida | Avisa você e segue em frente. |
| A daily é inválida | Mostra os problemas, corrige com você sem mudar o sentido e pede uma nova confirmação. |
| O formulário de confirmação voltou mais rápido do que uma pessoa responderia, em geral porque o seu cliente não o mostrou | Nada foi enviado. Pergunta se você ainda quer enviar a daily e, quando houver impedimentos ou pedidos de apoio, quem deve resolver cada um. Só envia depois de uma nova confirmação explícita. |
| Qualquer outro erro | Mostra a mensagem. Veja [Solução de problemas](/pt-BR/troubleshooting). |
