# Requisitos do Vitalis

Requisitos funcionais (RF) e não funcionais (RNF) do Sistema de Gestão Farmacêutica Integrado, por tópico. A coluna "Parte" indica o integrante responsável.

Prioridade: E = essencial, I = importante, D = desejável.

## Registro de vendas

| ID         | Descrição                                                                                                                                                                                                                 | Prior. | Parte           |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | --------------- |
| RF-VEN-01  | Permitir buscar produtos por nome, princípio ativo ou código de barras.                                                                                                                                                   | E      | 1, 2            |
| RF-VEN-02  | Registrar os itens da venda pela leitura do código de barras ou pela digitação do código, com quantidade, preço unitário e subtotal.                                                                                      | E      | 1, 2            |
| RF-VEN-03  | Sugerir automaticamente o lote de validade mais próxima (FEFO) e impedir a venda de lote vencido.                                                                                                                         | E      | 1, 2            |
| RF-VEN-04  | Exigir os dados da receita (número, prescritor, CRM/UF, data, nome, idade e sexo do paciente) quando a venda incluir antimicrobiano ou medicamento controlado, sem permitir finalizar a venda enquanto faltar algum dado. | E      | 1, 2            |
| RF-VEN-05  | Bloquear a venda de antimicrobiano quando a receita tiver mais de 10 dias de emissão.                                                                                                                                     | E      | 1, 2            |
| RF-VEN-06  | Registrar a forma de pagamento: dinheiro, cartão, Pix ou convênio.                                                                                                                                                        | E      | 1, 2            |
| RF-VEN-07  | Ao finalizar a venda, baixar do estoque a quantidade vendida no lote correspondente.                                                                                                                                      | E      | 1               |
| RF-VEN-08  | Emitir o documento fiscal eletrônico da venda.                                                                                                                                                                            | E      | 1, 2 (simulado) |
| RF-VEN-09  | Permitir cancelar uma venda ou um item, devolvendo a quantidade ao lote de origem e registrando o motivo e o responsável.                                                                                                 | I      | 1, 2            |
| RF-VEN-10  | Registrar o operador responsável por cada venda.                                                                                                                                                                          | I      | 1               |
| RNF-VEN-01 | A finalização da venda, incluindo a baixa no estoque, deve ser concluída em até 3 segundos.                                                                                                                               | I      | 1               |
| RNF-VEN-02 | O sistema deve funcionar com leitores de código de barras comuns, que se comportam como teclado.                                                                                                                          | E      | 2               |
| RNF-VEN-03 | Se a conexão com a internet cair, o caixa deve continuar registrando vendas e enviar os dados assim que a conexão voltar.                                                                                                 | I      | fora do escopo  |

## Atendimento ao cliente

| ID         | Descrição                                                                                                                             | Prior. | Parte           |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------ | --------------- |
| RF-ATD-01  | Cadastrar clientes com nome, CPF e telefone, registrando o consentimento para o uso dos dados.                                        | E      | 3, 4            |
| RF-ATD-02  | Identificar o cliente na venda pelo CPF ou pelo nome.                                                                                 | E      | 3, 2            |
| RF-ATD-03  | Consultar o histórico de compras do cliente.                                                                                          | I      | 3, 4            |
| RF-ATD-04  | Cadastrar convênios com suas regras de desconto e a forma de cobrança da empresa conveniada.                                          | E      | 3, 4            |
| RF-ATD-05  | Aplicar automaticamente o desconto do convênio quando o cliente identificado for conveniado, mostrando o valor do desconto e o total. | E      | 3, 2            |
| RF-ATD-06  | Consultar a disponibilidade de um produto em estoque e sugerir outros produtos com o mesmo princípio ativo.                           | I      | 3, 4            |
| RF-ATD-07  | Registrar as dispensações do Farmácia Popular, exigindo o CPF do cliente e os dados da receita.                                       | I      | 3, 4 (simulado) |
| RF-ATD-08  | Atender aos pedidos do cliente de acesso, correção ou exclusão dos seus dados pessoais.                                               | E      | 3, 4            |
| RNF-ATD-01 | O CPF deve aparecer mascarado nas telas (por exemplo, ***.412.886-**), exibindo o número completo só para perfis autorizados.         | E      | 3               |
| RNF-ATD-02 | A busca de um cliente pelo CPF ou pelo nome deve retornar o resultado em até 2 segundos.                                              | I      | 3               |

## Estoque com controle

