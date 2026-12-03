# Dashboard financeiro — design

**Data:** 2026-12-03 · **Repos:** hrstore-backend (`hr-be`), hrstore-frontend (`hr-fe`)

## Porquê
O separador **Dashboard** do admin mostra o faturamento, mas sem termo de comparação e sem dizer de onde vem o dinheiro. A responsável quer perceber, mês a mês, como está a loja financeiramente e o que fazer a seguir (por exemplo, o que pôr em Saldos). O dashboard atual também mistura a operação do dia com números do mês, e alguns blocos ("Produtos mais vendidos", "Vendas por origem") somam desde sempre sem o dizer.

## Objetivos
- Ver qualquer mês (por omissão o atual) com comparação face ao mês anterior.
- Mostrar para onde foi a receita: produtos, portes e descontos.
- Mostrar a receita por método de pagamento, para conferir com a Stripe e com o dinheiro em caixa.
- Mostrar clientes novos vs recorrentes.
- Mostrar o stock parado, para decidir o que pôr em Saldos.
- Reorganizar o layout em duas zonas: **Hoje** (operação) e **Financeiro** (mês escolhido).
- Usar a hora de Lisboa nas datas do dashboard, incluindo nas que já existem.

## Não-objetivos
- Preço de custo, lucro ou margem. **Não se cria nenhum campo novo** (decisão do utilizador, 2026-12-03).
- Exportar (CSV, PDF) e relatórios por email.
- Indicadores de cancelamentos ou trocas.

## Anti-objetivos (falharia mesmo que funcionasse)
- A receita de um mês no Dashboard ser diferente da receita do mesmo mês em Vendas.
- Um número parecer dinheiro em caixa quando não é: o stock está sempre a **preço de venda** e tem de o dizer.
- A zona Hoje ficar mais lenta ou deixar de funcionar por causa da zona Financeiro.

## Abordagens consideradas
- **A — endpoint novo só para o Financeiro (escolhida pelo utilizador).** `GET /api/orders/dashboard/finance?month=AAAA-MM`; a zona Hoje continua com `/dashboard/stats`. Mudar de mês só recarrega o Financeiro, e o código antigo fica quase intocado.
- B — `?month=` no `/dashboard/stats` atual: mistura "hoje" com o mês, recalcula tudo a cada mudança e torna o ficheiro maior.
- C — calcular no browser a partir dos pedidos de Vendas: não tem dados para o stock parado nem para os clientes novos, e espalha regras de negócio pelo frontend.

## Regras (iguais em todo o lado)
- **Pedido que conta como receita:** `status IN ('pago','expedido','enviado','entregue')`, a mesma regra da coluna "Pedidos" em Clientes e da "Receita" de Vendas.
- **Mês:** de `AAAA-MM-01 00:00` a `+1 mês`, no fuso `Europe/Lisbon`, com a mesma expressão SQL de `orderService.getOrderHistory({ month })`.
- **Trocas** (`origin = 'troca'`, com `parent_order_id`; o `total_amount` é só a diferença de preço e pode ser 0 ou negativo). Regra decidida pelo utilizador a 2026-12-03:
  - **entram** na receita (para bater com Vendas) e aparecem no desdobramento numa linha própria, "Acertos de trocas";
  - **não entram** no nº de pedidos, no ticket médio, em "Por origem", em "Por pagamento", em "Top produtos", em "Top clientes" nem na divisão novos vs recorrentes. Aqui contam só as vendas reais (`origin <> 'troca'` ou nula);
  - **contam como movimento** no stock parado: um produto que saiu numa troca não está parado. Não se lê `returned_items`.
- **Composição do total de um pedido:** `total_amount = produtos − discount_amount + shipping_fee` (confirmado em `publicService.js`). Portanto produtos = `total_amount − shipping_fee + discount_amount`, com nulos tratados como 0.

## Desenho

### Backend — `GET /api/orders/dashboard/finance?month=AAAA-MM`
Fica atrás do `authMiddleware`, como `/dashboard/stats`. Sem `month` usa o mês atual de Lisboa; com um `month` inválido devolve 400. Os valores em € são números com 2 casas.

Resposta:
- `month`: `"AAAA-MM"`, mais `is_current_month`.
- `months_available`: lista de `"AAAA-MM"` do mês do primeiro pedido até ao atual, para o seletor.
- `summary` e `previous`, cada um com `{ revenue, orders, avg_ticket }`:
  - `revenue` inclui as trocas;
  - `orders` não inclui as trocas;
  - `avg_ticket` é a receita das vendas sem trocas a dividir por `orders`, ou 0 se não houver pedidos.
  - **Comparação:** se for o mês atual, compara do dia 1 até hoje com os mesmos dias do mês anterior (por exemplo, de 1 a 3 de dezembro contra de 1 a 3 de novembro), limitado ao último dia desse mês. Se for um mês passado, compara mês inteiro com mês inteiro. A resposta indica o período comparado (`previous.from`, `previous.to`) para o ecrã o poder mostrar.
