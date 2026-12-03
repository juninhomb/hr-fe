# Dashboard financeiro — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reorganizar o Dashboard do admin em zonas Hoje / Financeiro (mês escolhido, com comparação) / Stock parado / Loja, servidas por um endpoint novo `GET /api/orders/dashboard/finance`.

**Architecture:** Serviço novo `financeService.js` no hr-be, com uma função por bloco (queries SQL em paralelo), exposto pelo `DashboardController.getFinance`. `/dashboard/stats` só muda de fuso. No hr-fe, os gráficos atuais passam para `dashboardCharts.tsx` e são reutilizados por um componente novo, `FinanceSection.tsx`. O `DashboardTab.tsx` fica só com o layout e a zona Hoje.

**Tech Stack:** hr-be: Express (CommonJS), `pg`. hr-fe: Next.js 16 (ler `AGENTS.md`), React client components, Tailwind, `lucide-react`, gráficos SVG próprios (sem bibliotecas novas).

**Spec:** `docs/superpowers/specs/2026-12-03-dashboard-financeiro-design.md`

## Global Constraints

- Receita = `status IN ('pago','expedido','enviado','entregue')`. Venda real = receita **e** `COALESCE(origin,'') <> 'troca'`.
- Trocas: entram em `revenue` e em `breakdown.exchanges`. Ficam fora de `orders`, `avg_ticket`, `by_origin`, `by_payment`, `top_products`, `top_customers` e `customers`. Contam como movimento no stock parado.
- Fuso: data/hora local de um pedido = `(o.created_at::timestamptz AT TIME ZONE 'Europe/Lisbon')`; hoje = `(now() AT TIME ZONE 'Europe/Lisbon')::date`. Isto funciona com qualquer `TimeZone` da sessão. A base local está em `Europe/Lisbon`; a produção pode não estar.
- Valores em € são números arredondados a 2 casas (somar em cêntimos ou em SQL `numeric`, nunca strings).
- Variante de um item: `COALESCE(oi.variant_id, (SELECT id FROM product_variants WHERE sku = oi.sku))`. Nunca `ON v.id = oi.variant_id OR v.sku = oi.sku`.
- Sem campos/migrations novos, sem bibliotecas novas, sem commits (o utilizador faz um commit único das duas funcionalidades no fim).
- Backend sem testes automáticos: validação por script contra a base local (scratchpad). Frontend: `npx tsc --noEmit -p .` sem erros novos (há 3 pré-existentes em `receipt-pdf`), e `npx eslint` limpo nos ficheiros tocados.

## Review Focus

1. Mês sem vendas → tudo a 0, `daily` com todos os dias a 0, variação "—" quando `previous.revenue === 0`; o ecrã mostra "Sem vendas neste mês".
2. Mês atual no dia 31 (ou 29–30) com o mês anterior mais curto → `previous.to` limitado ao último dia desse mês, sem erro de data.
3. Pedido às 23:30 UTC do último dia do mês (já dia 1 em Lisboa no verão) → conta no mês de Lisboa; validar com `PGOPTIONS='-c TimeZone=UTC'`.
4. `month` inválido (`2026-13`, `abc`, `2026-1`) ou futuro → 400 `{ error }`; sem `month` → mês atual.
5. Troca com `total_amount` negativo → `products + shipping − discounts + exchanges === revenue`; `orders` e `avg_ticket` não mudam.

---

### Task 1: Fuso de Lisboa no `/dashboard/stats` (hr-be)

**Files:**
- Modify: `src/services/dashboardService.js` (todas as ocorrências de `CURRENT_DATE` e de `created_at::date`)
- Validation: scratchpad `check-stats-tz.js`

**Interfaces:**
- Produces: resposta de `getStats()` com as mesmas chaves de hoje.

- [ ] **Step 1:** script que guarda a saída de `getStats()` atual (base local, TZ Lisboa) e corre outra vez com `PGOPTIONS='-c TimeZone=UTC'`. Também insere um pedido temporário pago às 23:30 UTC de ontem (00:30 hoje em Lisboa no verão / 23:30 ontem no inverno: escolher a hora que, em Lisboa, cai **hoje** e, em UTC, cai ontem) e verifica se entra em `revenue_today`. Apaga o pedido no fim. Correr com `TimeZone=UTC` → FAIL.
- [ ] **Step 2:** substituir `CURRENT_DATE` por hoje de Lisboa e `created_at` (em comparações/agrupamentos por dia) pela hora local de Lisboa (Global Constraints). A série de 14 dias usa `generate_series` sobre as datas de Lisboa.
- [ ] **Step 3:** script → PASS nos dois fusos; as chaves e os restantes valores são iguais aos guardados no Step 1 (com TZ Lisboa).

