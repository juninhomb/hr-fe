# Passagem: "Pedidos do cliente" (continuar no ambiente de desenvolvimento)

Este documento é para o agente que continua o trabalho localmente, no Mac do utilizador. O trabalho foi preparado no servidor de produção a 2026-12-03. O utilizador comunica em português (PT/BR); responde-lhe em português.

## 1. Estado

| Item | Estado |
|---|---|
| Design da funcionalidade | Escrito em `docs/superpowers/specs/2026-12-03-pedidos-do-cliente-design.md`. **Ainda falta a aprovação explícita do utilizador.** Confirma com ele antes de implementar. |
| Implementação | **Não começou.** Não há código da funcionalidade. |
| Correção do filtro de meses em Vendas | Feita e em produção. O utilizador vai fazer o commit e o push: `hrstore-backend` (`src/services/orderService.js`, `src/controllers/orderController.js`) e `hrstore-frontend` (`app/dashboard/_components/SalesTab.tsx`). Faz `git pull` antes de começar. |

Fluxo combinado com o utilizador: design aprovado → plano de implementação (skill `superpowers:writing-plans`) → implementação → validação → ele aprova o commit, o push e a publicação.

## 2. O que o utilizador quer

No painel admin da loja HR Store (`app.hrstorept.com`, separador **Clientes**), a responsável quer **consultar** todos os pedidos de um cliente. O utilizador escolheu uma **lista simples, só de consulta, sem ações**.

Também escolheu a **opção A**: um item novo **"Ver pedidos"** no menu ⋯ de cada linha da tabela de clientes, que abre uma janela própria. Clicar no número da coluna "Pedidos" abre a mesma janela.

```
┌ Pedidos — Karine Barboza · 351912123329 ─────────── ✕ ┐
│ 11 pedidos · 412,30 € gastos · último a 18/08/2026    │
│ #   Data        Origem    Estado     Itens       Total│
│ 812 18/08/2026  website   entregue   3 itens   49,90 €│
│ …                                                      │
└────────────────────────────────────────────────────────┘
```

Fora do âmbito:
- ações sobre os pedidos (para isso continua a existir Vendas);
- juntar pedidos de registos diferentes da mesma pessoa. Há 7 clientes com dois registos (números PT e BR, por exemplo), e o utilizador decidiu deixá-los separados.

## 3. Como implementar (o que já se sabe do código)

### Backend — `hrstore-backend` (Express, CommonJS, `pg`)
- **Rotas:** `src/routes/orderRoutes.js`, montado em `/api/orders`, com `router.use(authMiddleware)` (JWT de admin). As rotas de clientes estão por volta da linha 123, no bloco "rotas mais específicas primeiro". Acrescenta `router.get('/customers/:whatsapp/orders', CustomerController.orders)` **nesse bloco**, antes das rotas `/:id`, que ficam por último para não capturarem outras.
- **Controller:** `src/controllers/customerController.js`. Segue o padrão do `show`: lê `req.params.whatsapp`, usa `CustomerService.getCustomerByPhone(whatsapp)` (já normaliza com `canonicalWhatsappNumber`) e devolve 404 se não existir.
- **Serviço de pedidos:** `src/services/orderService.js`, exportado como instância (`module.exports = new OrderService()`). Reaproveita:
  - `queryOrdersJoinedCustomer(whereSql, params)`, uma função do módulo que tem alternativas para migrations antigas. Exemplo: `queryOrdersJoinedCustomer('WHERE o.customer_id = $1 ORDER BY o.created_at DESC', [id])`;
  - `this._attachItems(rows)`, que junta os itens numa só query. Cada item tem `sku`, `quantity`, `unit_price`, `product_name`, `color` e `size`.
  - Cria por exemplo `getOrdersByCustomerId(id)`. **Sem LIMIT**: o máximo hoje é 17 pedidos por cliente.