| ID         | Descrição                                                                                                                                                     | Prior. | Parte            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ---------------- |
| RF-EST-01  | Registrar a entrada de mercadorias a partir do arquivo XML da nota fiscal eletrônica do fornecedor, com lote, validade e quantidade de cada item.             | E      | 5, 6             |
| RF-EST-02  | Manter o saldo de cada produto separado por lote, com a respectiva validade.                                                                                  | E      | 5, 6             |
| RF-EST-03  | Classificar os produtos (genérico, referência, antimicrobiano ou controlado, com a lista da Portaria SVS/MS nº 344/1998).                                     | E      | 5, 6             |
| RF-EST-04  | Alertar sobre lotes que vencem em até 60 dias e produtos abaixo do estoque mínimo.                                                                            | E      | 5, 6             |
| RF-EST-05  | Registrar perdas (vencimento, avaria ou furto) com motivo e responsável, baixando a quantidade do lote.                                                       | I      | 5, 6             |
| RF-EST-06  | Permitir a realização de inventário e o ajuste das diferenças encontradas, com registro do responsável.                                                       | I      | 5, 6             |
| RF-EST-07  | Escriturar automaticamente no livro de movimentações as entradas, saídas e perdas de controlados e antimicrobianos, incluindo as saídas geradas pelas vendas. | E      | 5, 6             |
| RF-EST-08  | Verificar os registros de controlados antes do envio e marcar como inconsistentes os que tiverem dados obrigatórios ausentes ou lote diferente do estoque.    | E      | 5, 6             |
| RF-EST-09  | Gerar o arquivo do período e transmiti-lo ao SNGPC, guardando o número do protocolo de recebimento.                                                           | E      | 5, 6 (simulado)  |
| RNF-EST-01 | O arquivo enviado ao SNGPC deve seguir o padrão de transmissão definido pela Anvisa.                                                                          | E      | 5 (simplificado) |
| RNF-EST-02 | Os registros de movimentação de controlados não podem ser apagados; correções devem ser feitas por um novo registro, mantendo o histórico.                    | E      | 5                |
| RNF-EST-03 | O saldo por lote deve ser atualizado imediatamente após cada venda, entrada ou perda.                                                                         | E      | base, 1, 5       |

## Módulo financeiro

| ID         | Descrição                                                                                                                                     | Prior. | Parte   |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------- |
| RF-FIN-01  | Registrar contas a pagar com credor, origem, vencimento, valor e forma de pagamento.                                                          | E      | 7, 8    |
| RF-FIN-02  | Gerar automaticamente a conta a pagar ao registrar a entrada de uma nota fiscal de compra, usando os vencimentos informados na nota.          | E      | 7       |
| RF-FIN-03  | Registrar contas a receber com pagador, origem, vencimento e valor.                                                                           | E      | 7, 8    |
| RF-FIN-04  | Gerar automaticamente a conta a receber nas vendas no cartão, conforme o prazo da operadora, e nas vendas por convênio, na fatura do período. | E      | 7       |
| RF-FIN-05  | Registrar a baixa de pagamentos e recebimentos, atualizando o saldo em caixa.                                                                 | E      | 7, 8    |
| RF-FIN-06  | Destacar as contas vencidas e as que vencem nos próximos dias.                                                                                | I      | 7, 8    |
| RF-FIN-07  | Exibir o fluxo de caixa projetado por semana, com as entradas e saídas previstas.                                                             | I      | 7, 8    |
| RF-FIN-08  | Registrar a abertura e o fechamento do caixa diário, com o total por forma de pagamento.                                                      | I      | 7, 8    |
| RNF-FIN-01 | Os valores devem ser armazenados em reais com duas casas decimais, sem erros de arredondamento acumulados.                                    | E      | base, 7 |
| RNF-FIN-02 | Lançamentos gerados automaticamente não podem ser apagados, apenas estornados, mantendo a ligação com a venda ou a nota fiscal de origem.     | E      | 7, 8    |
| RNF-FIN-03 | Os indicadores financeiros do painel devem refletir os lançamentos assim que forem registrados.                                               | I      | 7, 8    |

## Painel

| ID         | Descrição                                                                                                                                                                           | Prior. | Parte |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ----- |
| RF-PAI-01  | Exibir os indicadores do dia: total vendido, ticket médio, lotes que vencem em até 60 dias e contas a pagar na semana.                                                              | E      | 1, 2  |
| RF-PAI-02  | Exibir o gráfico de vendas dos últimos 7 e dos últimos 30 dias.                                                                                                                     | I      | 1, 2  |
| RF-PAI-03  | Exibir um quadro de pendências com inconsistências do SNGPC, produtos abaixo do mínimo, lotes perto do vencimento e contas em atraso, cada uma com link para a tela correspondente. | E      | 1, 2  |
| RF-PAI-04  | Mostrar a cada perfil apenas os indicadores e pendências que ele pode acessar.                                                                                                      | E      | 1, 2  |
| RNF-PAI-01 | O painel deve carregar em até 3 segundos com os dados de exemplo.                                                                                                                   | I      | 1     |

## Reposição