### Task 2: Endpoint `GET /api/orders/dashboard/finance` (hr-be)

**Files:**
- Create: `src/services/financeService.js`
- Modify: `src/controllers/dashboardController.js` (método `getFinance`)
- Modify: `src/routes/orderRoutes.js:30` (`router.get('/dashboard/finance', DashboardController.getFinance)` a seguir a `/dashboard/stats`)
- Validation: scratchpad `check-finance.js`

**Interfaces:**
- Produces: `FinanceService.getFinance(month?: string) -> Promise<Finance>`; lança `{ status: 400, message }` para mês inválido/futuro.
- Produces: JSON `Finance`:
  ```
  { month: 'AAAA-MM', is_current_month: bool, months_available: ['AAAA-MM', ...] (do mais recente para o mais antigo),
    summary:  { revenue, orders, avg_ticket, from: 'AAAA-MM-DD', to: 'AAAA-MM-DD' },
    previous: { revenue, orders, avg_ticket, from, to },
    breakdown: { products, shipping, discounts, exchanges, coupon_orders },
    by_payment: [{ method: string|null, orders, revenue }],
    by_origin:  [{ origin: string|null, orders, revenue }],
    customers:  { new: { count, revenue }, returning: { count, revenue } },
    daily:      [{ day: 'AAAA-MM-DD', revenue, orders }],
    top_products:  [{ name, qty_sold, revenue }]           (5),
    top_customers: [{ id, full_name, whatsapp_number, orders_count, total_spent }] (5),
    stale_stock: { total_units, total_value, items: [{ sku, name, color, size, stock_quantity, value, last_sold_at }] } (8) }
  ```
  `from`/`to` inclusivos. `summary.to` = hoje no mês atual, senão o último dia do mês. `daily` vai de `summary.from` a `summary.to`. `months_available` vai de `min(created_at)` em Lisboa até ao mês atual (pelo menos o mês atual).
- Controller: 400 → `res.status(400).json({ error })`; headers `Cache-Control: no-store` como em `CustomerController.list`.

- [ ] **Step 1:** `check-finance.js`. Insere fixtures temporárias num mês sem dados (por exemplo `2026-03`), num cliente temporário novo e num já existente, e apaga-as no fim (`finally`):
  - venda paga com cupão e portes;
  - venda `cancelado` (não conta);
  - venda `aguardando_pagamento` (não conta);
  - troca paga com `total_amount` negativo e `parent_order_id`;
  - venda paga às 23:30 UTC de `2026-03-31` → em Lisboa é `2026-04-01` (UTC+1 desde 29/03), por isso **não** pode contar em março;
  - mais um pedido pago em `2026-02` para `previous`.

  Asserts:
  - `summary.revenue` = soma das pagas de março, troca incluída; `orders` sem a troca; `avg_ticket` = receita das vendas reais a dividir por `orders`;
  - `breakdown` soma `=== revenue`; `coupon_orders`;
  - `previous` = fevereiro inteiro (mês passado → mês inteiro);
  - `daily` tem 31 entradas;
  - `by_origin`/`by_payment` sem `troca`;
  - `customers.new` conta o cliente temporário e `returning` o existente;
  - `top_products` usa a quantidade das vendas reais;
  - mês sem dados (`2026-01` se vazio) → tudo 0 e `daily` com 31 zeros;
  - `getFinance('2026-13')`, `('abc')` e mês futuro → 400; `getFinance()` → mês atual, com `summary.to` = hoje e `previous.to` limitado ao último dia do mês anterior;
  - `stale_stock`: uma variante temporária criada há 90 dias com stock e sem vendas aparece; depois de lhe juntar um item numa troca de há 10 dias, desaparece; `value = stock × base_price`.

  Correr com a TZ da base **e** com `PGOPTIONS='-c TimeZone=UTC'` → FAIL (o serviço não existe).
- [ ] **Step 2:** implementar `financeService.js`: parse/validação do mês, intervalos (mês atual: do dia 1 a hoje vs os mesmos dias do mês anterior, limitados ao seu último dia; mês passado: mês inteiro vs mês inteiro) e uma query por bloco em `Promise.all`.
- [ ] **Step 3:** controller e rota.
- [ ] **Step 4:** script → PASS nos dois fusos. `curl` autenticado não é possível nesta sessão: validar só o 401 sem token (`curl localhost:3001/api/orders/dashboard/finance` → 401). A receita de um mês real (`2026-05`) bate com `getOrderHistory({ month: '2026-05' })` somada com a regra de receita.

### Task 3: Extrair os gráficos para `dashboardCharts.tsx` (hr-fe, sem mudança visual)

