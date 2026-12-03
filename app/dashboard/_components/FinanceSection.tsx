'use client';
import React, { useEffect, useState } from 'react';
import {
  AlertCircle, ArrowRight, Euro, Hourglass, Receipt, RefreshCw, ShoppingCart, TrendingDown, TrendingUp,
} from 'lucide-react';
import api from '../../../lib/api';
import {
  OriginDonut, RevenueLineChart, TopCustomersList, TopProductsBars, type TopCustomer,
} from './dashboardCharts';

// =============================================================
// Tipos (resposta de GET /api/orders/dashboard/finance)
// =============================================================
type Period = { revenue: number; orders: number; avg_ticket: number; from: string; to: string };
type Finance = {
  month: string;
  is_current_month: boolean;
  months_available: string[];
  summary: Period;
  previous: Period;
  breakdown: { products: number; shipping: number; discounts: number; exchanges: number; coupon_orders: number };
  by_payment: { method: string | null; orders: number; revenue: number }[];
  by_origin: { origin: string | null; orders: number; revenue: number }[];
  customers: { new: { count: number; revenue: number }; returning: { count: number; revenue: number } };
  daily: { day: string; revenue: number; orders: number }[];
  top_products: { name: string; qty_sold: number; revenue: number }[];
  top_customers: TopCustomer[];
  stale_stock: {
    total_units: number;
    total_value: number;
    items: {
      sku: string; name: string | null; color: string | null; size: string | null;
      stock_quantity: number; value: number; is_saldo: boolean; last_sold_at: string | null;
    }[];
  };
};

type NavTab = 'inventory' | 'sales' | 'customers';

// =============================================================
// Formatação
// =============================================================
const eur = (v: number) =>
  `${Number(v || 0).toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function monthLabel(ym: string) {
  const [y, m] = ym.split('-').map(Number);
  return capitalize(new Intl.DateTimeFormat('pt-PT', { month: 'long', year: 'numeric' }).format(new Date(y, m - 1, 1)));
}

/** "vs 1–3 nov." para períodos parciais, "vs novembro 2026" para meses inteiros. */
function comparisonLabel(p: Period) {
  const [y, m, d1] = p.from.split('-').map(Number);
  const d2 = Number(p.to.slice(8, 10));
  const lastDay = new Date(y, m, 0).getDate();
  if (d1 === 1 && d2 === lastDay) {
    return `vs ${new Intl.DateTimeFormat('pt-PT', { month: 'long', year: 'numeric' }).format(new Date(y, m - 1, 1)).replace(' de ', ' ')}`;
  }
  const mon = new Intl.DateTimeFormat('pt-PT', { month: 'short' }).format(new Date(y, m - 1, 1));
  return `vs ${d1 === d2 ? d1 : `${d1}–${d2}`} ${mon}`;
}

function paymentLabel(method: string | null) {
  const m = String(method || '').trim().toLowerCase();
  if (!m) return 'Não indicado';
  if (m === 'dinheiro') return 'Dinheiro';
  if (m === 'mb_way_ou_transferencia') return 'MB Way / transferência';
  if (m === 'a_definir') return 'A definir';
  if (m.includes('stripe')) return 'Cartão (Stripe)';
  return String(method);
}

/** `AAAA-MM-DD` (data de Lisboa vinda do servidor) → `dd/mm/aaaa`, sem passar pelo fuso do browser. */
const ptDate = (ymd: string) => ymd.slice(0, 10).split('-').reverse().join('/');

// =============================================================
// Peças pequenas
// =============================================================
function Delta({ cur, prev }: { cur: number; prev: number }) {
  if (!prev) return <span className="text-[11px] font-bold text-zinc-400">—</span>;
  const pct = ((cur - prev) / Math.abs(prev)) * 100;
  const rounded = Math.round(pct);
  if (rounded === 0) return <span className="text-[11px] font-bold text-zinc-500">0%</span>;
  const up = pct > 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-bold ${up ? 'text-emerald-600' : 'text-red-600'}`}>
      <Icon size={12} /> {up ? '+' : ''}{rounded}%
    </span>
  );
}