| ID         | Descrição                                                                                                                               | Prior. | Parte |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------ | ----- |
| RF-REP-01  | Calcular, para cada produto, o giro médio diário dos últimos 30 dias, a partir das vendas finalizadas.                                  | E      | 5, 6  |
| RF-REP-02  | Calcular os dias de cobertura do estoque, considerando só os lotes que ainda não terão vencido durante esse período.                    | E      | 5, 6  |
| RF-REP-03  | Sugerir a quantidade a comprar com base no giro, no prazo de entrega do fornecedor e em dias de segurança configuráveis.                | E      | 5, 6  |
| RF-REP-04  | Sugerir o fornecedor: o último que vendeu o produto, segundo as NF-e de entrada.                                                        | I      | 5, 6  |
| RF-REP-05  | Permitir ajustar quantidades, selecionar itens e gerar pedidos de compra agrupados por fornecedor.                                      | E      | 5, 6  |
| RF-REP-06  | Lançar o valor estimado de cada pedido como previsão em contas a pagar e cancelar essa previsão quando a NF-e do pedido for registrada. | E      | 5, 6  |
| RF-REP-07  | Consultar os pedidos gerados, com situação (aberto, recebido, cancelado) e itens.                                                       | I      | 5, 6  |
| RNF-REP-01 | Uma previsão cancelada não é apagada; é estornada, mantendo o histórico.                                                                | E      | 5     |

## Relatórios

| ID         | Descrição                                                                                                                                 | Prior. | Parte |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------ | ----- |
| RF-REL-01  | Relatório de vendas por categoria de produto em um período.                                                                               | E      | 7, 8  |
| RF-REL-02  | Curva ABC dos produtos por faturamento em um período.                                                                                     | E      | 7, 8  |
| RF-REL-03  | Perdas por vencimento por mês, pelo valor de custo.                                                                                       | E      | 7, 8  |
| RF-REL-04  | Demonstrativo de resultado simplificado do período: receita bruta, descontos, custo das mercadorias vendidas, despesas pagas e resultado. | E      | 7, 8  |
| RF-REL-05  | Filtrar todos os relatórios por período e exportá-los em CSV.                                                                             | I      | 7, 8  |
| RNF-REL-01 | Cada relatório deve ser gerado em até 5 segundos com os dados de exemplo.                                                                 | I      | 7     |
| RNF-REL-02 | O demonstrativo de resultado é visível só para os perfis financeiro e administrador.                                                      | E      | 7, 8  |

## Administração

| ID         | Descrição                                                                                                                                                                            | Prior. | Parte |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ | ----- |
| RF-ADM-01  | Consultar o registro de auditoria com filtros por usuário, período, ação e entidade.                                                                                                 | E      | 3, 4  |
| RF-ADM-02  | Cadastrar usuários, definir o perfil, desativar e redefinir a senha. Um usuário não pode desativar a si mesmo, e deve existir sempre ao menos um administrador ativo.                | E      | 3, 4  |
| RF-ADM-03  | Gerar o backup automaticamente uma vez por dia, no horário configurado, numa pasta configurável que pode ficar fora da máquina do banco, como um disco externo ou uma pasta de rede. | E      | 3, 4  |
| RF-ADM-04  | Listar os backups gerados, com data, tamanho e situação, e permitir gerar um backup na hora.                                                                                         | I      | 3, 4  |
| RNF-ADM-01 | Só o perfil administrador acessa as telas de administração.                                                                                                                          | E      | 3, 4  |
| RNF-ADM-02 | O sistema mantém os N backups mais recentes, com N configurável, e apaga os mais antigos.                                                                                            | I      | 3     |

## Gerais

| ID         | Descrição                                                                                                                                                | Prior. | Parte                       |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | --------------------------- |
| RNF-GER-01 | Cada usuário deve acessar o sistema com login e senha próprios, com permissões definidas por perfil (por exemplo, farmacêutico, atendente e financeiro). | E      | base, 3, 4                  |
| RNF-GER-02 | O tratamento de dados pessoais deve seguir a LGPD, com acesso restrito e proteção adicional aos dados de saúde.                                          | E      | base, 3                     |
| RNF-GER-03 | O sistema deve registrar quem fez cada operação e quando, para fins de auditoria.                                                                        | E      | base, todos; consulta: 3, 4 |
| RNF-GER-04 | Deve ser feita cópia de segurança automática dos dados ao menos uma vez por dia, guardada fora da loja.                                                  | E      | 3, 4                        |
| RNF-GER-05 | O sistema deve estar disponível durante todo o horário de funcionamento da drogaria.                                                                     | I      | não verificável             |
| RNF-GER-06 | O sistema deve funcionar em navegador web atual, com interface em português.                                                                             | I      | base                        |
| RNF-GER-07 | Um novo atendente deve conseguir registrar uma venda simples após um treinamento de até uma hora.                                                        | D      | não verificável             |

## Itens simulados ou fora do escopo

| Item                                          | Tratamento                                                                                                                       |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| RF-VEN-08 — documento fiscal                  | Simulado: chave fictícia e cupom em tela, sem integração com a SEFAZ                                                             |
| RF-EST-09 e RNF-EST-01 — transmissão ao SNGPC | Simulado: XML com estrutura simplificada e protocolo fictício, sem envio à Anvisa                                                |
| RF-ATD-07 — Farmácia Popular                  | Simulado: autorização fictícia, sem integração com o Ministério da Saúde                                                         |
| RNF-VEN-03 — venda sem internet               | Fora do escopo: exigiria banco local no caixa e regras de contingência fiscal, e as vendas hoje validam lote e saldo no servidor |
| RNF-GER-05 e RNF-GER-07                       | Não verificáveis nesta etapa                                                                                                     |