**Files:**
- Create: `app/dashboard/_components/dashboardCharts.tsx` (`'use client'`)
- Modify: `app/dashboard/_components/DashboardTab.tsx` (remove `KpiCard`, `QuickStat`, `RevenueLineChart`, `TopProductsBars`, `OriginDonut`, `TopCustomersList`, `LowStockList` e `PendingList` e importa-os)

**Interfaces:**
- Produces: exports com os mesmos nomes e props de hoje. `TopCustomersList`, `LowStockList` e `PendingList` passam a ter tipos de props próprios, em vez de `DashboardStats[...]`. `RevenueLineChart` aceita `{ data: { dia: string; revenue: number; orders_count: number }[] }` (o Financeiro adapta `daily` para este formato).

- [ ] **Step 1:** mover os componentes sem alterar o JSX. `tsc` sem erros novos e `eslint` limpo nos dois ficheiros.

### Task 4: `FinanceSection` e novo layout (hr-fe)

**Files:**
- Create: `app/dashboard/_components/FinanceSection.tsx`
- Modify: `app/dashboard/_components/DashboardTab.tsx` (layout Hoje / Financeiro / Stock parado / Loja)

**Interfaces:**
- Consumes: `Finance` (Task 2) via `api.get('/dashboard/finance' + (month ? '?month=' + month : ''))`; componentes da Task 3.
- Produces: `export default function FinanceSection({ onNavigate }: { onNavigate: (tab: 'inventory' | 'sales' | 'customers') => void })`. É dona do mês escolhido, do loading e do erro. Também renderiza o bloco Stock parado, que vem na mesma resposta.

- [ ] **Step 1: FinanceSection**
  - **Seletor de mês:** `<select>` com `months_available`, rótulos `Dezembro 2026` (`pt-PT`, primeira letra maiúscula). Por omissão `undefined`, ou seja, o mês atual do servidor.
  - **KPIs:** 3 cards (Receita / Pedidos / Ticket médio) com a variação. `pct = (cur − prev) / prev`; ▲ verde se > 0, ▼ vermelho se < 0, "—" se `prev === 0`. Debaixo, "vs 1–3 nov." a partir de `previous.from/to`.
  - **Desdobramento:** `Produtos X € + Portes Y € − Descontos Z € (N com cupão)`. A linha `± Acertos de trocas` só aparece se `exchanges !== 0`.
  - **Restantes blocos:**
    - gráfico diário: `RevenueLineChart` com `daily` mapeado para `{dia, revenue, orders_count}`;
    - "Por pagamento" e "Por origem": lista com barras; rótulos `dinheiro` → Dinheiro, `mb_way_ou_transferencia` → MB Way / transferência, qualquer valor com `stripe` → Cartão (Stripe), vazio/null → Não indicado, outros tal como vêm;
    - novos vs recorrentes: contagens + % da receita;
    - `TopProductsBars` e `TopCustomersList`.
  - **Estados:**
    - a carregar: o skeleton do conteúdo anterior fica visível com opacidade;
    - erro: mensagem + botão "Tentar de novo";
    - `summary.revenue === 0 && summary.orders === 0` → "Sem vendas neste mês" no lugar dos gráficos (os KPIs continuam).
  - **Corridas:** uma resposta atrasada de um mês anterior não pode sobrepor-se. Usar a flag `cancelled` no `useEffect` com `[month, reloadKey]`.
  - **Stock parado:** "N unidades · X € a preço de venda", lista de até 8 (nome, cor/tamanho, stock, valor, "última venda dd/mm/aaaa" ou "nunca vendido") e "Ver Inventário →" (`onNavigate('inventory')`). Se não houver itens: "Nada parado há mais de 60 dias".
- [ ] **Step 2: DashboardTab**
  - **Zona Hoje:** 4 cards — Faturado hoje (subtítulo "N pedidos concluídos · 7 dias: X €"), Pendentes, A enviar, Stock crítico; listas Pendentes recentes + Stock crítico.
  - **Depois:** `<FinanceSection onNavigate={go} />`.
  - **Linha "Loja"** compacta: Total clientes, Stock total, Valor em stock (preço de venda), Em destaque, Ocultos. Mantêm os cliques atuais.
  - **Removidos do topo:** Receita mensal, gráfico de 14 dias, Vendas por origem, Produtos mais vendidos e Top clientes de sempre (agora estão no Financeiro).
  - **Responsivo:** uma coluna abaixo de `md`.
- [ ] **Step 3:** `tsc` sem erros novos; `eslint` limpo em `DashboardTab.tsx`, `FinanceSection.tsx` e `dashboardCharts.tsx`; `npm run dev` compila sem erros no log; o utilizador testa no browser: mês atual, mês passado, mês sem vendas, troca de mês rápida, ecrã estreito.
