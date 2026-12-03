'use client';
import React, { useState, useEffect } from 'react';
import {
  TrendingUp, AlertCircle, Users, RefreshCw,
  Clock, Package, ArrowRight,
  Send, Star, EyeOff, Boxes,
} from 'lucide-react';
import api from '../../../lib/api';
import { KpiCard, QuickStat, LowStockList, PendingList } from './dashboardCharts';
import FinanceSection from './FinanceSection';

// =============================================================
// Tipos
// =============================================================
type TabId = 'dashboard' | 'inventory' | 'sales' | 'customers';

type DashboardStats = {
  orders_paid_today: number;
  orders_placed_today: number;
  revenue_today: number;
  revenue_7d: number;
  revenue_current_month: number;
  /** Resposta legacy se o servidor ainda expuser só esta chave */
  revenue_30d?: number;
  stats_month_anchor?: string;
  low_stock_count: number;
  out_of_stock_count: number;
  total_customers: number;
  pending_count: number;
  pending_value: number;
  to_ship_count: number;
  to_ship_value: number;
  total_stock: number;
  total_products: number;
  total_variants: number;
  stock_value_eur: number;
  featured_products_count: number;
  hidden_variants_count: number;
  revenue_series: { dia: string; revenue: number; orders_count: number }[];
  top_products: { name: string; qty_sold: number; revenue: number }[];
  sales_by_origin: { origin: string; count: number; revenue: number }[];
  low_stock: { sku: string; color?: string; size?: string; stock_quantity: number; name?: string }[];
  recent_pending: {
    id: number; total_amount: number; origin: string;
    created_at: string; full_name?: string; whatsapp_number?: string;
    is_delivery?: boolean;
  }[];
  top_customers: {
    id: number; full_name?: string; whatsapp_number?: string;
    orders_count: number; total_spent: number;
  }[];
};