function MetricCard({
  label, value, cur, prev, icon: Icon, note,
}: {
  label: string; value: string; cur: number; prev: number;
  icon: React.ComponentType<{ size?: number }>; note: string;
}) {
  return (
    <div className="bg-white p-5 rounded-[24px] border border-gray-100 shadow-sm">
      <div className="flex items-center justify-between mb-3">
        <div className="p-2.5 rounded-xl bg-zinc-100 text-zinc-700"><Icon size={18} /></div>
        <Delta cur={cur} prev={prev} />
      </div>
      <p className="text-zinc-400 text-[10px] font-bold uppercase tracking-wider mb-1">{label}</p>
      <p className="text-2xl font-black text-slate-900 font-mono">{value}</p>
      <p className="text-[11px] text-zinc-500 mt-1">{note}</p>
    </div>
  );
}

function BarList({ rows }: { rows: { label: string; orders: number; revenue: number }[] }) {
  if (!rows.length) return <p className="text-center text-xs text-zinc-400 py-8">Sem dados.</p>;
  const max = Math.max(...rows.map((r) => r.revenue), 1);
  return (
    <ul className="space-y-3">
      {rows.map((r, idx) => (
        <li key={`${r.label}-${idx}`}>
          <div className="flex justify-between text-xs mb-1">
            <span className="font-semibold text-zinc-700">{r.label}</span>
            <span className="font-mono text-zinc-600">{eur(r.revenue)} · {r.orders} ped.</span>
          </div>
          <div className="h-2 bg-zinc-100 rounded-full overflow-hidden">
            <div className="h-full bg-black rounded-full" style={{ width: `${Math.max(2, (r.revenue / max) * 100)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Panel({ title, subtitle, action, children }: {
  title: string; subtitle?: string; action?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <div className="bg-white border border-gray-100 rounded-[28px] p-6 shadow-sm min-w-0">
      <div className="flex items-start justify-between mb-4 gap-3">
        <div>
          <h3 className="font-bold text-base">{title}</h3>
          {subtitle && <p className="text-[11px] text-zinc-500">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

// =============================================================
// Secção
// =============================================================
export default function FinanceSection({
  onNavigate,
  refreshToken = 0,
}: {
  onNavigate: (tab: NavTab) => void;
  /** Incrementado pelo botão de atualizar do Dashboard. */
  refreshToken?: number;
}) {
  const [month, setMonth] = useState<string | undefined>(undefined);
  const [reloadKey, setReloadKey] = useState(0);
  const requestKey = `${month ?? ''}|${reloadKey}|${refreshToken}`;
  const [result, setResult] = useState<{ key: string; data?: Finance; error?: string } | null>(null);
  const [lastData, setLastData] = useState<Finance | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get(`/dashboard/finance${month ? `?month=${encodeURIComponent(month)}` : ''}`)
      .then((res) => {
        if (cancelled) return;
        setResult({ key: requestKey, data: res.data });
        setLastData(res.data);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Erro ao carregar financeiro:', err);
        setResult({
          key: requestKey,
          error: err?.response?.data?.error || 'Não foi possível carregar os dados financeiros.',
        });
      });
    return () => { cancelled = true; };
  }, [month, requestKey]);

  const loading = result?.key !== requestKey;
  const error = !loading ? result?.error : undefined;
  // Os dados anteriores só ficam visíveis (esbatidos) enquanto carrega; com erro não se mostram,
  // para não se lerem os números de outro mês debaixo do mês escolhido.
  const data = loading ? lastData : result?.data ?? null;
  const monthsAvailable = (data ?? lastData)?.months_available ?? [];

  const s = data?.summary;
  const p = data?.previous;
  const b = data?.breakdown;
  const empty = !!s && s.revenue === 0 && s.orders === 0;
  const custTotal = data ? data.customers.new.revenue + data.customers.returning.revenue : 0;
  const pctOf = (v: number) => (custTotal ? `${Math.round((v / custTotal) * 100)}%` : '—');

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-black tracking-tight">Financeiro</h2>
          <p className="text-[11px] text-zinc-500">
            Pedidos pagos, expedidos, enviados e entregues · hora de Lisboa
          </p>
        </div>
        <div className="flex items-center gap-2">
          {loading && <RefreshCw size={14} className="animate-spin text-zinc-400" />}
          <select
            value={month ?? data?.month ?? lastData?.month ?? ''}
            onChange={(e) => setMonth(e.target.value)}
            className="bg-white border border-gray-200 rounded-xl px-3 py-2 text-sm font-semibold focus:outline-none focus:border-black"
            aria-label="Mês"
          >
            {monthsAvailable.map((m) => (
              <option key={m} value={m}>{monthLabel(m)}</option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-3 bg-red-50 border border-red-200 text-red-800 rounded-2xl px-4 py-3">
          <AlertCircle size={18} className="mt-0.5 shrink-0" />
          <p className="flex-1 text-sm">{error}</p>
          <button
            onClick={() => setReloadKey((k) => k + 1)}
            className="text-xs font-bold px-3 py-1.5 bg-red-600 text-white rounded-lg hover:bg-red-700 transition"
          >
            Tentar de novo
          </button>
        </div>
      )}

      {!data && loading && (
        <div className="flex items-center justify-center py-16 text-zinc-400 text-sm gap-2">
          <RefreshCw size={16} className="animate-spin" /> A carregar…
        </div>
      )}

      {data && s && p && b && (
        <div className={`space-y-5 transition-opacity ${loading ? 'opacity-50' : ''}`}>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <MetricCard label="Receita" value={eur(s.revenue)} cur={s.revenue} prev={p.revenue} icon={Euro}
              note={`${comparisonLabel(p)}: ${eur(p.revenue)}`} />
            <MetricCard label="Pedidos" value={String(s.orders)} cur={s.orders} prev={p.orders} icon={ShoppingCart}
              note={`${comparisonLabel(p)}: ${p.orders}`} />
            <MetricCard label="Ticket médio" value={eur(s.avg_ticket)} cur={s.avg_ticket} prev={p.avg_ticket} icon={Receipt}
              note={`${comparisonLabel(p)}: ${eur(p.avg_ticket)}`} />
          </div>

          <div className="bg-white border border-gray-100 rounded-[24px] px-5 py-4 shadow-sm flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="text-[10px] uppercase font-bold text-zinc-400 tracking-wider mr-1">Para onde foi a receita</span>
            <span>Produtos <b className="font-mono">{eur(b.products)}</b></span>
            <span className="text-zinc-300">+</span>
            <span>Portes <b className="font-mono">{eur(b.shipping)}</b></span>
            <span className="text-zinc-300">−</span>
            <span>
              Descontos <b className="font-mono">{eur(b.discounts)}</b>
              <span className="text-[11px] text-zinc-500"> ({b.coupon_orders} {b.coupon_orders === 1 ? 'pedido' : 'pedidos'} com cupão)</span>
            </span>
            {b.exchanges !== 0 && (
              <>
                <span className="text-zinc-300">{b.exchanges < 0 ? '−' : '+'}</span>
                <span>Acertos de trocas <b className="font-mono">{eur(Math.abs(b.exchanges))}</b></span>
              </>
            )}
            <span className="text-zinc-300">=</span>
            <span className="font-bold">{eur(s.revenue)}</span>
          </div>

          {empty ? (
            <div className="bg-white border border-gray-100 rounded-[28px] py-16 text-center text-sm text-zinc-400 shadow-sm">
              Sem vendas neste mês.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                <div className="lg:col-span-2 min-w-0">
                  <Panel title={`Receita diária — ${monthLabel(data.month)}`} subtitle="Inclui acertos de trocas">
                    <RevenueLineChart data={data.daily.map((d) => ({ dia: d.day, revenue: d.revenue, orders_count: d.orders }))} />
                  </Panel>
                </div>
                <Panel title="Por pagamento" subtitle="Para conferir com a Stripe e a caixa">
                  <BarList rows={data.by_payment.map((r) => ({ label: paymentLabel(r.method), orders: r.orders, revenue: r.revenue }))} />
                </Panel>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <Panel title="Clientes novos vs recorrentes" subtitle="Novo = primeira compra neste mês">
                  <div className="grid grid-cols-2 gap-3">
                    {([
                      ['Novos', data.customers.new],
                      ['Recorrentes', data.customers.returning],
                    ] as const).map(([label, c]) => (
                      <div key={label} className="rounded-2xl bg-zinc-50 p-4">
                        <p className="text-[10px] uppercase font-bold text-zinc-400">{label}</p>
                        <p className="text-xl font-black font-mono">{c.count}</p>
                        <p className="text-[11px] text-zinc-500">{eur(c.revenue)} · {pctOf(c.revenue)} da receita</p>
                      </div>
                    ))}
                  </div>
                </Panel>
                <Panel title="Vendas por origem" subtitle="Receita do mês, sem trocas">
                  <OriginDonut data={data.by_origin.map((r) => ({ origin: r.origin ?? 'sem_origem', count: r.orders, revenue: r.revenue }))} />
                </Panel>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <Panel
                  title="Produtos mais vendidos"
                  subtitle="Top 5 por unidades, neste mês"
                  action={
                    <button onClick={() => onNavigate('inventory')} className="text-[11px] text-zinc-500 hover:text-black flex items-center gap-1">
                      Inventário <ArrowRight size={12} />
                    </button>
                  }
                >
                  <TopProductsBars data={data.top_products} />
                </Panel>
                <Panel
                  title="Top clientes"
                  subtitle="Por receita, neste mês"
                  action={
                    <button onClick={() => onNavigate('customers')} className="text-[11px] text-zinc-500 hover:text-black flex items-center gap-1">
                      Ver todos <ArrowRight size={12} />
                    </button>
                  }
                >
                  <TopCustomersList data={data.top_customers} />
                </Panel>
              </div>
            </>
          )}

          <StaleStockPanel stale={data.stale_stock} onNavigate={onNavigate} />
        </div>
      )}
    </section>
  );
}

function StaleStockPanel({ stale, onNavigate }: { stale: Finance['stale_stock']; onNavigate: (tab: NavTab) => void }) {
  return (
    <Panel
      title="Stock parado"
      subtitle="Sem vendas há mais de 60 dias (não depende do mês escolhido)"
      action={
        <button onClick={() => onNavigate('inventory')} className="text-[11px] text-zinc-500 hover:text-black flex items-center gap-1">
          Ver Inventário <ArrowRight size={12} />
        </button>
      }
    >
      {stale.items.length === 0 ? (
        <p className="text-center text-xs text-zinc-400 py-8">Nada parado há mais de 60 dias.</p>
      ) : (
        <>
          <p className="text-sm mb-4 flex items-center gap-2">
            <Hourglass size={14} className="text-amber-500" />
            <b>{stale.total_units}</b> unidades · <b className="font-mono">{eur(stale.total_value)}</b>
            <span className="text-[11px] text-zinc-500">a preço de venda</span>
          </p>
          <ul className="divide-y divide-gray-50">
            {stale.items.map((i) => (
              <li key={i.sku} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                <div className="min-w-0">
                  <p className="font-semibold truncate">
                    {i.name || i.sku}
                    {i.is_saldo && (
                      <span className="ml-2 text-[10px] font-bold uppercase bg-amber-50 text-amber-700 px-1.5 py-0.5 rounded">Saldos</span>
                    )}
                  </p>
                  <p className="text-[11px] text-zinc-500 truncate">
                    {[i.color, i.size].filter(Boolean).join(' · ') || i.sku} · {i.stock_quantity} un. ·{' '}
                    {i.last_sold_at ? `última venda ${ptDate(i.last_sold_at)}` : 'nunca vendido'}
                  </p>
                </div>
                <span className="font-mono font-bold shrink-0">{eur(i.value)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}
