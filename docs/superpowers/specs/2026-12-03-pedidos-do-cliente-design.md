# Pedidos do cliente (consulta) — design curto

**Data:** 2026-12-03 · **Repos:** hrstore-backend, hrstore-frontend

## Porquê
No separador **Clientes** do painel, a responsável quer consultar todos os pedidos de uma pessoa. A funcionalidade é **só de consulta**: não tem ações sobre os pedidos.

## Objetivos / não-objetivos
- Ver o histórico **completo** de um cliente (sem o limite de 200 nem a organização por mês de Vendas).
- Resumo rápido: nº de pedidos, total gasto e data do último pedido.
- **Não** inclui ações (expedir, troca, editar). Para isso continua a existir Vendas.
- **Não** junta os pedidos de registos diferentes da mesma pessoa (os casos com dois números ficam separados, como foi decidido na revisão de clientes).

## Abordagens consideradas
- **A — item "Ver pedidos" no menu ⋯ da linha, que abre uma janela própria (escolhida).** Fica separada da edição e chega-se lá com um clique.
- B — secção dentro de "Editar cliente": mistura consulta com formulário e torna a janela ainda mais comprida.
- C — ligação para Vendas filtrada: Vendas está organizada por mês e obriga a sair de Clientes.

## Desenho
**Backend** — `GET /api/orders/customers/:whatsapp/orders` (atrás do `authMiddleware`, como as outras rotas de clientes).
- Normaliza o número com `canonicalWhatsappNumber`; devolve 404 se o cliente não existir.
- Devolve todos os pedidos do cliente, do mais recente para o mais antigo. Cada pedido tem `id`, `created_at`, `origin`, `status`, `payment_method`, `total_amount`, `is_delivery` e os itens (`sku` e quantidade).
- Devolve também o resumo calculado no servidor:
  - `orders_count`: todos os pedidos;
  - `total_spent`: só pedidos pagos, expedidos, enviados ou entregues. Os cancelados e os que estão por pagar não contam, tal como na "Receita" de Vendas;
  - `last_order_at`: data do último pedido.

**Frontend** — `CustomersTab.tsx`
- Novo item **"Ver pedidos"** no menu ⋯, que abre a janela `CustomerOrdersModal`. Clicar no número da coluna "Pedidos" abre a mesma janela.
- Cabeçalho com o nome e o número do cliente, e uma linha de resumo: `11 pedidos · 412,30 € gastos · último a 18/08/2026`.
- Tabela com as colunas: Nº · Data · Origem · Estado (com as mesmas cores de Vendas) · Itens ("3 itens", com os SKUs a aparecer ao passar o rato) · Total.
- Estados da janela: a carregar, erro e "Este cliente ainda não tem pedidos".

## Decisões minhas (podes corrigir)
- O endpoint fica no router de encomendas, junto das outras rotas `/customers`.
- O "total gasto" segue a regra da Receita de Vendas, e não a coluna `total_orders`, que só conta pedidos pagos.
- A janela não tem paginação. O cliente com mais pedidos tem hoje 17, por isso a lista é sempre curta.
- Sem testes automáticos no backend, porque o projeto não os tem. A validação faz-se com um script contra a base real e um pedido HTTPS autenticado, como na correção do filtro de meses.
