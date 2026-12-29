# Relatório de produção

O relatório de produção conta para vendas e suporte o que chegou à produção, à homologação ou a ambas no dia anterior, em linguagem simples e linhas curtas. O Standcast publica o relatório num canal do Slack ou num espaço do Google Chat escolhido para cada time, em geral o de vendas ou o de suporte. Ele lista novidades e correções, sem nome de ninguém.

O texto é escrito pelo DeepSeek para quem não lê código. A chave do DeepSeek é obrigatória. Sem ela, ou com uma chave rejeitada, o relatório não é enviado e o painel mostra o motivo. O Standcast confere a cada minuto: se a primeira conferência depois que a chave é salva acontece até duas horas depois do horário do relatório, ela envia o relatório do dia. Senão, não há relatório nesse dia, e o próximo não compensa a falta.

## O que conta como produção

Cada time tem uma ou mais branches de produção, `main` por padrão. Quando um push chega a uma delas, o Standcast registra os pull requests por trás dele, em geral em segundos. A hora desse registro decide em qual relatório o pull request entra. O relatório não a mostra.

- Só entram os pushes que chegarem depois de você ligar o relatório. Nada de antes é reportado.
- Liste todas as branches pelas quais os seus repositórios entram no ar, por exemplo `main, master`. Cada nome conta como produção em todos os repositórios.
- Um pull request que chega a mais de uma branch de produção só aparece na primeira vez. O Standcast guarda o registro dele por 90 dias.
- As branches de produção são sempre registradas, mesmo quando o relatório cobre só homologação. Quando o relatório cobre homologação, os pushes na branch de homologação são registrados do mesmo jeito.
- Uma branch só é registrada a partir do momento em que você salva um relatório que a usa. Quando o relatório de outro time já registra essa branch, os pushes dela nos dias que este relatório cobre entram.
- Um pull request que já chegou à produção, nos dias que este relatório cobre ou antes deles, não aparece em homologação. Isso inclui o merge da `main` de volta na branch de homologação.
- Um pull request mergeado na `dev` não aparece no relatório até chegar a uma branch que o relatório cobre.
- O relatório diário cobre o dia anterior, no fuso do time. Depois de dias sem expediente, ele começa no último dia útil: na segunda, cobre de sexta a domingo. O semanal cobre os sete dias anteriores. O que chega a uma branch no próprio dia do relatório entra no seguinte.
- Uma troca de frequência, dia da semana, horário ou `workdays` pode deixar dias entre o último relatório e o primeiro depois da troca. Esses dias não são reportados. Por exemplo, ao trocar de semanal para diário, são os dias entre o último relatório semanal e o dia útil anterior. Quando você remove um ambiente, o que chegou a ele desde o último relatório não é reportado.
- Só entram pull requests de membros do time. Times do GitHub contam. Quando o Standcast não consegue ler um time do GitHub por inteiro (não foi encontrado ou é grande demais), o relatório usa os membros que conseguiu ler, e as Configurações mostram esse time.
- Reverts feitos por pessoas de fora do time, como quem está de plantão, também contam: o item do time que eles revertem sai do relatório, ou vai para **Retirado do ar** quando já foi reportado. Os outros pull requests dessas pessoas não entram.
- Quando nada novo chegou aos ambientes que o relatório cobre, nada é publicado.
- Um relatório que falha, por exemplo porque o GitHub ou o Linear está fora do ar, é tentado de novo 5 minutos e 90 minutos depois do horário dele. Se ainda assim falhar, esses dias não são reportados: o próximo relatório não volta a eles. O relatório aparece nas últimas entregas com falha em **Configuração → Geral**.

## 1. Configure a chave do DeepSeek

Um admin da organização faz isso uma vez. No [app web](/pt-BR/admin/web-app), abra **Configuração → Reports** (`/orgs/<id>/settings/reports`).

1. Crie uma chave de API na sua conta do DeepSeek.
2. Cole a chave no campo e escolha o modelo. O padrão é `deepseek-chat`.
3. Salve.

A chave é só de escrita. O painel mostra os últimos quatro caracteres. Se o DeepSeek rejeitar a chave com um 401, o painel avisa e o relatório não é enviado até você trocá-la. Os dias sem relatório não são reportados depois.

Com a chave configurada, o Standcast envia ao DeepSeek o título e a descrição de cada pull request e o título e a descrição do card do Linear ligado a ele. Depois, envia os itens reescritos mais uma vez, para juntar os que tratam do mesmo assunto. O corpo original dos pull requests e a descrição dos cards nunca são guardados. Os itens reescritos ficam guardados por 90 dias.

## 2. Configure o relatório de um time

Admins da organização e gerentes do time configuram o relatório de cada time na mesma aba.