- `breakdown`: `{ products, shipping, discounts, exchanges, coupon_orders }`:
  - `products`, `shipping` e `discounts` contam só as vendas sem trocas;
  - `exchanges` é a soma do `total_amount` das trocas (pode ser negativa);
  - `coupon_orders` é o nº de pedidos com `discount_amount > 0`;
  - tem de se verificar `products + shipping − discounts + exchanges = summary.revenue`.
- `by_payment`: `[{ method, orders, revenue }]`. O ecrã traduz os nomes: `dinheiro` → Dinheiro, `mb_way_ou_transferencia` → MB Way / transferência, `stripe` (e afins) → Cartão (Stripe). Vazio ou nulo → "Não indicado". Os valores desconhecidos aparecem tal como vêm.
- `by_origin`: `[{ origin, orders, revenue }]`, do mês.
- `customers`: `{ new: { count, revenue }, returning: { count, revenue } }`. **Novo** é quem fez o primeiro pedido que conta como receita (de sempre) dentro deste mês. Os pedidos sem cliente não entram nesta divisão.
- `daily`: `[{ day: "AAAA-MM-DD", revenue, orders }]`, com todos os dias do mês (0 nos dias sem vendas). No mês atual vai só até hoje.
- `top_products` (5, por quantidade, com a receita) e `top_customers` (5, por receita), ambos do mês.
- `stale_stock`, que **não depende do mês escolhido** porque é sempre "a partir de hoje":
  - variantes ativas, com produto ativo, `stock_quantity > 0`, criadas há mais de 60 dias e sem nenhuma venda que conte como receita (trocas incluídas) nos últimos 60 dias;
  - devolve `{ total_units, total_value, items: [{ sku, name, color, size, stock_quantity, value, last_sold_at|null }] }`, com os 8 itens de maior valor;
  - o valor é `stock_quantity × products.base_price`, **a preço de venda**.
- Para cruzar os itens com as variantes usa-se `oi.variant_id` e, quando não existir, `oi.sku`. Não se usa o `OR` de `_attachItems` e de `topProducts`, que pode contar uma linha a dobrar.

### Backend — `/dashboard/stats` (que já existe)
Só muda o fuso: "hoje", "7 dias", "mês atual" e a série de 14 dias passam a ser calculados em `Europe/Lisbon` em vez de `CURRENT_DATE` do servidor. Não se removem campos da resposta.

### Frontend — `DashboardTab.tsx`
Layout:
```
┌ HOJE ─────────────────────────────────────────────┐
│ Faturado hoje │ Pendentes │ A enviar │ Stock crítico│
└───────────────────────────────────────────────────┘
┌ FINANCEIRO ─────────────────── [ Dezembro 2026 ▾ ]┐
│ Receita ▲% │ Pedidos ▲% │ Ticket médio ▲%          │
│ "vs 1–3 nov" (período comparado)                   │
│ Produtos + Portes − Descontos ± Trocas (N c/ cupão) │
│ [Receita diária do mês]     │ Por pagamento        │
│ Novos vs recorrentes        │ Por origem           │
│ Produtos mais vendidos      │ Top clientes         │
└───────────────────────────────────────────────────┘
┌ STOCK PARADO (sem vendas há 60+ dias) ─────────────┐
│ 42 unidades · 1.380 € a preço de venda             │
│ lista dos 8 de maior valor · "Ver Inventário →"     │
└───────────────────────────────────────────────────┘
┌ LOJA (linha compacta) ─────────────────────────────┐
│ Clientes · Stock total · Valor em stock (preço de  │
│ venda) · Em destaque · Ocultos                     │
└───────────────────────────────────────────────────┘
```
- **Hoje** mantém os cards e os cliques atuais. "Pedidos concluídos hoje" junta-se a "Faturado hoje" como subtítulo.
- **Variações:** ▲ verde / ▼ vermelho com %; "—" quando o mês anterior é 0.
- O gráfico de 14 dias e os blocos que somavam desde sempre ("Produtos mais vendidos", "Vendas por origem", "Top clientes") passam para o Financeiro e ficam limitados ao mês escolhido.
- Os pendentes recentes e o stock crítico (listas) continuam onde estão hoje.
- A zona Financeiro tem estados próprios: a carregar, erro com "Tentar de novo", e mês sem vendas. Um erro no Financeiro não afeta a zona Hoje.
- Em ecrãs estreitos fica tudo numa coluna.

## Validação
- O backend não tem testes automáticos. A validação faz-se com um script contra a base local que compara cada número do endpoint com uma consulta SQL independente, incluindo um mês sem vendas e o mês atual com a comparação parcial.
- A receita do mês no Dashboard tem de ser igual à receita do mesmo mês em Vendas.
- Frontend: `tsc` sem erros novos, `eslint` limpo no ficheiro alterado e teste no browser feito pelo utilizador.

## Deixado ao construtor
- Os gráficos: reaproveitar os componentes de gráfico que já existem em `DashboardTab.tsx`, sem bibliotecas novas.
- A divisão do código no frontend (componentes no mesmo ficheiro ou em ficheiros novos em `_components/`).
- Os nomes internos e os índices SQL. Não deve ser preciso nenhum: há poucas centenas de pedidos por mês.
