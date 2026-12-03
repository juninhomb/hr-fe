# Pedidos do cliente — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** No separador Clientes do admin, abrir uma janela só de consulta com todos os pedidos de um cliente e um resumo.

**Architecture:** Endpoint novo no backend (`GET /api/orders/customers/:whatsapp/orders`) que reaproveita `queryOrdersJoinedCustomer` + `_attachItems` e calcula o resumo no servidor. No admin, um componente `CustomerOrdersModal` em `CustomersTab.tsx`, aberto pelo menu ⋯ ("Ver pedidos") e pelo número da coluna "Pedidos".

**Tech Stack:** hr-be: Express (CommonJS), `pg`. hr-fe: Next.js (ler `AGENTS.md`), React, Tailwind, `lucide-react`, axios (`lib/api.ts`).

**Spec:** `docs/superpowers/specs/2026-12-03-pedidos-do-cliente-design.md` (+ handoff em `docs/superpowers/handoff/2026-12-03-pedidos-do-cliente-handoff.md`)

## Global Constraints

- Só consulta: nenhuma ação sobre pedidos na janela.
- Sem LIMIT nem paginação; ordem `created_at DESC`.
- `total_spent` = soma de `total_amount` com `status IN ('pago','expedido','enviado','entregue')`. Não usar `total_orders` de `getCustomerByPhone`.
- Não juntar registos diferentes da mesma pessoa.
- Datas e moeda em `pt-PT`, `€`.
- Backend sem testes automáticos: validar com script contra a base local (`DATABASE_URL` do `.env`) e pedido HTTP com JWT de admin.
- Frontend: `npx tsc --noEmit -p .` e `npx eslint` no ficheiro sem avisos novos.
- Sem commit/push sem aprovação do utilizador.

## Review Focus

1. Cliente sem pedidos → `orders: []`, `orders_count: 0`, `total_spent: 0`, `last_order_at: null`; a janela mostra "Este cliente ainda não tem pedidos".
2. `total_amount` vem do `pg` como string (`numeric`) → somar com `Number()`, devolver número arredondado a 2 casas; nunca concatenar strings.
3. Número com `+`, espaços ou formato antigo na URL → normalizado por `canonicalWhatsappNumber`; número inexistente → 404 com `{ error }`.
4. Abrir a janela de um cliente e logo a de outro → a resposta atrasada do primeiro não pode substituir a do segundo (flag `cancelled` no `useEffect`).
5. Pedido com `status`/`origin` nulo ou desconhecido → badge cinzento e "—", sem rebentar.

---

### Task 1: Backend — endpoint de pedidos do cliente (repo `hr-be`)

**Files:**
- Modify: `src/services/orderService.js` (novo método na classe `OrderService`)
- Modify: `src/controllers/customerController.js` (novo método `orders`)
- Modify: `src/routes/orderRoutes.js:123-129` (bloco "Clientes (backoffice)")
- Validation script (não commitar): scratchpad `check-customer-orders.js`

**Interfaces:**
- Produces: `OrderService.getOrdersByCustomerId(customerId: number) -> Promise<Order[]>` (linhas de `queryOrdersJoinedCustomer` com `items`).
- Produces: `GET /api/orders/customers/:whatsapp/orders` → `200 { customer: { id, full_name, whatsapp_number }, summary: { orders_count: number, total_spent: number, last_order_at: string|null }, orders: Order[] }` | `404 { error: 'Cliente não encontrado.' }`.

- [ ] **Step 1: Script de validação** que, com o `.env` local, escolhe na base um cliente com pedidos, um sem pedidos, chama `getOrdersByCustomerId` e compara: contagem = `SELECT COUNT(*) FROM orders WHERE customer_id=$1`; ordem decrescente; cada pedido tem `items` array. Correr → falha (método não existe).
- [ ] **Step 2: Implementar `getOrdersByCustomerId(id)`** = `queryOrdersJoinedCustomer('WHERE o.customer_id = $1 ORDER BY o.created_at DESC', [id])` seguido de `this._attachItems(rows)`.
- [ ] **Step 3: Implementar `CustomerController.orders`** seguindo `show`: `getCustomerByPhone(req.params.whatsapp)` → 404; depois pedidos + resumo (regras dos Global Constraints e Review Focus 1–2); headers `Cache-Control: no-store` como em `list`.
- [ ] **Step 4: Rota** `router.get('/customers/:whatsapp/orders', CustomerController.orders)` no bloco de clientes, antes de `router.get('/customers/:whatsapp', …)`.
- [ ] **Step 5: Validar** — script do Step 1 passa; `npm run dev` + `curl -H "Authorization: Bearer <jwt>" localhost:3001/api/orders/customers/<wa>/orders` devolve a forma acima; número inexistente → 404; sem token → 401.

### Task 2: Admin — `CustomerOrdersModal` (repo `hr-fe`)

**Files:**
- Modify: `app/dashboard/_components/CustomersTab.tsx` (import de ícone, estado, item de menu ~linha 383, coluna "Pedidos" ~linha 331, novo componente no fim do ficheiro)

**Interfaces:**
- Consumes: endpoint da Task 1 via `api.get('/customers/' + encodeURIComponent(wa) + '/orders')`.
- Produces: `function CustomerOrdersModal({ customer, onClose }: { customer: Record<string, unknown>; onClose: () => void })`; estado `viewingOrdersOf: Record<string, unknown> | null` em `CustomersTab`.

- [ ] **Step 1: Componente** com cabeçalho "Pedidos — {nome} · {número}" e botão ✕; resumo `N pedidos · X € gastos · último a dd/mm/aaaa` (singular "1 pedido"; sem último quando `null`); tabela Nº · Data · Origem · Estado · Itens · Total; "N itens" com `title` = SKUs (`sku ×qtd`); estados a carregar / erro / vazio. Estilo das janelas existentes (`rounded-[28px]`, overlay `bg-black/50`), `max-h-[90vh] overflow-y-auto`. Badge com cópia local do mapa `statusBadge` de `SalesTab.tsx:1020` (não mexer em `SalesTab`).
- [ ] **Step 2: Ligações** — item "Ver pedidos" (ícone `ShoppingBag`) como primeiro item do menu ⋯; número da coluna "Pedidos" vira `<button>` que abre a mesma janela.
- [ ] **Step 3: Validar** — `npx tsc --noEmit -p .` sem erros; `npx eslint app/dashboard/_components/CustomersTab.tsx` sem avisos novos face ao `main`; no browser (admin local + backend local): cliente com pedidos, cliente sem pedidos, troca rápida entre clientes (Review Focus 4).