| Opção | O que faz |
| --- | --- |
| Ligado ou desligado | Liga o relatório do time. |
| Canal | O canal do Slack ou espaço do Google Chat que recebe o relatório. Usa o `chat.provider` do time no `standcast.yml`. |
| Frequência | Diário ou Semanal. O diário é publicado nos `workdays` do time no `standcast.yml`, de segunda a sexta por padrão. O semanal é publicado no dia da semana escolhido. |
| Dia da semana | O dia em que o relatório semanal é publicado. Aparece só no semanal. |
| Horário | A hora do dia, no fuso do time. |
| Ambientes | Produção, Homologação ou Homologação e produção. |
| Branches de produção | As branches que significam "em produção", separadas por vírgula. Padrão `main`. O campo sempre aparece e precisa de ao menos uma. Com só a homologação escolhida, elas ainda servem para deixar de fora pull requests que já estão em produção. Só contam os pushes em produção que o Standcast registrou: um pull request que chegou à produção antes de o registro começar ainda pode aparecer num relatório de homologação quando a produção é mesclada depois na homologação. |
| Branch de homologação | A branch que significa "em homologação". Aparece quando a homologação está incluída. Não tem padrão e é obrigatória. Com os dois ambientes, precisa ser diferente de todas as branches de produção. |

Ao salvar, o Standcast confere o canal e avisa quando não consegue publicar nele:

- Slack: adicione o bot do Standcast ao canal.
- Google Chat: o espaço precisa estar vinculado à sua organização. Veja [Google Chat](/pt-BR/admin/google-chat).

Quando a verificação não consegue rodar, as configurações são salvas mesmo assim e a página avisa.

Um time removido do `standcast.yml` mantém as configurações, mas o relatório dele para.

## Como o relatório fica

O relatório é uma lista curta por ambiente, com a produção primeiro. Este é um exemplo:

```
Produção e homologação · Pagamentos · 21/12/2026

Em produção
• Impressão: aviso na tela quando falha, reimpressão de um item só
• Recibos: cada loja pode imprimir o próprio CNPJ
• Caixa: não trava mais com internet lenta

Em homologação
• Estoque: ver e transferir produtos entre lojas
```

O título diz "Em produção", "Em homologação" ou "Produção e homologação", seguido do dia, ou do primeiro e do último dia, que o relatório cobre. Um ambiente sem itens fica de fora. Quando os dois estão escolhidos mas só um tem itens, o título nomeia esse.

Todos os itens entram no relatório. Itens do mesmo assunto dividem uma linha, até quatro por linha, e as linhas que o cliente mais percebe vêm primeiro. O texto sai no idioma do time. Não há links nem respostas na thread.

**Retirado do ar** é uma lista à parte, só em produção. Ela aparece só quando algo já reportado foi revertido.

- Pull requests de promoção, em que a branch de um ambiente é mesclada no próximo (por exemplo `dev` na `main`), ficam de fora. Eles são detectados pela estrutura: um pull request cuja branch de origem é a base de outro pull request no mesmo relatório e no mesmo repositório. O nome da branch não importa, e um pull request vindo de um fork nunca é tratado como promoção.
- Pull requests viram um item só pelo card do Linear primeiro, depois pela chave do chamado na branch ou no título, depois pelo mesmo título. Ano e mês no nome da branch, como em `deploy-2026-12` ou `deploy-2026-12-10`, não são chave de chamado.
- O revert de algo já reportado vai em **Retirado do ar**.
- Uma funcionalidade e o revert dela no mesmo relatório somem os dois, a não ser que o próprio revert tenha sido revertido. Uma funcionalidade revertida no dia do relatório, antes de ele ser escrito, também fica de fora.
- Um revert em homologação tira o item revertido quando os dois estão no mesmo relatório. Ele nunca aparece em **Retirado do ar**.
- Um relatório longo continua em mais mensagens.

## O que fica de fora

- Mudanças internas: títulos que começam com `chore`, `ci`, `build`, `test`, `docs`, `style` ou `refactor`, pull requests de bots e itens que o modelo classifica como internos.
- Identificadores de clientes. O modelo é instruído a não incluir nomes de clientes, nomes de pessoas, usernames nem IDs de conta. O Standcast também remove do texto e-mails, sequências de 8 ou mais dígitos com separadores (telefones, números de conta; datas ISO são mantidas) e @menções.
- Nome ou login de qualquer pessoa, e qualquer contagem por pessoa.

## Se o DeepSeek falhar

Cada item é escrito separadamente, com 3 tentativas. Nenhum item é enviado com o título original.

- Se o DeepSeek não consegue escrever um item, porque a resposta não pode ser lida ou porque ele recusa o texto desse item, o relatório sai sem ele. As últimas entregas com falha em **Configuração → Geral** mostram o item, com o código do erro e o pull request.
- Se o DeepSeek não consegue juntar os itens em linhas, ou deixa algum de fora, esses itens entram no relatório com uma linha própria.
- Se o DeepSeek falha de qualquer outro jeito enquanto escreve os itens (não responde a tempo, está fora do ar, está sem saldo ou limita as requisições), ou se nenhum item pôde ser escrito, o relatório não é enviado e é tentado de novo. O painel mostra o código do erro e o pull request que ele estava escrevendo.

## Dica: uma seção "Para o cliente"

Adicione ao template de pull request uma seção, por exemplo "Para o cliente", em que o autor diz em uma ou duas frases o que muda para o cliente. O modelo trabalha só com o que o pull request e o card dizem, então o relatório melhora quando esse texto existe.