- **Resumo**, calculado no servidor:
  - `orders_count`: todos os pedidos;
  - `total_spent`: soma de `total_amount` só dos pedidos com estado `pago`, `expedido`, `enviado` ou `entregue`, a mesma regra da "Receita" em Vendas;
  - `last_order_at`: data do último pedido.
- **Resposta proposta:** `{ customer: { id, full_name, whatsapp_number }, summary: { orders_count, total_spent, last_order_at }, orders: [...] }`.
- **Atenção:** `getCustomerByPhone` redefine `total_orders` para contar só pedidos pagos. Não uses esse campo para o resumo.
- **Testes:** o backend não tem testes automáticos (`npm test` só dá erro). Valida com um script contra a base local e um pedido HTTP com um JWT de admin.

### Frontend — `hrstore-frontend` (Next.js; lê primeiro o `AGENTS.md`: a versão do Next tem alterações incompatíveis)
- **Ficheiro:** `app/dashboard/_components/CustomersTab.tsx`, com cerca de 700 linhas.
  - A tabela de clientes começa por volta da linha 266. A coluna "Pedidos" mostra `c.total_orders` com o ícone `ShoppingBag`.
  - O menu ⋯ usa `openMenu` e `layoutFixedActionMenu(rect)`, e tem os itens "Editar" e "Eliminar". Acrescenta lá "Ver pedidos".
  - O cliente da API é `api`, do próprio ficheiro ou de `lib/api.ts`, com `baseURL` `${API_BASE}/api/orders` e o token em `localStorage['hrstore-token']`. Os caminhos ficam relativos, por exemplo `api.get('/customers/' + encodeURIComponent(wa) + '/orders')`.
- **Janela nova** `CustomerOrdersModal`. Pode ficar no mesmo ficheiro, seguindo o estilo das janelas que lá existem (`rounded-2xl`, Tailwind, ícones `lucide-react`).
  - Linha de resumo e tabela com as colunas Nº · Data (`pt-PT`) · Origem · Estado · Itens · Total (`€`, `pt-PT`).
  - "Itens": "N itens", com os SKUs a aparecer ao passar o rato.
  - Estados: a carregar, erro e "Este cliente ainda não tem pedidos".
- **Cores dos estados:** copia o mapa de `statusBadge()` em `SalesTab.tsx` (por volta da linha 1020). Não é exportado. Podes exportá-lo, ou duplicar as 8 linhas se preferires não mexer em `SalesTab`.
- **Validação:** `npx tsc --noEmit -p .` e `npx eslint` no ficheiro alterado. O ficheiro já tem avisos `any` e `react-hooks`; não acrescentes mais do que o necessário.

## 4. Factos do ambiente de produção (para a publicação)

- Servidor Hetzner com nginx e pm2. Os processos são `hrstore-backend` (:3001) e `hrstore-frontend` (:3000), em `/root/hr/<repo>`.
- A base de dados do hrstore passou a ser **`hrstore_db`** (role `hrstore_app`), no container Docker `db_evolution`. A antiga `evolution_db` já não existe. O ambiente local pode ter outro nome de base: confirma o `.env` local.
- Publicação usada no servidor:
  - backend: `git pull`, depois `pm2 restart hrstore-backend`;
  - frontend: fazer o build numa cópia da pasta, trocar a `.next` e reiniciar o pm2, para o painel não falhar durante o build.
  - **Não deixes cópias da `.next` dentro do repositório**: o `.gitignore` só ignora `/.next/`. Guarda o build anterior fora, em `/root/hr-rollback/`.
- Revisão de clientes de 2026-12-03: foram fundidos 8 registos duplicados (697 → 689 clientes). Faltam confirmar com a cliente 2 casos: Mariana 956/1041 e Daniela 238/486.

## 5. Primeiro passo sugerido
1. `git pull` nos dois repositórios.
2. Mostrar ao utilizador o design (`docs/superpowers/specs/2026-12-03-pedidos-do-cliente-design.md`) e pedir aprovação.
3. Com a aprovação, usar `superpowers:writing-plans` e implementar.