const eur = (v: unknown) =>
  `${Number(v || 0).toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

// =============================================================
export default function DashboardTab({ onNavigate }: { onNavigate?: (tab: string) => void }) {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const refreshAll = () => { fetchStats(); setRefreshToken((t) => t + 1); };

  const fetchStats = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get('/dashboard/stats');
      setStats(res.data);
    } catch (err) {
      console.error('Erro ao carregar stats:', err);
      const msg = (err as { response?: { data?: { error?: string } }; message?: string })
        ?.response?.data?.error
        || (err as { message?: string })?.message
        || 'Não foi possível carregar as estatísticas. Verifica a ligação ao servidor.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchStats(); }, []);

  const go = (tab: Exclude<TabId, 'dashboard'>) => onNavigate?.(tab);

  return (
    <div className="animate-in fade-in space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs text-zinc-500">Visão geral do negócio em tempo real.</p>
        </div>
        <button
          onClick={refreshAll}
          className={`p-2 bg-white rounded-full shadow-sm border border-gray-100 hover:border-black transition ${loading ? 'animate-spin' : ''}`}
        >
          <RefreshCw size={18} />
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-3 bg-red-50 border border-red-200 text-red-800 rounded-2xl px-4 py-3"
        >
          <AlertCircle size={18} className="mt-0.5 shrink-0" />
          <div className="flex-1 text-sm">
            <p className="font-bold">Falha ao carregar o dashboard</p>
            <p className="text-xs opacity-80">{error}</p>
          </div>
          <button
            onClick={fetchStats}
            className="text-xs font-bold px-3 py-1.5 bg-red-600 text-white rounded-lg hover:bg-red-700 transition"
          >
            Tentar de novo
          </button>
        </div>
      )}

      {/* ===== HOJE ===== */}
      <section className="space-y-5">
        <div>
          <h2 className="text-lg font-black tracking-tight">Hoje</h2>
          <p className="text-[11px] text-zinc-500">Operação do dia · hora de Lisboa</p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          <KpiCard
            label="Faturado hoje"
            value={eur(stats?.revenue_today)}
            icon={TrendingUp}
            tone="emerald"
            subtitle={
              stats
                ? `${stats.orders_paid_today} ${stats.orders_paid_today === 1 ? 'pedido concluído' : 'pedidos concluídos'} · 7 dias: ${eur(stats.revenue_7d)}`
                : ''
            }
            subtitleHint={
              stats && stats.orders_placed_today > stats.orders_paid_today
                ? `${stats.orders_placed_today} pedidos iniciados hoje (qualquer estado).`
                : undefined
            }
            onClick={() => go('sales')}
          />
          <KpiCard
            label="Pendentes"
            value={String(stats?.pending_count ?? 0)}
            icon={Clock}
            tone={(stats?.pending_count ?? 0) > 0 ? 'amber' : 'zinc'}
            subtitle={stats ? `${eur(stats.pending_value)} a aguardar pagamento` : ''}
            onClick={() => go('sales')}
          />
          <KpiCard
            label="A enviar (entrega)"
            value={String(stats?.to_ship_count ?? 0)}
            icon={Send}
            tone="blue"
            subtitle={stats ? eur(stats.to_ship_value) : ''}
            onClick={() => go('sales')}
          />
          <KpiCard
            label="Stock crítico"
            value={String((stats?.low_stock_count ?? 0) + (stats?.out_of_stock_count ?? 0))}
            icon={AlertCircle}
            tone={((stats?.low_stock_count ?? 0) + (stats?.out_of_stock_count ?? 0)) > 0 ? 'red' : 'zinc'}
            subtitle={
              stats
                ? `${stats.out_of_stock_count} esgotadas · ${stats.low_stock_count} baixo (1–2 un.)`
                : 'A carregar…'
            }
            onClick={() => go('inventory')}
          />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white border border-gray-100 rounded-[28px] p-6 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="font-bold text-base flex items-center gap-2">
                  <Clock size={16} className="text-amber-500" /> Pendentes recentes
                </h3>
                <p className="text-[11px] text-zinc-500">A aguardar pagamento</p>
              </div>
              <button onClick={() => go('sales')} className="text-[11px] text-zinc-500 hover:text-black flex items-center gap-1">
                Gerir <ArrowRight size={12} />
              </button>
            </div>
            <PendingList data={stats?.recent_pending || []} />
          </div>

          <div className="bg-white border border-gray-100 rounded-[28px] p-6 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="font-bold text-base flex items-center gap-2">
                  <AlertCircle size={16} className="text-red-500" /> Stock crítico
                </h3>
                <p className="text-[11px] text-zinc-500">Esgotadas (0) e baixo stock (1–2 un.), como no inventário</p>
              </div>
              <button onClick={() => go('inventory')} className="text-[11px] text-zinc-500 hover:text-black flex items-center gap-1">
                Repor <ArrowRight size={12} />
              </button>
            </div>
            <LowStockList data={stats?.low_stock || []} />
          </div>
        </div>
      </section>

      {/* ===== FINANCEIRO + STOCK PARADO ===== */}
      <FinanceSection onNavigate={go} refreshToken={refreshToken} />

      {/* ===== LOJA ===== */}
      <section className="space-y-3">
        <h2 className="text-lg font-black tracking-tight">Loja</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <QuickStat
            icon={Users}
            label="Clientes"
            value={String(stats?.total_customers ?? 0)}
            tone="purple"
            onClick={() => go('customers')}
          />
          <QuickStat
            icon={Package}
            label="Stock total"
            value={String(stats?.total_stock ?? 0)}
            extra={stats ? `${stats.total_variants ?? 0} SKU · ${stats.total_products ?? 0} produtos` : undefined}
            tone="zinc"
            onClick={() => go('inventory')}
          />
          <QuickStat
            icon={Boxes}
            label="Valor em stock"
            value={eur(stats?.stock_value_eur)}
            extra="A preço de venda"
            tone="emerald"
            onClick={() => go('inventory')}
          />
          <QuickStat
            icon={Star}
            label="Em destaque"
            value={String(stats?.featured_products_count ?? 0)}
            extra="Marcados na home"
            tone="purple"
            onClick={() => go('inventory')}
          />
          <QuickStat
            icon={EyeOff}
            label="Ocultos na loja"
            value={String(stats?.hidden_variants_count ?? 0)}
            extra="Variantes inactivas"
            tone="violet"
            onClick={() => go('inventory')}
          />
        </div>
      </section>
    </div>
  );
}
