'use client';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Search, Plus, Minus, Trash2, ShoppingCart, RefreshCw, Check, X,
  Clock, MessageCircle, Store, AlertCircle, Package, ArrowLeft,
  TrendingUp, Euro, Calendar, Filter, Eye, MoreHorizontal, Send,
  MapPin, Mail, Phone, StickyNote, PackageCheck, CheckCircle2,
  Tag, CreditCard, Copy, ExternalLink, Printer, Bot, RotateCcw,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import api from '../../../lib/api';
import { layoutFixedActionMenu } from '../../../lib/actionMenuPosition';
import { getDefaultShippingFeeEur } from '../../../lib/defaultShippingFee';
import {
  canExpedirOrPrintOrder,
  isHomeDeliveryOrder,
  openExpedicaoPdfTab,
} from '../../../lib/orderDelivery';

/** Cypress Ship2U pode demorar vários minutos — maior que o default do axios e alinhado com SHIP2U_CYPRESS_TIMEOUT_MS no backend. */
const SHIP2U_CYPRESS_HTTP_TIMEOUT_MS = 650_000;

// =============================================================
// Tipos
// =============================================================
type Variant = {
  id: number;
  name: string;
  price: number | string;
  sku: string;
  color?: string;
  size?: string;
  stock: number;
};

type CartLine = {
  sku: string;
  name: string;
  color?: string;
  size?: string;
  unit_price: number;
  quantity: number;
  max_stock: number;
};

type Customer = {
  id: number;
  full_name?: string;
  whatsapp_number: string;
  email?: string;
  address?: string;
};

type OrderItem = {
  id: number;
  sku: string;
  product_name?: string;
  color?: string;
  size?: string;
  quantity: number;
  unit_price?: number | string | null;
  stock_quantity?: number;
};

type Order = {
  id: number;
  customer_id: number | null;
  full_name?: string;
  whatsapp_number?: string;
  email?: string;
  address?: string;
  total_amount: number | string;
  status: string;
  origin?: string;
  payment_method?: string;
  /** API pode vir como boolean, "true"/"1", etc. */
  is_delivery?: boolean | number | string;
  shipping_fee?: number | string;
  created_at: string;
  /** Notas opcionais deixadas pelo cliente no checkout do site. */
  customer_notes?: string | null;
  items: OrderItem[];
  /** Data/hora em que se enviou o email de levantamento na loja (API). */
  pickup_ready_notified_at?: string | null;
  /** Data/hora em que o cliente levantou na loja (backoffice → entregue). */
  pickup_collected_at?: string | null;
  /** Cupão aplicado no checkout (site ou PDV). */
  coupon_code?: string | null;
  /** Valor do desconto em EUR sobre o subtotal de artigos. */
  discount_amount?: number | string | null;
  /** Pedido original quando esta linha é uma troca (origin='troca'). */
  parent_order_id?: number | null;
  /** Nº de trocas criadas a partir deste pedido (apenas pedidos originais). */
  trocas_count?: number;
};

/** Site + recolha em loja (sem envio ao domicílio). */
function isWebsiteStorePickup(o: Pick<Order, 'origin' | 'is_delivery'>): boolean {
  const orig = String(o.origin || '').trim().toLowerCase();
  const del =
    o.is_delivery === true
    || o.is_delivery === 'true'
    || o.is_delivery === 1
    || o.is_delivery === '1';
  return orig === 'website' && !del;
}

/**
 * PDV na loja física sem entrega ao domicílio — venda finalizada na hora,
 * cliente leva a peça consigo. Não passa por expedição, apenas imprime recibo.
 */
function isPhysicalStoreTakeaway(o: Pick<Order, 'origin' | 'is_delivery'>): boolean {
  const orig = String(o.origin || '').trim().toLowerCase();
  const del =
    o.is_delivery === true
    || o.is_delivery === 'true'
    || o.is_delivery === 1
    || o.is_delivery === '1';
  return orig === 'loja_fisica' && !del;
}

/**
 * Origens que podem gerar link Stripe pelo admin: PDV e trocas.
 * Na troca o Stripe cobra só a diferença a pagar, não os artigos novos.
 */
function canUseStripeLink(o: Pick<Order, 'origin'>): boolean {
  const orig = String(o.origin || '').trim().toLowerCase();
  return orig === 'loja_fisica' || orig === 'troca';
}

/** Pedido elegível para iniciar uma TROCA. Bloqueia trocas-de-trocas. */
function canCreateTroca(o: Pick<Order, 'status' | 'origin'>): boolean {
  const s = String(o.status || '').trim().toLowerCase();
  const orig = String(o.origin || '').trim().toLowerCase();
  if (orig === 'troca') return false;
  return s === 'pago' || s === 'expedido' || s === 'enviado' || s === 'entregue';
}

/** O próprio pedido é uma troca — não precisa de expedição. */
function isTrocaOrder(o: Pick<Order, 'origin'>): boolean {
  return String(o.origin || '').trim().toLowerCase() === 'troca';
}

type StripeLinkModalProps = {
  open: boolean;
  onClose: () => void;
  orderId: number;
  totalEur: number;
  checkoutUrl: string;
  /** Ex.: nome do cliente no PDV */
  customerHint?: string | null;
};

/** Link Stripe gerado: mostra pedido pendente e URL para copiar (sem abrir separador sozinho). */
function StripeCheckoutLinkModal({
  open, onClose, orderId, totalEur, checkoutUrl, customerHint,
}: StripeLinkModalProps) {
  const [copied, setCopied] = useState(false);

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(checkoutUrl);
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = checkoutUrl;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        return;
      }
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-[2px] p-0 sm:p-4 animate-in fade-in"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="flex w-full max-w-md flex-col bg-white shadow-2xl sm:rounded-[28px] rounded-t-[28px] max-h-[min(92dvh,_640px)] overflow-hidden animate-in zoom-in-95"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-labelledby="stripe-link-modal-title"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-gray-100 px-4 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-violet-100 text-violet-700">
              <CreditCard size={18} aria-hidden />
            </span>
            <div className="min-w-0">
              <h3 id="stripe-link-modal-title" className="text-lg font-black tracking-tight leading-tight truncate">
                Pedido #{orderId}
              </h3>
              <p className="text-[11px] font-bold text-amber-800 mt-0.5">
                Aguardando pagamento (Stripe)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 p-2 -m-1 hover:bg-zinc-100 rounded-xl transition"
            aria-label="Fechar"
          >
            <X size={20} />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-4 space-y-3">
          <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5 text-xs text-amber-950 leading-snug">
            O pedido fica pendente até o cliente concluir o pagamento neste link Stripe.
            Pode enviar o URL por WhatsApp ou email ou usar «Abrir no separador» abaixo.
          </div>

          {customerHint?.trim() && (
            <p className="text-[11px] text-zinc-500">
              <span className="font-bold text-zinc-700">Cliente: </span>
              {customerHint.trim()}
            </p>
          )}

          <div className="rounded-xl bg-zinc-50 border border-gray-100 px-3 py-2.5">
            <p className="text-[10px] font-bold uppercase tracking-wide text-zinc-400">Total a cobrar</p>
            <p className="mt-0.5 text-lg font-black tracking-tight font-mono">€ {totalEur.toFixed(2)}</p>
          </div>

          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1.5">
              Link do checkout (copiar)
            </p>
            <div className="flex gap-2">
              <div className="flex-1 min-w-0 rounded-xl border border-gray-200 bg-white px-2.5 py-2 font-mono text-[11px] break-all max-h-28 overflow-y-auto text-zinc-800 select-text">
                {checkoutUrl}
              </div>
              <button
                type="button"
                onClick={() => void copyUrl()}
                className="shrink-0 inline-flex flex-col items-center justify-center gap-1 rounded-xl border border-gray-200 bg-white px-3 py-2 text-[11px] font-bold text-zinc-800 hover:bg-zinc-50 transition active:scale-[0.98]"
                title="Copiar link"
              >
                <Copy size={18} />
                Copiar
              </button>
            </div>
            {copied && (
              <p className="text-xs font-bold text-emerald-600 mt-2">Copiado para a área de transferência.</p>
            )}
          </div>
        </div>

        <div className="shrink-0 border-t border-gray-100 bg-white px-4 py-3 space-y-2 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]">
          <button
            type="button"
            onClick={() => {
              window.open(checkoutUrl, '_blank', 'noopener,noreferrer');
            }}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full text-sm font-bold bg-violet-600 text-white hover:bg-violet-700 transition"
          >
            <ExternalLink size={16} aria-hidden /> Abrir no separador
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-full px-4 py-2.5 rounded-full text-sm font-bold bg-zinc-100 text-zinc-800 hover:bg-zinc-200 transition"
          >
            Feito
          </button>
          <p className="text-[10px] text-zinc-400 text-center leading-snug">
            O estado do pedido passa a «pago» automaticamente quando o Stripe confirmar o pagamento.
          </p>
        </div>
      </div>
    </div>
  );
}

// =============================================================
// Toast helper
// =============================================================
type Toast = { id: number; type: 'success' | 'error'; msg: string };

function ToastStack({ toasts, onClose }: { toasts: Toast[]; onClose: (id: number) => void }) {
  return (
    <div className="fixed top-6 right-6 z-[100] space-y-2">
      {toasts.map(t => (
        <div
          key={t.id}
          className={`min-w-[280px] flex items-center gap-2 px-4 py-3 rounded-2xl shadow-lg border text-sm font-bold animate-in slide-in-from-right-4 ${
            t.type === 'success'
              ? 'bg-emerald-500 border-emerald-600 text-white'
              : 'bg-red-500 border-red-600 text-white'
          }`}
        >
          {t.type === 'success' ? <Check size={16} /> : <AlertCircle size={16} />}
          <span className="flex-1">{t.msg}</span>
          <button onClick={() => onClose(t.id)} className="opacity-70 hover:opacity-100">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((type: 'success' | 'error', msg: string) => {
    const id = Date.now() + Math.random();
    setToasts(prev => [...prev, { id, type, msg }]);
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 4000);
  }, []);
  const close = useCallback((id: number) => setToasts(prev => prev.filter(t => t.id !== id)), []);
  return { toasts, push, close };
}

// =============================================================
// Componente principal
// =============================================================
type View = 'overview' | 'pdv' | 'pending';

export default function SalesTab() {
  const [view, setView] = useState<View>('overview');
  const { toasts, push, close } = useToasts();

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = sessionStorage.getItem('hrstore-pdv-stripe-toast');
      if (!raw) return;
      sessionStorage.removeItem('hrstore-pdv-stripe-toast');
      const data = JSON.parse(raw) as {
        kind?: string;
        orderId?: number | null;
        updated?: boolean;
        reason?: string | null;
      };
      if (data.kind === 'canceled') {
        push(
          'error',
          'Pagamento Stripe cancelado. O pedido mantém-se pendente até ser pago ou cancelado.',
        );
        return;
      }
      if (data.kind === 'paid') {
        const idPart = data.orderId != null ? ` #${data.orderId}` : '';
        if (data.updated === false && data.reason === 'no_pending_stripe_order') {
          push(
            'success',
            `Sessão processada${idPart}. Se o pedido já estava pago, o estado está actualizado nas vendas.`,
          );
          return;
        }
        push('success', `Pagamento Stripe confirmado — pedido${idPart} marcado como pago.`);
      }
    } catch {
      /* noop */
    }
  }, [push]);

  return (
    <div className="animate-in slide-in-from-bottom-4">
      <ToastStack toasts={toasts} onClose={close} />
      {view === 'overview' && <OverviewPanel onChangeView={setView} toast={push} />}
      {view === 'pdv' && <PDVPanel onBack={() => setView('overview')} toast={push} />}
      {view === 'pending' && <PendingOrdersPanel onBack={() => setView('overview')} toast={push} />}
    </div>
  );
}

// =============================================================
// OVERVIEW — Resumo de vendas (vista default)
// =============================================================
function currentYearMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function monthLabel(ym: string): string {
  const [year, month] = ym.split('-');
  const date = new Date(Number(year), Number(month) - 1, 1);
  return date.toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' });
}

const LAUNCH_MONTH = '2026-05';

function last12Months(): string[] {
  const months: string[] = [];
  const now = new Date();
  for (let i = 0; i < 12; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (ym < LAUNCH_MONTH) break;
    months.push(ym);
  }
  return months;
}

function OverviewPanel({
  onChangeView, toast,
}: { onChangeView: (v: View) => void; toast: (t: 'success' | 'error', m: string) => void }) {
  const [history, setHistory] = useState<Order[]>([]);
  /** Todos os pedidos do mês selecionado (pedidos ao servidor; `history` só tem os 200 mais recentes). */
  const [monthHistory, setMonthHistory] = useState<Order[]>([]);
  const [monthLoading, setMonthLoading] = useState(true);
  const PAGE_SIZE = 80;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const monthRequestRef = React.useRef(0);
  const [pending, setPending] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionId, setActionId] = useState<number | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string>(currentYearMonth());
  // Filtros estilo Pedidos Pendentes — operam sobre `filteredHistory` (após mês).
  const [search, setSearch] = useState('');
  const [filterOrigin, setFilterOrigin] = useState<'all' | 'whatsapp' | 'website' | 'loja_fisica' | 'troca'>('all');
  const [filterPayment, setFilterPayment] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | 'aguardando_pagamento' | 'pago' | 'expedido' | 'enviado' | 'entregue' | 'cancelado'>('all');
  const [filterItems, setFilterItems] = useState<'all' | 'with' | 'without'>('all');
  /** Durante o POST Ship2U (espera pelo Cypress no servidor). */
  const [ship2uBusyOrderId, setShip2uBusyOrderId] = useState<number | null>(null);
  const [detailsId, setDetailsId] = useState<number | null>(null);

  const fetchMonth = async (ym: string) => {
    const requestId = ++monthRequestRef.current;
    setMonthLoading(true);
    try {
      const res = await api.get('/history', { params: { month: ym } });
      if (requestId !== monthRequestRef.current) return; // resposta de um mês entretanto trocado
      setMonthHistory(Array.isArray(res.data) ? res.data : []);
    } catch (err: any) {
      if (requestId !== monthRequestRef.current) return;
      setMonthHistory([]);
      toast('error', err?.response?.data?.error || 'Erro ao carregar vendas do mês');
    } finally {
      if (requestId === monthRequestRef.current) setMonthLoading(false);
    }
  };

  const fetchAll = async () => {
    setLoading(true);
    fetchMonth(selectedMonth);
    try {
      const [h, p] = await Promise.all([api.get('/history'), api.get('/pending')]);
      setHistory(Array.isArray(h.data) ? h.data : []);
      setPending(Array.isArray(p.data) ? p.data : []);
    } catch (err: any) {
      toast('error', err?.response?.data?.error || 'Erro ao carregar vendas');
    } finally {
      setLoading(false);
    }
  };

  const handlePickupCollected = async (o: Order) => {
    const msgPrimary = `Confirmar que o cliente já levantou o pedido #${o.id} na loja? O estado passará para «entregue».`;
    const msgWarn = `Ainda não foi enviado o email ao cliente sobre disponibilidade para levantar. Confirmar mesmo que #${o.id} foi entregue na loja ao cliente?`;
    if (!window.confirm(o.pickup_ready_notified_at ? msgPrimary : msgWarn)) return;
    if (actionId) return;
    setActionId(o.id);
    try {
      await api.post(`/${o.id}/pickup-collected`);
      toast('success', `Pedido #${o.id} marcado como entregue.`);
      await fetchAll();
    } catch (err: any) {
      toast('error', err?.response?.data?.error || 'Erro ao confirmar levantamento');
      throw err;
    } finally {
      setActionId(null);
    }
  };

  useEffect(() => { fetchAll(); }, []);

  // Trocar de mês: pedir ao servidor os pedidos desse mês (o carregamento inicial já vem de fetchAll).
  const monthEffectMountedRef = React.useRef(false);
  useEffect(() => {
    if (!monthEffectMountedRef.current) { monthEffectMountedRef.current = true; return; }
    fetchMonth(selectedMonth);
  }, [selectedMonth]);

  const handlePickupReady = async (o: Order) => {
    if (actionId) return;
    setActionId(o.id);
    try {
      await api.post(`/${o.id}/pickup-ready`);
      toast('success', `Cliente notificado por email — pedido #${o.id} disponível para levantamento.`);
      await fetchAll();
    } catch (err: any) {
      toast('error', err?.response?.data?.error || 'Erro ao enviar email de levantamento');
    } finally {
      setActionId(null);
    }
  };

  // ---- Ações (em conjunto com backend) ----
  const handleConfirm = async (o: Order) => {
    if (o.status !== 'aguardando_pagamento') {
      toast('error', 'Apenas pedidos pendentes podem ser confirmados.');
      return;
    }
    if (!o.items || o.items.length === 0) {
      toast('error', 'Pedido sem itens. Abre "Pedidos Pendentes" para adicionar antes de confirmar.');
      return;
    }
    setActionId(o.id);
    try {
      await api.post('/confirm', { orderId: o.id });
      toast('success', `Pedido #${o.id} confirmado — stock atualizado.`);
      fetchAll();
    } catch (err: any) {
      toast('error', err?.response?.data?.error || 'Erro ao confirmar');
    } finally {
      setActionId(null);
    }
  };

  /**
   * Impressão / expedição — disponível para qualquer pedido pago (entrega ou levantamento):
   * 1) Pago → marca «Expedido» + abre romaneio.
   * 2) Já expedido/enviado/entregue → só reabre o romaneio (reimpressão).
   * Ship2U e CTT continuam só para entrega ao domicílio.
   */
  const handleMarkExpedited = async (o: Order) => {
    if (!canExpedirOrPrintOrder(o)) {
      toast('error', 'Só pedidos pagos podem ser expedidos ou impressos.');
      return;
    }

    setActionId(o.id);
    try {
      const wasPago = o.status === 'pago';
      const skipExpedido = isPhysicalStoreTakeaway(o) || isTrocaOrder(o);
      if (wasPago && !skipExpedido) {
        await api.post(`/${o.id}/mark-expedido`, {});
        await fetchAll();
      }

      const openedPdf = openExpedicaoPdfTab(o.id, { autoPrint: true });
      if (!openedPdf) {
        toast(
          'error',
          'Não foi possível abrir o recibo. Permite pop-ups para este site ou abre manualmente em Vendas.',
        );
        return;
      }

      if (wasPago && !skipExpedido) {
        toast(
          'success',
          isHomeDeliveryOrder(o)
            ? `Pedido #${o.id} ficou «Expedido». Romaneio numa nova aba. Próximo: «Ship2U» ou «Enviar via CTT» no menu ⋯.`
            : `Pedido #${o.id} ficou «Expedido». Romaneio numa nova aba.`,
        );
      } else {
        toast('success', `Recibo do pedido #${o.id} numa nova aba.`);
      }
    } catch (err: any) {
      toast('error', err?.response?.data?.error || 'Erro ao marcar expedição');
    } finally {
      setActionId(null);
    }
  };

  const handleRunShip2uCypress = async (o: Order, variant: 'default' | 'sem_retirada' = 'default') => {
    if (o.status !== 'expedido') {
      toast(
        'error',
        'Com estado «Pago», usa primeiro «Expedir pedido» (romaneio). Só depois, com «Expedido», aparece «Ship2U».',
      );
      return;
    }

    const variantLabel = variant === 'sem_retirada' ? 'Ship2U sem retirada' : 'Ship2U';
    setShip2uBusyOrderId(o.id);
    try {
      const ship2uRes = await api.post<{
        skipped?: boolean;
        success?: boolean;
        reason?: string;
      }>(`/${o.id}/ship2u-cypress`, { variant }, {
        timeout: SHIP2U_CYPRESS_HTTP_TIMEOUT_MS,
      });
      if (!ship2uRes.data?.skipped && ship2uRes.data?.success !== false) {
        toast(
          'success',
          `Pedido #${o.id}: ${variantLabel} — automação no servidor concluída. Confirma na Ship2U que o envio aparece na lista.`,
        );
      } else if (ship2uRes.data?.skipped && ship2uRes.data?.reason) {
        toast('success', ship2uRes.data.reason);
      }
    } catch (ship2uErr: any) {
      const data = ship2uErr?.response?.data;
      const detail =
        data?.error
        || (ship2uErr?.code === 'ECONNABORTED'
          ? 'Tempo esgotado à espera do Cypress no servidor.'
          : ship2uErr?.message)
        || `Falha na automação ${variantLabel}.`;
      if (data?.logTail && typeof data.logTail === 'string') {
        const tail = data.logTail.trim().slice(-800);
        console.error(`[${variantLabel} Cypress log]`, tail);
      }
      toast('error', `${variantLabel}: ${detail}`);
    } finally {
      setShip2uBusyOrderId(null);
    }
  };

  const handleShip = async (o: Order) => {
    if (o.status !== 'expedido') {
      toast(
        'error',
        isHomeDeliveryOrder(o)
          ? 'Fluxo entrega: primeiro «Expedir pedido» (fica expedido + romaneio); opcionalmente «Ship2U»; com pacote postado, «Enviar via CTT».'
          : 'Marca primeiro «Expedir pedido» para passar a Expedido; depois regista o envio via CTT.',
      );
      return;
    }
    setActionId(o.id);
    try {
      await api.post(`/${o.id}/ship`, {});
      toast('success', `Pedido #${o.id} marcado como enviado (CTT).`);
      fetchAll();
    } catch (err: any) {
      toast('error', err?.response?.data?.error || 'Erro ao marcar envio');
    } finally {
      setActionId(null);
    }
  };

  const handleDelete = async (o: Order) => {
    const willRestoreStock = o.status !== 'cancelado';
    const msg = willRestoreStock
      ? `Eliminar pedido #${o.id}? O stock será DEVOLVIDO ao inventário.`
      : `Eliminar pedido #${o.id}?`;
    if (!window.confirm(msg)) return;
    setActionId(o.id);
    try {
      const res = await api.delete(`/${o.id}`);
      toast('success',
        res.data?.stockRestored
          ? `Pedido #${o.id} eliminado e stock devolvido.`
          : `Pedido #${o.id} eliminado.`);
      fetchAll();
    } catch (err: any) {
      toast('error', err?.response?.data?.error || 'Erro ao eliminar');
    } finally {
      setActionId(null);
    }
  };

  // O servidor já devolve só os pedidos do mês selecionado (fuso de Lisboa).
  const filteredHistory = useMemo(
    () => (selectedMonth ? monthHistory : history),
    [history, monthHistory, selectedMonth],
  );

  /** Lista visível na tabela — aplica filtros sobre `filteredHistory` (mês). */
  const displayedHistory = useMemo(() => {
    return filteredHistory.filter(o => {
      if (filterOrigin !== 'all' && (o.origin || '') !== filterOrigin) return false;
      if (filterPayment !== 'all' && (o.payment_method || '') !== filterPayment) return false;
      if (filterStatus !== 'all' && o.status !== filterStatus) return false;
      if (filterItems === 'with' && (!o.items || o.items.length === 0)) return false;
      if (filterItems === 'without' && o.items && o.items.length > 0) return false;
      if (search) {
        const s = search.toLowerCase();
        const hit =
          (o.full_name || '').toLowerCase().includes(s)
          || (o.whatsapp_number || '').includes(s)
          || String(o.id).includes(s)
          || (o.items || []).some(it => (it.sku || '').toLowerCase().includes(s));
        if (!hit) return false;
      }
      return true;
    });
  }, [filteredHistory, filterOrigin, filterPayment, filterStatus, filterItems, search]);

  // Nova lista (mês ou filtros diferentes): voltar à primeira página.
  useEffect(() => { setVisibleCount(PAGE_SIZE); }, [selectedMonth, filterOrigin, filterPayment, filterStatus, filterItems, search]);

  /** Métodos de pagamento que existem nos pedidos do mês (popular dropdown dinamicamente). */
  const overviewPaymentOptions = useMemo(() => {
    const set = new Set<string>();
    filteredHistory.forEach(o => o.payment_method && set.add(o.payment_method));
    return Array.from(set);
  }, [filteredHistory]);

  const overviewFiltersActive =
    Boolean(search)
    || filterOrigin !== 'all'
    || filterPayment !== 'all'
    || filterStatus !== 'all'
    || filterItems !== 'all';

  const stats = useMemo(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const todayOrders = history.filter(o => new Date(o.created_at) >= today);
    const paidToday = todayOrders.filter(o =>
      o.status === 'pago' || o.status === 'expedido' || o.status === 'enviado' || o.status === 'entregue',
    );
    const revenueToday = paidToday.reduce((a, o) => a + Number(o.total_amount || 0), 0);
    const totalRevenue = filteredHistory
      .filter(o => o.status !== 'cancelado' && o.status !== 'aguardando_pagamento')
      .reduce((a, o) => a + Number(o.total_amount || 0), 0);
    const toShip = history.filter(
      o =>
        (o.status === 'pago' || o.status === 'expedido')
        && isHomeDeliveryOrder(o),
    );
    return {
      todayCount: todayOrders.length,
      revenueToday,
      pendingCount: pending.length,
      totalRevenue,
      toShipCount: toShip.length,
      toShipValue: toShip.reduce((a, o) => a + Number(o.total_amount || 0), 0),
    };
  }, [history, filteredHistory, pending]);

  return (
    <div className="space-y-6">
      {ship2uBusyOrderId !== null && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-2xl border border-blue-200 bg-blue-50 text-blue-950 px-4 py-3 flex items-start gap-3 shadow-sm"
        >
          <RefreshCw className="animate-spin shrink-0 mt-0.5" size={20} aria-hidden />
          <div className="text-sm font-semibold leading-snug">
            Pedido #{ship2uBusyOrderId}: automação Ship2U em execução no servidor. Pode demorar vários
            minutos — mantém esta página aberta até aparecer a mensagem de conclusão ou erro.
          </div>
        </div>
      )}
      {/* KPI cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
        <KpiCard
          icon={<TrendingUp size={18} />}
          label="Vendas hoje"
          value={String(stats.todayCount)}
          tone="black"
        />
        <KpiCard
          icon={<Euro size={18} />}
          label="Receita hoje"
          value={`€ ${stats.revenueToday.toFixed(2)}`}
          tone="emerald"
        />
        <KpiCard
          icon={<Clock size={18} />}
          label="Pendentes"
          value={String(stats.pendingCount)}
          tone={stats.pendingCount > 0 ? 'amber' : 'zinc'}
          onClick={() => onChangeView('pending')}
        />
        <KpiCard
          icon={<Send size={18} />}
          label="A enviar (entrega)"
          value={String(stats.toShipCount)}
          tone={stats.toShipCount > 0 ? 'blue' : 'zinc'}
        />
        <KpiCard
          icon={<Euro size={18} />}
          label={`Receita — ${monthLabel(selectedMonth)}`}
          value={`€ ${stats.totalRevenue.toFixed(2)}`}
          tone="zinc"
        />
      </div>

      {/* Filtro por mês */}
      <div className="flex items-center gap-2">
        <Calendar size={15} className="text-zinc-400 shrink-0" aria-hidden />
        <span className="text-xs font-semibold text-zinc-500 shrink-0">Filtrar por mês:</span>
        <select
          value={selectedMonth}
          onChange={e => setSelectedMonth(e.target.value)}
          className="text-sm font-semibold bg-white border border-gray-200 rounded-xl px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-black/10 cursor-pointer"
        >
          {last12Months().map(ym => (
            <option key={ym} value={ym}>
              {monthLabel(ym)}{ym === currentYearMonth() ? ' (atual)' : ''}
            </option>
          ))}
        </select>
        <span className="text-xs text-zinc-400">{filteredHistory.length} pedido{filteredHistory.length !== 1 ? 's' : ''}</span>
      </div>

      {/* Action bar */}
      <div className="flex flex-col sm:flex-row gap-3">
        <button
          onClick={() => onChangeView('pdv')}
          className="flex-1 bg-black text-white px-6 py-4 rounded-2xl font-bold flex items-center justify-center gap-2 hover:bg-zinc-800 transition shadow-lg shadow-black/10"
        >
          <Plus size={20} />
          Nova Venda (PDV)
        </button>
        <button
          onClick={() => onChangeView('pending')}
          className="flex-1 bg-white border border-gray-100 text-black px-6 py-4 rounded-2xl font-bold flex items-center justify-center gap-2 hover:border-black transition"
        >
          <Clock size={20} />
          Pedidos Pendentes
          {stats.pendingCount > 0 && (
            <span className="bg-amber-500 text-white text-[10px] font-black rounded-full px-2 py-0.5">
              {stats.pendingCount}
            </span>
          )}
        </button>
        <button
          onClick={fetchAll}
          className={`bg-white border border-gray-100 text-zinc-500 px-5 py-4 rounded-2xl ${loading ? 'animate-spin' : ''}`}
        >
          <RefreshCw size={18} />
        </button>
      </div>

      {/* Barra de filtros (igual aos Pedidos Pendentes) */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm px-4 py-3 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 text-xs font-bold text-zinc-500 shrink-0">
          <Filter size={12} /> FILTROS
        </div>

        <div className="relative flex-1 min-w-[200px]">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="ID, nome, whatsapp ou SKU..."
            className="w-full pl-8 pr-3 py-2 rounded-xl border border-gray-200 text-xs focus:outline-none focus:ring-2 focus:ring-black"
          />
        </div>

        <Select label="Origem" value={filterOrigin} onChange={setFilterOrigin as any} options={[
          { v: 'all', l: 'Todas' },
          { v: 'whatsapp', l: 'WhatsApp' },
          { v: 'website', l: 'Website' },
          { v: 'loja_fisica', l: 'Loja Física' },
          { v: 'troca', l: 'Troca' },
        ]} />

        <Select label="Pagamento" value={filterPayment} onChange={setFilterPayment} options={[
          { v: 'all', l: 'Todos' },
          ...overviewPaymentOptions.map(p => ({ v: p, l: p })),
        ]} />

        <Select label="Status" value={filterStatus} onChange={setFilterStatus as any} options={[
          { v: 'all', l: 'Todos' },
          { v: 'aguardando_pagamento', l: 'Aguardando' },
          { v: 'pago', l: 'Pago' },
          { v: 'expedido', l: 'Expedido' },
          { v: 'enviado', l: 'Enviado' },
          { v: 'entregue', l: 'Entregue' },
          { v: 'cancelado', l: 'Cancelado' },
        ]} />

        <Select label="Itens" value={filterItems} onChange={setFilterItems as any} options={[
          { v: 'all', l: 'Todos' },
          { v: 'with', l: 'Com items' },
          { v: 'without', l: 'Sem items' },
        ]} />

        {overviewFiltersActive && (
          <button
            onClick={() => {
              setSearch('');
              setFilterOrigin('all');
              setFilterPayment('all');
              setFilterStatus('all');
              setFilterItems('all');
            }}
            className="text-xs text-zinc-500 hover:text-black flex items-center gap-1"
          >
            <X size={12} /> limpar
          </button>
        )}
      </div>

      {/* Histórico recente */}
      <div className="bg-white rounded-[32px] border border-gray-100 shadow-sm overflow-visible">
        <div className="p-6 border-b border-gray-50 flex items-center gap-2">
          <h3 className="font-bold text-lg flex-1">Vendas — {monthLabel(selectedMonth)}</h3>
          <span className="text-xs text-zinc-400">
            {displayedHistory.length} de {filteredHistory.length} {filteredHistory.length === 1 ? 'registo' : 'registos'}
          </span>
        </div>
        <OrdersTable
          orders={displayedHistory.slice(0, visibleCount)}
          loading={loading || monthLoading}
          actionId={actionId}
          ship2uBusyOrderId={ship2uBusyOrderId}
          onConfirm={handleConfirm}
          onShip={handleShip}
          onMarkExpedited={handleMarkExpedited}
          onRunShip2uCypress={handleRunShip2uCypress}
          onPickupReady={handlePickupReady}
          onPickupCollected={handlePickupCollected}
          onDelete={handleDelete}
          onView={(o) => setDetailsId(o.id)}
        />
        {displayedHistory.length > visibleCount && (
          <div className="p-4 border-t border-gray-50 flex justify-center">
            <button
              type="button"
              onClick={() => setVisibleCount(c => c + PAGE_SIZE)}
              className="text-sm font-semibold text-zinc-700 bg-zinc-50 border border-gray-100 px-5 py-2 rounded-xl hover:bg-zinc-100"
            >
              Mostrar mais ({displayedHistory.length - visibleCount} restantes)
            </button>
          </div>
        )}
      </div>

      {detailsId !== null && (
        <ModalErrorBoundary onClose={() => setDetailsId(null)} label={`Pedido #${detailsId}`}>
          <OrderDetailsModal
            orderId={detailsId}
            toast={toast}
            ship2uBusyOrderId={ship2uBusyOrderId}
            onPickupNotified={fetchAll}
            onMarkPickupCollected={handlePickupCollected}
            onMarkExpedited={handleMarkExpedited}
            onRunShip2uCypress={handleRunShip2uCypress}
            onShip={handleShip}
            onClose={() => setDetailsId(null)}
          />
        </ModalErrorBoundary>
      )}
    </div>
  );
}

// =============================================================
// ModalErrorBoundary — protege modais (ex. OrderDetailsModal) de
// dados malformados vindos da API. Se algum render filho fizer throw,
// mostra fallback isolado em vez de crashar a app inteira.
// =============================================================
class ModalErrorBoundary extends React.Component<
  { children: React.ReactNode; onClose: () => void; label?: string },
  { error: Error | null }
> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[ModalErrorBoundary]', this.props.label || '', error, info);
  }
  render() {
    if (this.state.error) {
      return (
        <div
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
          onClick={this.props.onClose}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-white rounded-[28px] w-full max-w-md p-6 text-center"
          >
            <AlertCircle className="mx-auto text-red-500 mb-3" size={36} />
            <h3 className="font-black text-lg mb-1">Não foi possível mostrar este conteúdo</h3>
            <p className="text-xs text-zinc-500 mb-1">
              Houve um erro a renderizar o pedido. Os dados podem estar corrompidos ou incompletos.
            </p>
            <p className="text-[10px] text-zinc-400 font-mono mb-4 break-all">
              {String(this.state.error?.message || this.state.error)}
            </p>
            <button
              onClick={this.props.onClose}
              className="px-5 py-2.5 bg-black text-white rounded-xl text-sm font-bold hover:bg-zinc-800"
            >
              Fechar
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function KpiCard({
  icon, label, value, tone, onClick,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  tone: 'black' | 'emerald' | 'amber' | 'zinc' | 'blue';
  onClick?: () => void;
}) {
  const toneMap: Record<string, string> = {
    black: 'bg-black text-white',
    emerald: 'bg-emerald-500 text-white',
    amber: 'bg-amber-500 text-white',
    blue: 'bg-blue-500 text-white',
    zinc: 'bg-white text-black border border-gray-100',
  };
  const Wrap: any = onClick ? 'button' : 'div';
  return (
    <Wrap
      onClick={onClick}
      className={`${toneMap[tone]} rounded-3xl p-5 ${onClick ? 'hover:opacity-90 transition cursor-pointer text-left' : ''}`}
    >
      <div className="flex items-center gap-2 opacity-80 mb-2">
        {icon}
        <span className="text-[10px] uppercase font-bold tracking-wider">{label}</span>
      </div>
      <p className="text-2xl font-black font-mono">{value}</p>
    </Wrap>
  );
}

function statusBadge(status: string) {
  const map: Record<string, string> = {
    pago: 'bg-emerald-50 text-emerald-700',
    expedido: 'bg-amber-50 text-amber-800',
    enviado: 'bg-blue-50 text-blue-700',
    entregue: 'bg-emerald-50 text-emerald-700',
    aguardando_pagamento: 'bg-amber-50 text-amber-700',
    cancelado: 'bg-red-50 text-red-700',
  };
  return map[status] || 'bg-zinc-100 text-zinc-700';
}

function OrdersTable({
  orders, loading, actionId, ship2uBusyOrderId, onConfirm, onShip, onMarkExpedited, onRunShip2uCypress, onPickupReady, onPickupCollected, onDelete, onView,
}: {
  orders: Order[];
  loading: boolean;
  actionId: number | null;
  ship2uBusyOrderId: number | null;
  onConfirm: (o: Order) => void;
  onShip: (o: Order) => void;
  onMarkExpedited: (o: Order) => void;
  onRunShip2uCypress: (o: Order, variant?: 'default' | 'sem_retirada') => void | Promise<void>;
  onPickupReady: (o: Order) => void;
  onPickupCollected: (o: Order) => void;
  onDelete: (o: Order) => void;
  onView: (o: Order) => void;
}) {
  const [openMenu, setOpenMenu] = useState<{ id: number; menuStyle: React.CSSProperties } | null>(null);

  // Fecha dropdown ao clicar fora
  useEffect(() => {
    if (!openMenu) return;
    const close = () => setOpenMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [openMenu]);

  if (!loading && orders.length === 0) {
    return <p className="text-center text-zinc-400 text-sm py-12">Sem vendas ainda.</p>;
  }
  const current = openMenu ? orders.find(o => o.id === openMenu.id) : null;

  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead className="bg-gray-50/50 text-[10px] uppercase font-bold text-zinc-400">
            <tr>
              <th className="px-6 py-4 text-black">#</th>
              <th className="px-6 py-4 text-black">Cliente</th>
              <th className="px-6 py-4 text-black">Origem</th>
              <th className="px-6 py-4 text-black">Items</th>
              <th className="px-6 py-4 text-black text-right">Total</th>
              <th className="px-6 py-4 text-black text-center">Status</th>
              <th className="px-6 py-4 text-black text-right">Data</th>
              <th className="px-6 py-4 text-black text-center">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50">
            {orders.map(o => {
              const awaitingExpedir =
                o.status === 'pago'
                && !isPhysicalStoreTakeaway(o)
                && !isTrocaOrder(o);
              const needsShippingRow =
                awaitingExpedir
                || (o.status === 'expedido' && isHomeDeliveryOrder(o))
                // Pickup expedido ainda sem email de libertação → também precisa atenção
                || (
                  o.status === 'expedido'
                  && isWebsiteStorePickup(o)
                  && !o.pickup_ready_notified_at
                );
              return (
              <tr
                key={o.id}
                onClick={() => onView(o)}
                className={`transition cursor-pointer ${
                  needsShippingRow
                    ? 'bg-blue-50/60 hover:bg-blue-100/60 border-l-4 border-l-blue-500'
                    : 'hover:bg-gray-50/40'
                }`}
              >
                <td className="px-6 py-4 font-mono text-xs font-black">#{o.id}</td>
                <td className="px-6 py-4 text-sm">
                  <p className="font-bold">{o.full_name || '—'}</p>
                  {o.whatsapp_number && <p className="text-[10px] text-zinc-400 font-mono">{o.whatsapp_number}</p>}
                </td>
                <td className="px-6 py-4">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] uppercase font-bold text-zinc-500">{o.origin || '—'}</span>
                    {o.is_delivery && (
                      <span
                        title={`Entrega — taxa de € ${Number(o.shipping_fee || 0).toFixed(2)}`}
                        className="text-[9px] font-black bg-emerald-500 text-white px-1.5 py-0.5 rounded-full uppercase tracking-wider flex items-center gap-1"
                      >
                        <Package size={9} /> Entrega
                      </span>
                    )}
                    {isWebsiteStorePickup(o) && (
                      <span
                        title="Levantamento na loja — cliente recolhe em loja (sem envio)"
                        className="text-[9px] font-black bg-violet-600 text-white px-1.5 py-0.5 rounded-full uppercase tracking-wider flex items-center gap-1"
                      >
                        <Store size={9} /> Na loja
                      </span>
                    )}
                    {o.pickup_ready_notified_at && isWebsiteStorePickup(o) && o.status === 'expedido' && (
                      <span
                        title={`Email de levantamento enviado — ${new Date(o.pickup_ready_notified_at).toLocaleString('pt-PT')}`}
                        className="text-[9px] font-black bg-teal-100 text-teal-800 px-1.5 py-0.5 rounded-full uppercase"
                      >
                        Levantamento ✓
                      </span>
                    )}
                    {o.status === 'entregue' && isWebsiteStorePickup(o) && (
                      <span
                        title={
                          o.pickup_collected_at
                            ? `Levantamento confirmado — ${new Date(o.pickup_collected_at).toLocaleString('pt-PT')}`
                            : 'Levantamento na loja concluído'
                        }
                        className="text-[9px] font-black bg-emerald-200 text-emerald-900 px-1.5 py-0.5 rounded-full uppercase flex items-center gap-0.5"
                      >
                        <CheckCircle2 size={9} /> Entregue
                      </span>
                    )}
                    {awaitingExpedir && (
                      <span
                        title="Pago — falta expedir (imprimir recibo)"
                        className="text-[9px] font-black bg-blue-500 text-white px-1.5 py-0.5 rounded-full uppercase tracking-wider flex items-center gap-1"
                      >
                        <Printer size={9} /> A expedir
                      </span>
                    )}
                    {needsShippingRow && o.status === 'expedido' && (
                      <span
                        title="Expedido — registar envio via CTT"
                        className="text-[9px] font-black bg-amber-500 text-white px-1.5 py-0.5 rounded-full uppercase tracking-wider flex items-center gap-1"
                      >
                        <Send size={9} /> CTT
                      </span>
                    )}
                    {Number(o.trocas_count || 0) > 0 && (
                      <span
                        title={`Este pedido teve ${o.trocas_count} troca${Number(o.trocas_count) > 1 ? 's' : ''} — clica para ver detalhes.`}
                        className="text-[9px] font-black bg-violet-100 text-violet-800 border border-violet-300 px-1.5 py-0.5 rounded-full uppercase tracking-wider flex items-center gap-1"
                      >
                        <RotateCcw size={9} /> Trocada{Number(o.trocas_count) > 1 ? ` (${o.trocas_count})` : ''}
                      </span>
                    )}
                    {isTrocaOrder(o) && o.parent_order_id != null && (
                      <span
                        title={`Troca do pedido #${o.parent_order_id}`}
                        className="text-[9px] font-black bg-violet-600 text-white px-1.5 py-0.5 rounded-full uppercase tracking-wider flex items-center gap-1"
                      >
                        <RotateCcw size={9} /> ← #{o.parent_order_id}
                      </span>
                    )}
                  </div>
                </td>
                <td className="px-6 py-4 text-xs text-zinc-500">{o.items?.length || 0}</td>
                <td className="px-6 py-4 font-mono font-black text-right">€ {Number(o.total_amount).toFixed(2)}</td>
                <td className="px-6 py-4 text-center">
                  <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase ${statusBadge(o.status)}`}>
                    {o.status.replace('_', ' ')}
                  </span>
                </td>
                <td className="px-6 py-4 text-right text-[11px] text-zinc-400">
                  {new Date(o.created_at).toLocaleString('pt-PT')}
                </td>
                <td
                  className="px-6 py-4 text-center"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-center gap-1">
                    <button
                      onClick={(e) => { e.stopPropagation(); onView(o); }}
                      title="Ver detalhes"
                      className="hover:text-black transition p-1 rounded-lg hover:bg-zinc-100 text-zinc-400"
                    >
                      <Eye size={16} />
                    </button>
                    <button
                      disabled={actionId === o.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        const rect = e.currentTarget.getBoundingClientRect();
                        setOpenMenu(
                          openMenu?.id === o.id
                            ? null
                            : { id: o.id, menuStyle: layoutFixedActionMenu(rect) }
                        );
                      }}
                      className="hover:text-black transition p-1 rounded-lg hover:bg-zinc-100 text-zinc-400 disabled:opacity-40"
                    >
                      <MoreHorizontal size={18} />
                    </button>
                  </div>
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Dropdown fixed */}
      {openMenu && current && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={openMenu.menuStyle}
          className="fixed z-[50] bg-white border border-gray-100 rounded-2xl shadow-xl py-1 min-w-[240px] max-w-[290px] overflow-x-hidden animate-in fade-in slide-in-from-top-2"
        >
          <DropItem
            icon={<Eye size={14} />}
            label="Ver Detalhes"
            onClick={() => { setOpenMenu(null); onView(current); }}
          />
          <div className="border-t border-gray-100 my-1" />
          <DropItem
            icon={<Check size={14} />}
            label="Confirmar Pagamento"
            disabled={current.status !== 'aguardando_pagamento'}
            onClick={() => { setOpenMenu(null); onConfirm(current); }}
          />
          {canExpedirOrPrintOrder(current) && (
            <DropItem
              icon={<Printer size={14} />}
              label={
                current.status === 'pago' && !isPhysicalStoreTakeaway(current) && !isTrocaOrder(current)
                  ? 'Expedir pedido (imprimir)'
                  : 'Imprimir recibo'
              }
              title={
                current.status === 'pago' && !isPhysicalStoreTakeaway(current) && !isTrocaOrder(current)
                  ? 'Passa o pedido a «Expedido» e abre o romaneio. Entrega: depois Ship2U / CTT no menu.'
                  : 'Abre o romaneio para reimprimir.'
              }
              disabled={actionId === current.id}
              onClick={() => {
                setOpenMenu(null);
                onMarkExpedited(current);
              }}
            />
          )}
          {current.status === 'expedido' && isHomeDeliveryOrder(current) && (
            <>
              <DropItem
                icon={<Bot size={14} />}
                label="Ship2U"
                title="Automação Ship2U com recolha agendada. Não altera o estado do pedido no HR Store."
                disabled={actionId === current.id || ship2uBusyOrderId === current.id}
                onClick={() => {
                  setOpenMenu(null);
                  void onRunShip2uCypress(current, 'default');
                }}
              />
              <DropItem
                icon={<Bot size={14} />}
                label="Ship2U Sem Retirada"
                title="Automação Ship2U sem recolha (cliente / loja entrega ao estafeta)."
                disabled={actionId === current.id || ship2uBusyOrderId === current.id}
                onClick={() => {
                  setOpenMenu(null);
                  void onRunShip2uCypress(current, 'sem_retirada');
                }}
              />
              <DropItem
                icon={<Send size={14} />}
                label="Enviar via CTT"
                title="Usa depois de postares o pacote. Marca o pedido como enviado."
                disabled={actionId === current.id || ship2uBusyOrderId === current.id}
                onClick={() => { setOpenMenu(null); onShip(current); }}
              />
            </>
          )}
          {current.status === 'expedido' && isWebsiteStorePickup(current) && (
            <>
              <DropItem
                icon={<PackageCheck size={14} />}
                label="Libertar p/ levantamento (email)"
                badge={current.pickup_ready_notified_at ? 'enviado' : undefined}
                disabled={Boolean(current.pickup_ready_notified_at) || actionId === current.id}
                onClick={() => { setOpenMenu(null); onPickupReady(current); }}
              />
              <DropItem
                icon={<CheckCircle2 size={14} />}
                label="Marcar como retirado na loja"
                disabled={actionId === current.id}
                onClick={() => { setOpenMenu(null); onPickupCollected(current); }}
              />
            </>
          )}
          <div className="border-t border-gray-100 my-1" />
          <DropItem
            icon={<Trash2 size={14} />}
            label="Excluir Pedido"
            danger
            onClick={() => { setOpenMenu(null); onDelete(current); }}
          />
        </div>
      )}
    </>
  );
}

function DropItem({
  icon, label, onClick, disabled, danger, badge, title,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  badge?: string;
  title?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={`w-full text-left px-3 py-2 flex items-center gap-2 text-xs font-bold transition ${
        disabled
          ? 'opacity-40 cursor-not-allowed'
          : danger
            ? 'text-red-600 hover:bg-red-50'
            : 'text-zinc-700 hover:bg-zinc-50'
      }`}
    >
      {icon}
      <span className="flex-1 text-left leading-snug whitespace-normal">{label}</span>
      {badge && (
        <span className="text-[9px] uppercase font-black bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded">
          {badge}
        </span>
      )}
    </button>
  );
}

// =============================================================
// PDV — Nova Venda
// =============================================================
function PDVPanel({
  onBack, toast,
}: { onBack: () => void; toast: (t: 'success' | 'error', m: string) => void }) {
  const [variants, setVariants] = useState<Variant[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);

  const [cart, setCart] = useState<CartLine[]>([]);

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerQuery, setCustomerQuery] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);

  const [paymentMethod, setPaymentMethod] = useState<'dinheiro' | 'mbway' | 'cartao' | 'stripe'>('dinheiro');
  const [markAsUnpaid, setMarkAsUnpaid] = useState(false);
  const [markAsDelivery, setMarkAsDelivery] = useState(false);
  const [shippingFeeValue, setShippingFeeValue] = useState<number>(() => getDefaultShippingFeeEur());
  const [submitting, setSubmitting] = useState(false);

  const [couponInput, setCouponInput] = useState('');
  const [couponApplied, setCouponApplied] = useState<{ code: string; discount: number } | null>(null);
  const [couponBusy, setCouponBusy] = useState(false);
  const [couponError, setCouponError] = useState<string | null>(null);

  const [stripePdvModal, setStripePdvModal] = useState<null | {
    orderId: number;
    totalAmount: number;
    checkoutUrl: string;
    customerHint: string | null;
  }>(null);

  const fetchVariants = async (q = search) => {
    setLoading(true);
    try {
      const res = await api.get(`/products${q ? `?search=${encodeURIComponent(q)}` : ''}`);
      setVariants(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error('Erro ao carregar produtos:', err);
    } finally {
      setLoading(false);
    }
  };

  const fetchCustomers = async (q = '') => {
    try {
      const res = await api.get(`/customers${q ? `?search=${encodeURIComponent(q)}` : ''}`);
      setCustomers(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error('Erro ao carregar clientes:', err);
    }
  };

  useEffect(() => { fetchVariants(); fetchCustomers(); }, []);
  useEffect(() => {
    const t = setTimeout(() => fetchVariants(search), 300);
    return () => clearTimeout(t);
  }, [search]);
  useEffect(() => {
    const t = setTimeout(() => fetchCustomers(customerQuery), 300);
    return () => clearTimeout(t);
  }, [customerQuery]);

  useEffect(() => {
    setCouponApplied(null);
    setCouponError(null);
  }, [cart]);

  useEffect(() => {
    if (paymentMethod === 'stripe') {
      setMarkAsUnpaid(false);
    }
  }, [paymentMethod]);

  const addToCart = (v: Variant) => {
    if (Number(v.stock) <= 0) return;
    setCart(prev => {
      const idx = prev.findIndex(l => l.sku === v.sku);
      if (idx >= 0) {
        const u = [...prev];
        if (u[idx].quantity >= Number(v.stock)) return prev;
        u[idx] = { ...u[idx], quantity: u[idx].quantity + 1 };
        return u;
      }
      return [
        ...prev,
        { sku: v.sku, name: v.name, color: v.color, size: v.size,
          unit_price: Number(v.price) || 0, quantity: 1, max_stock: Number(v.stock) },
      ];
    });
  };

  const updateQty = (sku: string, delta: number) => {
    setCart(prev =>
      prev.map(l => l.sku === sku
        ? { ...l, quantity: Math.max(0, Math.min(l.max_stock, l.quantity + delta)) } : l)
        .filter(l => l.quantity > 0));
  };

  const removeLine = (sku: string) => setCart(prev => prev.filter(l => l.sku !== sku));

  const itemsSubtotal = useMemo(
    () => Math.round(cart.reduce((acc, l) => acc + l.unit_price * l.quantity, 0) * 100) / 100,
    [cart]
  );
  const couponDiscount = couponApplied?.discount ?? 0;
  const shippingAmount = markAsDelivery ? shippingFeeValue : 0;
  const grandTotal = useMemo(
    () => Math.round((itemsSubtotal - couponDiscount + shippingAmount) * 100) / 100,
    [itemsSubtotal, couponDiscount, shippingAmount]
  );

  const applyPdvCoupon = async () => {
    setCouponError(null);
    const code = couponInput.trim().toUpperCase();
    if (!code) {
      setCouponError('Indica o código do cupão.');
      return;
    }
    if (cart.length === 0) return;
    setCouponBusy(true);
    try {
      const res = await api.post<{
        ok: boolean;
        coupon_code: string;
        discount_amount: number;
      }>('/coupon-quote', {
        code,
        items: cart.map(l => ({ sku: l.sku, quantity: l.quantity, unit_price: l.unit_price })),
      });
      setCouponApplied({ code: res.data.coupon_code, discount: res.data.discount_amount });
      setCouponInput(res.data.coupon_code);
    } catch (err: unknown) {
      setCouponApplied(null);
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error
        || 'Cupão inválido.';
      setCouponError(msg);
    } finally {
      setCouponBusy(false);
    }
  };

  const finalizePdvAfterStripeModal = () => {
    setStripePdvModal(null);
    setCart([]);
    setSelectedCustomer(null);
    setMarkAsUnpaid(false);
    setMarkAsDelivery(false);
    setPaymentMethod('dinheiro');
    setShippingFeeValue(getDefaultShippingFeeEur());
    setCouponInput('');
    setCouponApplied(null);
    fetchVariants();
    setTimeout(() => onBack(), 400);
  };

  const finalize = async () => {
    if (submitting) return; // guard explícito contra duplo-click race
    if (cart.length === 0) {
      toast('error', 'Carrinho vazio.');
      return;
    }
    if (!selectedCustomer) {
      toast('error', 'Seleciona um cliente para registar a venda.');
      return;
    }
    setSubmitting(true);
    try {
      const shippingFee = markAsDelivery ? shippingFeeValue : 0;
      const isStripe = paymentMethod === 'stripe';
      const orderStatus = isStripe
        ? 'aguardando_pagamento'
        : (markAsUnpaid ? 'aguardando_pagamento' : 'pago');
      const res = await api.post('/create', {
        customer_id: selectedCustomer?.id ?? null,
        items: cart.map(l => ({ sku: l.sku, quantity: l.quantity, unit_price: l.unit_price })),
        payment_method: paymentMethod,
        status: orderStatus,
        origin: 'loja_fisica',
        is_delivery: markAsDelivery,
        shipping_fee: shippingFee,
        ...(couponApplied ? { coupon_code: couponApplied.code } : {}),
      });
      const deliveryMsg = markAsDelivery ? ` + € ${shippingFeeValue.toFixed(2)} entrega` : '';
      const paidTotal = Number(res.data.total_amount ?? grandTotal);
      const couponMsg = couponApplied ? ` · cupão ${couponApplied.code}` : '';

      /** Só faz reset PDV / volta atrás quando não ficamos à espera do modal Stripe. */
      let skipImmediatePdvReset = false;

      if (isStripe) {
        try {
          const stripeRes = await api.post<{ checkout_url: string }>(
            `/${res.data.orderId}/stripe-checkout-session`,
          );
          const url = String(stripeRes.data.checkout_url || '').trim();
          if (url && /^https:\/\//i.test(url)) {
            const hint =
              selectedCustomer?.full_name?.trim()
              || selectedCustomer?.whatsapp_number
              || null;
            setStripePdvModal({
              orderId: res.data.orderId,
              totalAmount: paidTotal,
              checkoutUrl: url,
              customerHint: hint,
            });
            skipImmediatePdvReset = true;
            toast(
              'success',
              `Pedido #${res.data.orderId} — aguardando pagamento Stripe (€ ${paidTotal.toFixed(2)}). Usa o link no ecrã para copiar ou abrir.${deliveryMsg}${couponMsg}`,
            );
          } else {
            toast(
              'error',
              `Pedido #${res.data.orderId} criado, mas o link Stripe é inválido. Gera novo link no detalhe do pedido.${couponMsg}`,
            );
          }
        } catch (stripeErr: unknown) {
          const stripeMsg =
            (stripeErr as { response?: { data?: { error?: string } } })?.response?.data?.error;
          toast(
            'error',
            stripeMsg
              || `Pedido #${res.data.orderId} criado pendente, mas falhou o link Stripe. Usa «Pagamento Stripe» no detalhe do pedido.${couponMsg}`,
          );
        }
      } else {
        const wasUnpaid = markAsUnpaid;
        toast(
          'success',
          wasUnpaid
            ? `Pedido #${res.data.orderId} criado como PENDENTE — stock reservado até confirmação.${deliveryMsg}${couponMsg}`
            : `Venda #${res.data.orderId} registada — € ${paidTotal.toFixed(2)}${deliveryMsg}${couponMsg} (stock atualizado).`,
        );
      }
      if (!skipImmediatePdvReset) {
        setCart([]);
        setSelectedCustomer(null);
        setMarkAsUnpaid(false);
        setMarkAsDelivery(false);
        setPaymentMethod('dinheiro');
        setShippingFeeValue(getDefaultShippingFeeEur());
        setCouponInput('');
        setCouponApplied(null);
        fetchVariants();
        setTimeout(() => onBack(), 800);
      }
    } catch (err: any) {
      toast('error', err?.response?.data?.error || 'Erro ao registar venda');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          className="p-2.5 bg-white border border-gray-100 rounded-xl hover:bg-zinc-50"
        >
          <ArrowLeft size={18} />
        </button>
        <div>
          <h3 className="font-black text-xl">Nova Venda — PDV</h3>
          <p className="text-xs text-zinc-500">Adiciona produtos, escolhe cliente e finaliza.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Catálogo */}
        <div className="lg:col-span-2 bg-white rounded-[32px] border border-gray-100 shadow-sm overflow-hidden">
          <div className="p-6 border-b border-gray-50 flex items-center gap-3">
            <h3 className="font-bold text-lg flex-1">Catálogo</h3>
            <div className="relative">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Pesquisar nome ou SKU..."
                className="pl-9 pr-4 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-black w-72"
              />
            </div>
            <button
              onClick={() => fetchVariants()}
              className={`p-2 bg-zinc-50 rounded-xl border border-gray-100 ${loading ? 'animate-spin' : ''}`}
            >
              <RefreshCw size={16} />
            </button>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 p-6">
            {variants.map(v => {
              const stock = Number(v.stock);
              const out = stock <= 0;
              return (
                <button
                  key={v.id || v.sku}
                  onClick={() => addToCart(v)}
                  disabled={out}
                  className={`text-left p-4 rounded-2xl border transition ${
                    out
                      ? 'bg-gray-50 border-gray-100 opacity-50 cursor-not-allowed'
                      : 'bg-white border-gray-100 hover:border-black hover:shadow-md'
                  }`}
                >
                  <div className="flex items-start justify-between mb-2">
                    <Package size={18} className="text-zinc-400" />
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                      stock <= 2 ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-600'
                    }`}>
                      {stock} un.
                    </span>
                  </div>
                  <p className="font-bold text-sm text-black truncate">{v.name}</p>
                  <p className="text-[10px] text-zinc-400 uppercase font-medium mt-0.5">
                    {v.color || '—'} | {v.size || '—'}
                  </p>
                  <code className="text-[10px] bg-zinc-100 px-1.5 py-0.5 rounded text-zinc-600 mt-2 inline-block">
                    {v.sku}
                  </code>
                  <p className="font-mono font-black text-black mt-2">€ {Number(v.price || 0).toFixed(2)}</p>
                </button>
              );
            })}
            {variants.length === 0 && !loading && (
              <p className="col-span-full text-center text-zinc-400 text-sm py-12">Nenhum produto encontrado.</p>
            )}
          </div>
        </div>

        {/* Carrinho sem scroll interno: um único scroll da área principal do dashboard. */}
        <div className="bg-white rounded-[32px] border border-gray-100 shadow-sm">
          <div className="p-5 border-b border-gray-50 flex items-center gap-2 bg-white">
            <ShoppingCart size={18} aria-hidden />
            <h3 className="font-bold text-lg">Carrinho</h3>
            <span className="ml-auto text-xs text-zinc-400 font-bold tabular-nums">{cart.length} itens</span>
          </div>

          <div className="p-5 border-b border-gray-50 space-y-2">
              <label className="text-[10px] uppercase font-bold text-zinc-400">
                Cliente <span className="text-red-500">*</span>
              </label>
              <CustomerCombobox
                customers={customers}
                query={customerQuery}
                setQuery={setCustomerQuery}
                selected={selectedCustomer}
                onSelect={(c) => { setSelectedCustomer(c); setCustomerQuery(''); }}
                onClear={() => setSelectedCustomer(null)}
              />
              {!selectedCustomer && (
                <p className="text-[11px] text-red-500 font-bold flex items-center gap-1">
                  <AlertCircle size={11} aria-hidden /> Cliente obrigatório para registar venda.
                </p>
              )}
            </div>

            <div className="p-4 space-y-2 min-h-[8rem]">
              {cart.length === 0 && (
                <p className="text-center text-zinc-400 text-sm py-8">Carrinho vazio. Clica num produto.</p>
              )}
              {cart.map(line => {
                const label = line.name?.trim() || 'Produto';
                const variantBits = [line.color, line.size].filter(
                  x => x && String(x).trim() !== '' && String(x).trim() !== '—',
                );
                return (
                  <div key={line.sku} className="bg-zinc-50 rounded-2xl p-3.5 ring-1 ring-zinc-100/80">
                    <div className="flex gap-2 items-start">
                      <div className="flex-1 min-w-0">
                        <p className="text-[15px] font-bold text-zinc-900 leading-snug break-words">
                          {label}
                        </p>
                        {variantBits.length > 0 && (
                          <p className="text-[11px] text-zinc-500 mt-1 break-words">
                            {variantBits.join(' · ')}
                          </p>
                        )}
                        <p
                          className="text-[10px] text-zinc-400 font-mono mt-1.5 truncate"
                          title={line.sku}
                        >
                          SKU {line.sku}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeLine(line.sku)}
                        className="text-zinc-400 hover:text-red-500 shrink-0 p-1"
                        aria-label={`Remover ${label}`}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                    <div className="flex items-center justify-between mt-3 gap-3">
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => updateQty(line.sku, -1)}
                          className="p-1.5 rounded-lg bg-white border border-gray-200 hover:border-black"
                        >
                          <Minus size={14} aria-hidden />
                        </button>
                        <span className="text-sm font-black w-7 text-center tabular-nums">{line.quantity}</span>
                        <button
                          type="button"
                          onClick={() => updateQty(line.sku, +1)}
                          disabled={line.quantity >= line.max_stock}
                          className="p-1.5 rounded-lg bg-white border border-gray-200 hover:border-black disabled:opacity-30"
                        >
                          <Plus size={14} aria-hidden />
                        </button>
                      </div>
                      <span className="text-sm font-mono font-black tabular-nums shrink-0">
                        € {(line.unit_price * line.quantity).toFixed(2)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="p-4 border-t border-gray-50 space-y-2 bg-white">
              <label className="text-[10px] uppercase font-bold text-zinc-400 flex items-center gap-1">
                <Tag size={12} aria-hidden /> Cupão
              </label>
              <p className="text-[10px] text-zinc-400">Se alterares quantidades ou artigos, volta a aplicar o cupão.</p>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={couponInput}
                  onChange={e => { setCouponInput(e.target.value); setCouponError(null); }}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); applyPdvCoupon(); } }}
                  disabled={cart.length === 0}
                  placeholder="Código…"
                  className="flex-1 px-3 py-2 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-black disabled:opacity-40"
                />
                <button
                  type="button"
                  onClick={applyPdvCoupon}
                  disabled={couponBusy || cart.length === 0}
                  className="px-4 py-2 rounded-xl bg-zinc-100 border border-gray-200 text-xs font-bold hover:bg-zinc-200 disabled:opacity-40"
                >
                  {couponBusy ? '…' : 'Aplicar'}
                </button>
              </div>
              {couponError && (
                <p className="text-[11px] text-red-500 font-bold flex items-center gap-1">
                  <AlertCircle size={11} aria-hidden /> {couponError}
                </p>
              )}
              {couponApplied && (
                <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs">
                  <span className="font-black text-emerald-800">{couponApplied.code}</span>
                  <span className="text-emerald-700 font-mono font-bold tabular-nums">
                    − € {couponApplied.discount.toFixed(2)}
                  </span>
                  <button
                    type="button"
                    onClick={() => { setCouponApplied(null); setCouponInput(''); setCouponError(null); }}
                    className="ml-auto p-1 rounded-lg text-emerald-700 hover:bg-emerald-100"
                    aria-label="Remover cupão"
                  >
                    <X size={14} />
                  </button>
                </div>
              )}
            </div>

            <div className="p-5 pb-6 border-t border-gray-50 space-y-3 bg-white">
              <div className="grid grid-cols-2 gap-2">
                {(['dinheiro', 'mbway', 'cartao', 'stripe'] as const).map(m => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPaymentMethod(m)}
                    className={`px-3 py-2.5 rounded-xl text-xs font-bold uppercase flex items-center justify-center gap-1.5 ${
                      paymentMethod === m ? 'bg-black text-white' : 'bg-zinc-50 text-zinc-500'
                    }`}
                  >
                    {m === 'stripe' ? (
                      <><CreditCard size={14} className="shrink-0" aria-hidden /> Stripe</>
                    ) : (
                      m
                    )}
                  </button>
                ))}
              </div>
              {paymentMethod === 'stripe' && (
                <p className="text-[10px] text-zinc-500 leading-snug rounded-xl bg-zinc-50 px-3 py-2 border border-zinc-100">
                  O pedido fica <strong>pendente</strong> até ao pagamento online. No ecrã seguinte podes{' '}
                  <strong>copiar</strong> o link Stripe ou abri-lo ao cliente — ao pagar, o estado passa a{' '}
                  <strong>pago</strong>.
                </p>
              )}
              <div className="flex items-center justify-between gap-4">
                <span className="text-sm text-zinc-500 font-bold">Total</span>
                <div className="text-right space-y-0.5 min-w-0">
                  {(couponDiscount >= 0.005 || markAsDelivery) && (
                    <p className="text-[11px] text-zinc-400 font-medium ml-auto leading-relaxed">
                      {`Subtotal € ${itemsSubtotal.toFixed(2)}`}
                      {couponDiscount >= 0.005 ? ` · Cupão −€ ${couponDiscount.toFixed(2)}` : ''}
                      {markAsDelivery ? ` · Entrega +€ ${shippingFeeValue.toFixed(2)}` : ''}
                    </p>
                  )}
                  <span className="text-2xl font-black font-mono tabular-nums block">€ {grandTotal.toFixed(2)}</span>
                </div>
              </div>

              <label className={`flex items-center gap-2 px-3 py-2 rounded-xl cursor-pointer border transition ${
                markAsDelivery ? 'bg-emerald-50 border-emerald-300' : 'bg-zinc-50 border-transparent hover:border-zinc-200'
              }`}>
                <input
                  type="checkbox"
                  checked={markAsDelivery}
                  onChange={e => setMarkAsDelivery(e.target.checked)}
                  className="w-4 h-4 accent-emerald-500 shrink-0"
                />
                <span className="text-xs font-bold text-zinc-700">
                  Marcar como <span className="text-emerald-600">entrega</span>
                </span>
                {markAsDelivery && (
                  <span className="ml-auto text-[10px] text-emerald-600 font-bold tabular-nums">+ € {shippingFeeValue.toFixed(2)}</span>
                )}
              </label>

              {markAsDelivery && (
                <div className="px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-xl">
                  <label className="flex items-center gap-2">
                    <span className="text-xs font-bold text-zinc-700">Valor do frete (€)</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={shippingFeeValue}
                      onChange={e => {
                        const raw = String(e.target.value).replace(',', '.');
                        const parsed = Number(raw);
                        setShippingFeeValue(Math.max(0, Number.isFinite(parsed) ? parsed : 0));
                      }}
                      className="ml-auto w-20 px-2 py-1 rounded-lg border border-emerald-300 text-xs font-bold text-right focus:outline-none focus:ring-2 focus:ring-emerald-500 tabular-nums"
                    />
                  </label>
                </div>
              )}

              <label className={`flex items-start gap-2 px-3 py-2 rounded-xl border transition ${
                paymentMethod === 'stripe'
                  ? 'opacity-50 cursor-not-allowed bg-zinc-50 border-zinc-100'
                  : markAsUnpaid
                    ? 'bg-amber-50 border-amber-300 cursor-pointer'
                    : 'bg-zinc-50 border-transparent hover:border-zinc-200 cursor-pointer'
              }`}>
                <input
                  type="checkbox"
                  checked={markAsUnpaid}
                  disabled={paymentMethod === 'stripe'}
                  onChange={e => setMarkAsUnpaid(e.target.checked)}
                  className="w-4 h-4 accent-amber-500 shrink-0 mt-0.5"
                />
                <span className="text-xs font-bold text-zinc-700 min-w-0 flex-1">
                  Marcar como <span className="text-amber-600">não paga</span>
                  {paymentMethod === 'stripe' && (
                    <span className="text-zinc-400 font-normal normal-case"> (Stripe gere o pagamento)</span>
                  )}
                </span>
                <span className="text-[10px] text-zinc-500 shrink-0 whitespace-nowrap">stock reservado</span>
              </label>

              <button
                type="button"
                onClick={finalize}
                disabled={submitting || cart.length === 0 || !selectedCustomer}
                className={`w-full py-3.5 rounded-xl font-bold text-sm transition disabled:opacity-40 disabled:cursor-not-allowed ${
                  paymentMethod === 'stripe'
                    ? 'bg-violet-600 text-white hover:bg-violet-700'
                    : markAsUnpaid
                      ? 'bg-amber-500 text-white hover:bg-amber-600'
                      : 'bg-black text-white hover:bg-zinc-800'
                }`}
              >
                {submitting
                  ? 'A registar...'
                  : !selectedCustomer
                    ? 'Selecione um cliente'
                    : paymentMethod === 'stripe'
                      ? 'Criar pedido Stripe'
                      : markAsUnpaid
                        ? 'Criar Pedido Pendente'
                        : 'Finalizar Venda'}
              </button>
            </div>
        </div>
      </div>

      <StripeCheckoutLinkModal
        open={stripePdvModal != null}
        onClose={finalizePdvAfterStripeModal}
        orderId={stripePdvModal?.orderId ?? 0}
        totalEur={stripePdvModal?.totalAmount ?? 0}
        checkoutUrl={stripePdvModal?.checkoutUrl ?? ''}
        customerHint={stripePdvModal?.customerHint}
      />
    </div>
  );
}

// =============================================================
// PENDENTES (WhatsApp / IA / PDV não pago) — com filtros
// =============================================================
function PendingOrdersPanel({
  onBack, toast,
}: { onBack: () => void; toast: (t: 'success' | 'error', m: string) => void }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(false);
  const [actionId, setActionId] = useState<number | null>(null);

  // Filtros
  const [search, setSearch] = useState('');
  const [filterOrigin, setFilterOrigin] = useState<'all' | 'whatsapp' | 'website' | 'loja_fisica'>('all');
  const [filterPayment, setFilterPayment] = useState<string>('all');
  const [filterDate, setFilterDate] = useState<'all' | 'today' | '7d' | '30d'>('all');
  const [filterItems, setFilterItems] = useState<'all' | 'with' | 'without'>('all');

  const [completing, setCompleting] = useState<Order | null>(null);
  /** Linha em que o painel "Inserir frete" (campo + Guardar) está aberto */
  const [freightEditId, setFreightEditId] = useState<number | null>(null);
  const [freightFeeDraft, setFreightFeeDraft] = useState<number>(() => getDefaultShippingFeeEur());

  const fetchPending = async () => {
    setLoading(true);
    try {
      const res = await api.get('/pending');
      setOrders(Array.isArray(res.data) ? res.data : []);
    } catch (err: any) {
      toast('error', err?.response?.data?.error || 'Erro ao carregar pendentes');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchPending(); }, []);

  const filtered = useMemo(() => {
    return orders.filter(o => {
      if (filterOrigin !== 'all' && (o.origin || '') !== filterOrigin) return false;
      if (filterPayment !== 'all' && (o.payment_method || '') !== filterPayment) return false;
      if (filterItems === 'with' && (!o.items || o.items.length === 0)) return false;
      if (filterItems === 'without' && o.items && o.items.length > 0) return false;
      if (filterDate !== 'all') {
        const d = new Date(o.created_at);
        const now = new Date();
        if (filterDate === 'today') {
          const t = new Date(); t.setHours(0, 0, 0, 0);
          if (d < t) return false;
        } else if (filterDate === '7d') {
          if (d < new Date(now.getTime() - 7 * 86400000)) return false;
        } else if (filterDate === '30d') {
          if (d < new Date(now.getTime() - 30 * 86400000)) return false;
        }
      }
      if (search) {
        const s = search.toLowerCase();
        const hit = (o.full_name || '').toLowerCase().includes(s)
          || (o.whatsapp_number || '').includes(s)
          || String(o.id).includes(s)
          || (o.items || []).some(it => (it.sku || '').toLowerCase().includes(s));
        if (!hit) return false;
      }
      return true;
    });
  }, [orders, filterOrigin, filterPayment, filterDate, filterItems, search]);

  const paymentOptions = useMemo(() => {
    const set = new Set<string>();
    orders.forEach(o => o.payment_method && set.add(o.payment_method));
    return Array.from(set);
  }, [orders]);

  const totalAmount = filtered.reduce((a, o) => a + Number(o.total_amount || 0), 0);

  const confirmOrder = async (order: Order, items?: any[], shippingFeeValue?: number | null) => {
    setActionId(order.id);
    try {
      await api.post('/confirm', {
        orderId: order.id,
        items: items || undefined,
        shipping_fee: shippingFeeValue != null ? shippingFeeValue : undefined,
      });
      toast('success', `Pedido #${order.id} confirmado — stock atualizado.`);
      setCompleting(null);
      setFreightEditId(prev => (prev === order.id ? null : prev));
      fetchPending();
    } catch (err: any) {
      toast('error', err?.response?.data?.error || 'Erro ao confirmar pedido');
    } finally {
      setActionId(null);
    }
  };

  const cancelOrder = async (order: Order) => {
    if (!window.confirm(`Eliminar pedido #${order.id}? O stock reservado será devolvido ao inventário.`)) return;
    setActionId(order.id);
    try {
      const res = await api.delete(`/${order.id}`);
      toast('success',
        res.data?.stockRestored
          ? `Pedido #${order.id} eliminado — stock devolvido ao inventário.`
          : `Pedido #${order.id} eliminado.`);
      setFreightEditId(prev => (prev === order.id ? null : prev));
      fetchPending();
    } catch (err: any) {
      toast('error', err?.response?.data?.error || 'Erro ao eliminar');
    } finally {
      setActionId(null);
    }
  };

  const saveFreight = async (order: Order) => {
    setActionId(order.id);
    try {
      await api.patch(`/${order.id}/shipping-fee`, { shipping_fee: freightFeeDraft });
      toast('success', `Frete do pedido #${order.id} guardado — total actualizado.`);
      setFreightEditId(null);
      fetchPending();
    } catch (err: any) {
      toast('error', err?.response?.data?.error || 'Erro ao guardar frete');
    } finally {
      setActionId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          className="p-2.5 bg-white border border-gray-100 rounded-xl hover:bg-zinc-50"
        >
          <ArrowLeft size={18} />
        </button>
        <div className="flex-1">
          <h3 className="font-black text-xl">Pedidos a aguardar pagamento</h3>
          <p className="text-xs text-zinc-500">Inclui pedidos do bot WhatsApp e vendas de loja física marcadas como não pagas.</p>
        </div>
        <button
          onClick={fetchPending}
          className={`p-2.5 bg-white border border-gray-100 rounded-xl ${loading ? 'animate-spin' : ''}`}
        >
          <RefreshCw size={18} />
        </button>
      </div>

      {/* KPI faixa */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-white border border-gray-100 rounded-2xl p-4">
          <p className="text-[10px] uppercase font-bold text-zinc-400">Total pendentes</p>
          <p className="text-2xl font-black font-mono mt-1">{orders.length}</p>
        </div>
        <div className="bg-white border border-gray-100 rounded-2xl p-4">
          <p className="text-[10px] uppercase font-bold text-zinc-400">Filtrados</p>
          <p className="text-2xl font-black font-mono mt-1">{filtered.length}</p>
        </div>
        <div className="bg-white border border-gray-100 rounded-2xl p-4">
          <p className="text-[10px] uppercase font-bold text-zinc-400">Sem itens</p>
          <p className="text-2xl font-black font-mono mt-1 text-amber-600">
            {orders.filter(o => !o.items || o.items.length === 0).length}
          </p>
        </div>
        <div className="bg-emerald-500 text-white rounded-2xl p-4">
          <p className="text-[10px] uppercase font-bold opacity-80">Valor filtrado</p>
          <p className="text-2xl font-black font-mono mt-1">€ {totalAmount.toFixed(2)}</p>
        </div>
      </div>

      {/* Filtros */}
      <div className="bg-white rounded-[24px] border border-gray-100 p-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5 text-zinc-500">
          <Filter size={14} />
          <span className="text-[10px] uppercase font-bold">Filtros</span>
        </div>

        <div className="relative flex-1 min-w-[200px]">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="ID, nome, whatsapp ou SKU..."
            className="w-full pl-8 pr-3 py-2 rounded-xl border border-gray-200 text-xs focus:outline-none focus:ring-2 focus:ring-black"
          />
        </div>

        <Select label="Origem" value={filterOrigin} onChange={setFilterOrigin as any} options={[
          { v: 'all', l: 'Todas' },
          { v: 'whatsapp', l: 'WhatsApp' },
          { v: 'website', l: 'Website' },
          { v: 'loja_fisica', l: 'Loja Física' },
        ]} />

        <Select label="Pagamento" value={filterPayment} onChange={setFilterPayment} options={[
          { v: 'all', l: 'Todos' },
          ...paymentOptions.map(p => ({ v: p, l: p })),
        ]} />

        <Select label="Data" value={filterDate} onChange={setFilterDate as any} options={[
          { v: 'all', l: 'Sempre' },
          { v: 'today', l: 'Hoje' },
          { v: '7d', l: 'Últimos 7d' },
          { v: '30d', l: 'Últimos 30d' },
        ]} />

        <Select label="Itens" value={filterItems} onChange={setFilterItems as any} options={[
          { v: 'all', l: 'Todos' },
          { v: 'with', l: 'Com items' },
          { v: 'without', l: 'Sem items' },
        ]} />

        {(search || filterOrigin !== 'all' || filterPayment !== 'all' || filterDate !== 'all' || filterItems !== 'all') && (
          <button
            onClick={() => { setSearch(''); setFilterOrigin('all'); setFilterPayment('all'); setFilterDate('all'); setFilterItems('all'); }}
            className="text-xs text-zinc-500 hover:text-black flex items-center gap-1"
          >
            <X size={12} /> limpar
          </button>
        )}
      </div>

      {/* Lista */}
      <div className="bg-white rounded-[32px] border border-gray-100 shadow-sm overflow-hidden divide-y divide-gray-50">
        {filtered.length === 0 && !loading && (
          <p className="text-center text-zinc-400 text-sm py-16">
            {orders.length === 0 ? 'Nenhum pedido pendente.' : 'Nenhum pedido coincide com os filtros.'}
          </p>
        )}
        {filtered.map(o => {
          const noItems = !o.items || o.items.length === 0;
          const showFreightRow = isHomeDeliveryOrder(o) && !noItems;
          return (
            <div key={o.id} className="p-6 flex flex-col gap-4">
            <div className="flex flex-col md:flex-row gap-4 md:items-center">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1 flex-wrap">
                  <span className="text-xs font-black bg-zinc-100 px-2 py-0.5 rounded">#{o.id}</span>
                  <span className="text-[10px] uppercase font-bold text-zinc-400">{o.origin || 'whatsapp'}</span>
                  <span className="text-[10px] uppercase font-bold bg-amber-50 text-amber-700 px-2 py-0.5 rounded-full">
                    {o.payment_method || '—'}
                  </span>
                  {o.is_delivery && (
                    <span className="text-[10px] uppercase font-bold bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded-full flex items-center gap-1">
                      <Package size={10} /> Entrega
                    </span>
                  )}
                  {isWebsiteStorePickup(o) && (
                    <span
                      title="Levantamento na loja"
                      className="text-[10px] uppercase font-bold bg-violet-50 text-violet-800 px-2 py-0.5 rounded-full flex items-center gap-1"
                    >
                      <Store size={10} /> Na loja
                    </span>
                  )}
                  {noItems && (
                    <span className="text-[10px] uppercase font-bold bg-red-50 text-red-700 px-2 py-0.5 rounded-full">
                      sem items
                    </span>
                  )}
                </div>
                <p className="font-bold">{o.full_name || 'Cliente sem nome'}</p>
                <p className="text-xs text-zinc-500 font-mono flex items-center gap-1">
                  <Phone size={11} /> {o.whatsapp_number || '—'}
                </p>

                {o.customer_notes?.trim() && (
                  <div className="mt-2 p-2 rounded-lg bg-amber-50/90 border border-amber-100">
                    <p className="text-[10px] uppercase font-black text-amber-900 flex items-center gap-1">
                      <StickyNote size={10} /> Notas do cliente (checkout)
                    </p>
                    <p className="text-[11px] text-zinc-800 whitespace-pre-wrap mt-1 leading-snug">
                      {o.customer_notes.trim()}
                    </p>
                  </div>
                )}

                {/* Morada de envio (pedidos com entrega: WhatsApp, site, PDV) */}
                {isHomeDeliveryOrder(o) && (
                  <div className="mt-2 p-2 rounded-lg bg-blue-50/50 border border-blue-100 space-y-1">
                    <p className="text-[10px] uppercase font-black text-blue-700 flex items-center gap-1">
                      <Send size={10} /> Dados de envio
                    </p>
                    <p className="text-[11px] text-zinc-600 flex items-center gap-1">
                      <Mail size={10} className="text-zinc-400" />
                      {o.email || <span className="text-red-500 italic">sem email</span>}
                    </p>
                    <p className="text-[11px] text-zinc-600 flex items-start gap-1">
                      <MapPin size={10} className="text-zinc-400 mt-0.5" />
                      {o.address || <span className="text-red-500 italic">sem morada — não é possível enviar</span>}
                    </p>
                  </div>
                )}

                {!noItems && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {o.items.map(it => (
                      <span key={it.id} className="text-[11px] bg-zinc-50 border border-gray-100 px-2 py-1 rounded-lg">
                        <strong>{it.quantity}×</strong> {it.sku}
                        {typeof it.stock_quantity === 'number' && it.stock_quantity < it.quantity && (
                          <span className="text-red-500 ml-1">(stock {it.stock_quantity})</span>
                        )}
                      </span>
                    ))}
                  </div>
                )}

                {showFreightRow && (
                  <p className="mt-2 text-[11px] text-zinc-500">
                    Frete: € {Number(o.shipping_fee || 0).toFixed(2)}
                    {Number(o.shipping_fee || 0) === 0 && (
                      <span className="text-amber-600 font-bold ml-1">
                        — após WhatsApp, usa «Inserir frete» antes de confirmar
                      </span>
                    )}
                  </p>
                )}
              </div>

              <div className="text-right md:min-w-[120px]">
                <p className="text-xs text-zinc-400">Total</p>
                <p className="text-xl font-black font-mono">€ {Number(o.total_amount).toFixed(2)}</p>
                <p className="text-[10px] text-zinc-400 mt-1">{new Date(o.created_at).toLocaleString('pt-PT')}</p>
              </div>

              <div className="flex gap-2 shrink-0 flex-wrap md:justify-end">
                {noItems ? (
                  <button
                    onClick={() => setCompleting(o)}
                    disabled={actionId === o.id}
                    className="px-4 py-2 rounded-xl bg-amber-500 text-white text-xs font-bold hover:bg-amber-600 transition disabled:opacity-40"
                  >
                    Adicionar Itens
                  </button>
                ) : (
                  <>
                    {showFreightRow && (
                      <button
                        type="button"
                        onClick={() => {
                          if (freightEditId === o.id) {
                            setFreightEditId(null);
                          } else {
                            setFreightEditId(o.id);
                            setFreightFeeDraft(
                              Number.isFinite(Number(o.shipping_fee)) && Number(o.shipping_fee) > 0
                                ? Number(o.shipping_fee)
                                : getDefaultShippingFeeEur()
                            );
                          }
                        }}
                        disabled={actionId === o.id}
                        className="px-4 py-2 rounded-xl bg-sky-600 text-white text-xs font-bold hover:bg-sky-700 transition disabled:opacity-40"
                      >
                        {freightEditId === o.id ? 'Fechar' : 'Inserir frete'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => confirmOrder(o)}
                      disabled={actionId === o.id}
                      className="px-4 py-2 rounded-xl bg-emerald-500 text-white text-xs font-bold hover:bg-emerald-600 transition disabled:opacity-40 flex items-center gap-1"
                    >
                      <Check size={13} /> Confirmar
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => cancelOrder(o)}
                  disabled={actionId === o.id}
                  className="px-4 py-2 rounded-xl bg-red-50 text-red-600 text-xs font-bold hover:bg-red-100 transition disabled:opacity-40 flex items-center gap-1"
                >
                  <Trash2 size={13} /> Excluir
                </button>
              </div>
            </div>

            {showFreightRow && freightEditId === o.id && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 flex flex-col sm:flex-row sm:flex-wrap sm:items-end gap-3">
                <div className="flex-1 min-w-[180px]">
                  <label className="block text-[10px] uppercase font-bold text-zinc-600 mb-1">Valor do frete (€)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={freightFeeDraft}
                    onChange={e => {
                      const raw = String(e.target.value).replace(',', '.');
                      const parsed = Number(raw);
                      setFreightFeeDraft(Math.max(0, Number.isFinite(parsed) ? parsed : 0));
                    }}
                    className="w-full max-w-[140px] px-3 py-2 rounded-lg border border-emerald-300 text-sm font-bold text-right focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div className="text-xs text-zinc-600 pb-1 sm:flex-1">
                  <p className="mb-1 text-[11px] text-emerald-900/90 leading-snug">
                    Pedidos <strong>pendentes</strong> com entrega: combina portes no WhatsApp se for o caso,
                    depois grava o valor aqui — o total do pedido actualiza e podes confirmar o pagamento.
                  </p>
                  <span className="font-mono">
                    Itens: €{' '}
                    {(o.items || []).reduce(
                      (s, it) => s + Number(it.unit_price || 0) * Number(it.quantity || 0),
                      0
                    ).toFixed(2)}{' '}
                    + Frete: € {freightFeeDraft.toFixed(2)} ={' '}
                    <strong className="text-zinc-900">
                      €{' '}
                      {(
                        (o.items || []).reduce(
                          (s, it) => s + Number(it.unit_price || 0) * Number(it.quantity || 0),
                          0
                        ) + freightFeeDraft
                      ).toFixed(2)}
                    </strong>
                  </span>
                </div>
                <div className="flex gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setFreightEditId(null)}
                    disabled={actionId === o.id}
                    className="px-4 py-2 rounded-xl bg-zinc-200 text-zinc-800 text-xs font-bold hover:bg-zinc-300 transition disabled:opacity-40"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={() => saveFreight(o)}
                    disabled={actionId === o.id}
                    className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 transition disabled:opacity-40"
                  >
                    {actionId === o.id ? 'A guardar...' : 'Guardar frete'}
                  </button>
                </div>
              </div>
            )}
            </div>
          );
        })}
      </div>

      {completing && (
        <CompleteItemsModal
          order={completing}
          onClose={() => setCompleting(null)}
          onConfirm={(items) => confirmOrder(completing, items)}
          isSubmitting={actionId === completing.id}
        />
      )}

    </div>
  );
}

function Select({
  label, value, onChange, options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { v: string; l: string }[];
}) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-[10px] uppercase font-bold text-zinc-400">{label}</span>
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        className="text-xs px-3 py-2 rounded-xl border border-gray-200 bg-white focus:outline-none focus:ring-2 focus:ring-black"
      >
        {options.map(o => (
          <option key={o.v} value={o.v}>{o.l}</option>
        ))}
      </select>
    </div>
  );
}

function CompleteItemsModal({
  order, onClose, onConfirm, isSubmitting,
}: {
  order: Order;
  onClose: () => void;
  onConfirm: (items: any[]) => void;
  isSubmitting: boolean;
}) {
  const [variants, setVariants] = useState<Variant[]>([]);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<CartLine[]>([]);

  useEffect(() => {
    api.get(`/products${search ? `?search=${encodeURIComponent(search)}` : ''}`)
      .then(r => setVariants(Array.isArray(r.data) ? r.data : []))
      .catch(() => {});
  }, [search]);

  const add = (v: Variant) => {
    if (Number(v.stock) <= 0) return;
    setPicked(prev => {
      const idx = prev.findIndex(p => p.sku === v.sku);
      if (idx >= 0) {
        const u = [...prev];
        if (u[idx].quantity >= Number(v.stock)) return prev;
        u[idx] = { ...u[idx], quantity: u[idx].quantity + 1 };
        return u;
      }
      return [
        ...prev,
        { sku: v.sku, name: v.name, color: v.color, size: v.size,
          unit_price: Number(v.price) || 0, quantity: 1, max_stock: Number(v.stock) },
      ];
    });
  };

  const total = picked.reduce((a, l) => a + l.unit_price * l.quantity, 0);

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-[32px] w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="p-6 border-b border-gray-50 flex items-center justify-between">
          <div>
            <h3 className="font-bold text-lg">Completar itens — Pedido #{order.id}</h3>
            <p className="text-xs text-zinc-500">Total declarado: € {Number(order.total_amount).toFixed(2)}</p>
          </div>
          <button onClick={onClose} className="text-zinc-400 hover:text-black"><X size={18} /></button>
        </div>

        <div className="p-6 border-b border-gray-50">
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Pesquisar produto..."
            className="w-full px-4 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-black"
          />
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 gap-2 p-6 overflow-y-auto flex-1">
          {variants.slice(0, 30).map(v => {
            const out = Number(v.stock) <= 0;
            return (
              <button
                key={v.id || v.sku}
                disabled={out}
                onClick={() => add(v)}
                className={`text-left p-3 rounded-xl border text-xs ${
                  out ? 'opacity-40 cursor-not-allowed' : 'hover:border-black border-gray-100'
                }`}
              >
                <p className="font-bold truncate">{v.name}</p>
                <p className="text-[10px] text-zinc-400">{v.color} | {v.size}</p>
                <p className="font-mono font-black mt-1">€ {Number(v.price || 0).toFixed(2)}</p>
                <p className="text-[10px] text-zinc-500">stock {v.stock}</p>
              </button>
            );
          })}
        </div>

        <div className="border-t border-gray-50 p-6 space-y-2 max-h-60 overflow-y-auto">
          {picked.length === 0 && <p className="text-xs text-zinc-400">Adiciona pelo menos 1 item.</p>}
          {picked.map(l => (
            <div key={l.sku} className="flex items-center gap-2 text-sm">
              <span className="flex-1">
                <strong>{l.name}</strong> <span className="text-zinc-400">({l.sku})</span>
              </span>
              <input
                type="number"
                min={1}
                max={l.max_stock}
                value={l.quantity}
                onChange={e =>
                  setPicked(prev =>
                    prev.map(p =>
                      p.sku === l.sku
                        ? { ...p, quantity: Math.min(l.max_stock, Math.max(1, parseInt(e.target.value) || 1)) }
                        : p
                    )
                  )
                }
                className="w-16 px-2 py-1 border border-gray-200 rounded-lg text-sm"
              />
              <span className="font-mono font-bold w-20 text-right">€ {(l.unit_price * l.quantity).toFixed(2)}</span>
              <button onClick={() => setPicked(prev => prev.filter(p => p.sku !== l.sku))} className="text-zinc-400 hover:text-red-500">
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>

        <div className="border-t border-gray-50 p-6 flex items-center justify-between">
          <div>
            <p className="text-xs text-zinc-400">Total calculado</p>
            <p className="text-xl font-black font-mono">€ {total.toFixed(2)}</p>
          </div>
          <div className="flex gap-2">
            <button onClick={onClose} className="px-4 py-2.5 rounded-xl bg-zinc-100 text-sm font-bold">Cancelar</button>
            <button
              disabled={picked.length === 0 || isSubmitting}
              onClick={() => onConfirm(picked.map(l => ({ sku: l.sku, quantity: l.quantity, unit_price: l.unit_price })))}
              className="px-5 py-2.5 rounded-xl bg-emerald-500 text-white text-sm font-bold hover:bg-emerald-600 disabled:opacity-40"
            >
              {isSubmitting ? 'A confirmar...' : 'Confirmar Pagamento'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// =============================================================
// CustomerCombobox — dropdown com pesquisa
// =============================================================
function CustomerCombobox({
  customers, query, setQuery, selected, onSelect, onClear,
}: {
  customers: Customer[];
  query: string;
  setQuery: (q: string) => void;
  selected: Customer | null;
  onSelect: (c: Customer) => void;
  onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = React.useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onClickOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onClickOutside);
    return () => window.removeEventListener('mousedown', onClickOutside);
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(c =>
      (c.full_name || '').toLowerCase().includes(q)
      || (c.whatsapp_number || '').toLowerCase().includes(q)
      || (c.email || '').toLowerCase().includes(q)
    );
  }, [customers, query]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-sm transition ${
          selected ? 'bg-zinc-50 border-gray-200' : 'bg-white border-gray-200 hover:border-black'
        }`}
      >
        {selected ? (
          <div className="flex-1 text-left min-w-0">
            <p className="font-bold truncate">{selected.full_name || 'Sem nome'}</p>
            <p className="text-xs text-zinc-500 font-mono truncate">{selected.whatsapp_number}</p>
          </div>
        ) : (
          <span className="text-zinc-400">Selecionar cliente…</span>
        )}
        {selected ? (
          <X
            size={14}
            onClick={(e) => { e.stopPropagation(); onClear(); }}
            className="text-zinc-400 hover:text-black shrink-0"
          />
        ) : (
          <span className="text-zinc-400 text-xs shrink-0">▼</span>
        )}
      </button>

      {open && (
        <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-xl shadow-xl overflow-hidden">
          <div className="p-2 border-b border-gray-100">
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
              <input
                autoFocus
                type="text"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Procurar por nome, número ou email…"
                className="w-full pl-7 pr-2 py-2 text-xs rounded-lg border border-gray-200 focus:outline-none focus:ring-1 focus:ring-black"
              />
            </div>
          </div>
          <div className="max-h-64 overflow-y-auto">
            {filtered.length === 0 ? (
              <p className="text-xs text-zinc-400 text-center py-6">Nenhum cliente encontrado.</p>
            ) : filtered.map(c => (
              <button
                key={c.id}
                onClick={() => { onSelect(c); setOpen(false); }}
                className={`w-full text-left px-3 py-2 text-sm hover:bg-zinc-50 border-b last:border-b-0 border-gray-100 ${
                  selected?.id === c.id ? 'bg-emerald-50' : ''
                }`}
              >
                <p className="font-bold truncate">{c.full_name || 'Sem nome'}</p>
                <p className="text-[11px] text-zinc-500 font-mono">{c.whatsapp_number}</p>
                {c.email && <p className="text-[11px] text-zinc-400 truncate">{c.email}</p>}
              </button>
            ))}
          </div>
          <div className="px-3 py-2 border-t border-gray-100 bg-zinc-50/50 text-[10px] text-zinc-500 flex justify-between">
            <span>{filtered.length} de {customers.length}</span>
            <span>Cliente é obrigatório</span>
          </div>
        </div>
      )}
    </div>
  );
}

// =============================================================
// OrderDetailsModal — visualização completa do pedido
// =============================================================
function OrderDetailsModal({
  orderId, onClose, toast, ship2uBusyOrderId, onPickupNotified, onMarkPickupCollected, onMarkExpedited, onRunShip2uCypress, onShip,
}: {
  orderId: number;
  onClose: () => void;
  toast: (t: 'success' | 'error', m: string) => void;
  ship2uBusyOrderId?: number | null;
  onPickupNotified?: () => void;
  onMarkPickupCollected?: (o: Order) => Promise<void>;
  onMarkExpedited?: (o: Order) => void | Promise<void>;
  /** Automação Ship2U no servidor (Cypress); só pedidos expedidos com entrega. */
  onRunShip2uCypress?: (o: Order, variant?: 'default' | 'sem_retirada') => void | Promise<void>;
  /** Marcar envio CTT (só com estado expedido). */
  onShip?: (o: Order) => void | Promise<void>;
}) {
  const router = useRouter();
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [pickupBusy, setPickupBusy] = useState(false);
  const [collectBusy, setCollectBusy] = useState(false);
  const [shipBusy, setShipBusy] = useState(false);
  const [expedirBusy, setExpedirBusy] = useState(false);
  const [ship2uCypressBusy, setShip2uCypressBusy] = useState(false);
  const [stripeLinkBusy, setStripeLinkBusy] = useState(false);
  const [stripeLinkUrl, setStripeLinkUrl] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api.get(`/${orderId}`)
      .then((res) => {
        if (!alive) return;
        const d = res.data as Order & { customer_notes?: string | null };
        setOrder({
          ...d,
          customer_notes:
            d.customer_notes != null && String(d.customer_notes).trim() !== ''
              ? String(d.customer_notes).trim()
              : null,
        });
      })
      .catch(err => { if (alive) setError(err?.response?.data?.error || 'Erro ao carregar pedido'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [orderId, reload]);

  const itemsTotal = useMemo(() => {
    if (!order?.items) return 0;
    return order.items.reduce(
      (acc, it) => acc + Number(it.unit_price || 0) * Number(it.quantity || 0), 0
    );
  }, [order]);

  return (
    <>
      <div
        className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4 animate-in fade-in"
        onClick={onClose}
      >
      <div
        onClick={e => e.stopPropagation()}
        className="bg-white rounded-[32px] w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95"
      >
        <div className="p-6 border-b border-gray-50 flex items-center justify-between">
          <div>
            <h3 className="font-black text-xl">Pedido #{orderId}</h3>
            <p className="text-xs text-zinc-500">Detalhes completos do pedido</p>
          </div>
          <button onClick={onClose} className="text-zinc-400 hover:text-black p-2 rounded-lg hover:bg-zinc-50">
            <X size={20} />
          </button>
        </div>

        {loading && (
          <div className="flex-1 flex items-center justify-center py-16">
            <RefreshCw className="animate-spin text-zinc-400" size={24} />
          </div>
        )}

        {error && (
          <div className="p-8 text-center">
            <AlertCircle className="mx-auto text-red-500 mb-2" size={32} />
            <p className="text-sm text-red-600 font-bold">{error}</p>
          </div>
        )}

        {order && !loading && (
          <div className="flex-1 overflow-y-auto p-6 space-y-5">
            {/* Status + meta */}
            <div className="flex flex-wrap items-center gap-2">
              <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase ${statusBadge(order.status)}`}>
                {order.status.replace('_', ' ')}
              </span>
              <span className="text-[10px] uppercase font-bold bg-zinc-100 text-zinc-600 px-2 py-1 rounded-full">
                {order.origin || 'manual'}
              </span>
              <span className="text-[10px] uppercase font-bold bg-zinc-100 text-zinc-600 px-2 py-1 rounded-full">
                {order.payment_method || '—'}
              </span>
              {order.is_delivery && (
                <span className="text-[10px] uppercase font-black bg-emerald-100 text-emerald-700 px-2 py-1 rounded-full flex items-center gap-1">
                  <Package size={10} /> Entrega
                </span>
              )}
              {isWebsiteStorePickup(order) && (
                <span
                  title="Levantamento na loja"
                  className="text-[10px] uppercase font-black bg-violet-100 text-violet-800 px-2 py-1 rounded-full flex items-center gap-1"
                >
                  <Store size={10} /> Na loja
                </span>
              )}
              <span className="text-[11px] text-zinc-500 ml-auto flex items-center gap-1">
                <Calendar size={12} />
                {new Date(order.created_at).toLocaleString('pt-PT')}
              </span>
            </div>

            {order.pickup_ready_notified_at && isWebsiteStorePickup(order) && order.status === 'expedido' && (
              <div className="flex items-start gap-2 rounded-xl bg-teal-50 border border-teal-100 px-4 py-3 text-sm font-bold text-teal-900">
                <PackageCheck size={18} className="shrink-0 text-teal-600 mt-0.5" />
                <div>
                  Cliente já foi notificado para levantar na loja.
                  <p className="text-xs font-semibold text-teal-800/80 mt-1">
                    {new Date(order.pickup_ready_notified_at).toLocaleString('pt-PT')}
                  </p>
                </div>
              </div>
            )}

            {order.status === 'entregue' && isWebsiteStorePickup(order) && (
              <div className="flex items-start gap-2 rounded-xl bg-emerald-50 border border-emerald-100 px-4 py-3 text-sm font-bold text-emerald-900">
                <CheckCircle2 size={18} className="shrink-0 text-emerald-600 mt-0.5" />
                <div>
                  Levantamento na loja confirmado.
                  {order.pickup_collected_at && (
                    <p className="text-xs font-semibold text-emerald-800/80 mt-1">
                      {new Date(order.pickup_collected_at).toLocaleString('pt-PT')}
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Cliente */}
            <div className="bg-zinc-50 rounded-2xl p-4 space-y-1">
              <p className="text-[10px] uppercase font-black text-zinc-500 mb-2">Cliente</p>
              <p className="font-bold">{order.full_name || '— sem nome —'}</p>
              {order.whatsapp_number && (
                <p className="text-xs text-zinc-600 font-mono flex items-center gap-1.5">
                  <Phone size={11} className="text-zinc-400" /> {order.whatsapp_number}
                </p>
              )}
              {order.email && (
                <p className="text-xs text-zinc-600 flex items-center gap-1.5">
                  <Mail size={11} className="text-zinc-400" /> {order.email}
                </p>
              )}
              {order.address && (
                <p className="text-xs text-zinc-600 flex items-start gap-1.5">
                  <MapPin size={11} className="text-zinc-400 mt-0.5" /> {order.address}
                </p>
              )}
              {order.customer_notes?.trim() && (
                <div className="mt-2 pt-2 border-t border-zinc-200">
                  <p className="text-[10px] uppercase font-black text-zinc-500 mb-1 flex items-center gap-1">
                    <StickyNote size={11} className="text-zinc-400" /> Notas do cliente
                  </p>
                  <p className="text-xs text-zinc-700 whitespace-pre-wrap">{order.customer_notes.trim()}</p>
                </div>
              )}
            </div>

            {/* Items */}
            <div>
              <p className="text-[10px] uppercase font-black text-zinc-500 mb-2">
                Itens ({order.items?.length || 0})
              </p>
              {(!order.items || order.items.length === 0) ? (
                <p className="text-sm text-zinc-400 italic py-4 text-center bg-zinc-50 rounded-xl">
                  Pedido sem itens registados.
                </p>
              ) : (
                <div className="border border-gray-100 rounded-2xl overflow-hidden divide-y divide-gray-50">
                  {order.items.map(it => (
                    <div key={it.id} className="p-3 flex items-center gap-3">
                      <Package size={16} className="text-zinc-400 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-bold truncate">
                          {it.product_name || it.sku}
                        </p>
                        <p className="text-[10px] text-zinc-400 uppercase">
                          {it.color || '—'} | {it.size || '—'} • <code className="font-mono">{it.sku}</code>
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-mono font-black">{it.quantity}×</p>
                        <p className="text-[11px] text-zinc-500">€ {Number(it.unit_price || 0).toFixed(2)}</p>
                      </div>
                      <div className="w-20 text-right shrink-0">
                        <p className="text-sm font-mono font-black">
                          € {(Number(it.unit_price || 0) * Number(it.quantity || 0)).toFixed(2)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Totais */}
            <div className="bg-black text-white rounded-2xl p-4 space-y-2">
              <div className="flex items-center justify-between pb-2 border-b border-white/20">
                <p className="text-[10px] uppercase font-bold opacity-60">Subtotal (itens)</p>
                <p className="text-sm font-mono">€ {itemsTotal.toFixed(2)}</p>
              </div>

              {Number(order.discount_amount || 0) > 0.004 && (
                <div className="flex items-center justify-between pb-2 border-b border-white/20">
                  <p className="text-[10px] uppercase font-bold opacity-60">
                    Desconto
                    {order.coupon_code ? (
                      <span className="ml-1 font-mono normal-case text-emerald-300">
                        ({String(order.coupon_code)})
                      </span>
                    ) : null}
                  </p>
                  <p className="text-sm font-mono text-emerald-300">
                    − € {Number(order.discount_amount || 0).toFixed(2)}
                  </p>
                </div>
              )}
              
              {order.is_delivery && Number(order.shipping_fee || 0) > 0 && (
                <div className="flex items-center justify-between pb-2 border-b border-white/20">
                  <div className="flex items-center gap-2">
                    <p className="text-[10px] uppercase font-bold opacity-60">Taxa de entrega</p>
                    <span className="text-[8px] bg-emerald-500 text-white px-2 py-0.5 rounded-full">Entrega</span>
                  </div>
                  <p className="text-sm font-mono">€ {Number(order.shipping_fee || 0).toFixed(2)}</p>
                </div>
              )}

              {isWebsiteStorePickup(order) && (
                <div className="flex items-center justify-between pb-2 border-b border-white/20">
                  <div className="flex items-center gap-2">
                    <p className="text-[10px] uppercase font-bold opacity-60">Forma de entrega</p>
                    <span className="text-[8px] bg-violet-500 text-white px-2 py-0.5 rounded-full">Na loja</span>
                  </div>
                  <p className="text-sm font-mono opacity-80">—</p>
                </div>
              )}
              
              <div className="flex items-center justify-between pt-1">
                <p className="text-[10px] uppercase font-bold opacity-60">Total do pedido</p>
                <p className="text-3xl font-black font-mono">€ {Number(order.total_amount).toFixed(2)}</p>
              </div>

              {(() => {
                const disc = Number(order.discount_amount || 0);
                const ship = Number(order.shipping_fee || 0);
                const expected = itemsTotal - disc + ship;
                return Math.abs(Number(order.total_amount) - expected) > 0.02 ? (
                <p className="text-[10px] text-amber-300 mt-2 pt-2 border-t border-amber-400/30">
                  ⚠ Soma (itens − desconto + entrega) difere do total declarado.
                </p>
                ) : null;
              })()}
            </div>
          </div>
        )}

        <div className="p-4 border-t border-gray-50 flex flex-wrap items-center justify-end gap-2">
          {order && !loading
            && order.status === 'aguardando_pagamento'
            && canUseStripeLink(order)
            && String(order.payment_method || '').trim().toLowerCase() === 'stripe' && (
            <button
              type="button"
              disabled={stripeLinkBusy}
              title="Gera sessão Stripe e mostra o link para copiar ou abrir num separador"
              onClick={async () => {
                setStripeLinkBusy(true);
                try {
                  const stripeRes = await api.post<{ checkout_url: string }>(
                    `/${order.id}/stripe-checkout-session`,
                  );
                  const url = String(stripeRes.data.checkout_url || '').trim();
                  if (url && /^https:\/\//i.test(url)) {
                    setStripeLinkUrl(url);
                    toast(
                      'success',
                      `Link gerado — pedido #${order.id} aguarda pagamento Stripe. Copia o URL no ecrã.`,
                    );
                  } else {
                    toast('error', 'O Stripe devolveu um link inválido. Tenta novamente.');
                  }
                } catch (err: unknown) {
                  const msg =
                    (err as { response?: { data?: { error?: string } } })?.response?.data?.error
                    || 'Não foi possível gerar o link Stripe.';
                  toast('error', msg);
                } finally {
                  setStripeLinkBusy(false);
                }
              }}
              className="px-5 py-2.5 rounded-xl bg-violet-600 text-white text-sm font-bold hover:bg-violet-700 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2"
            >
              {stripeLinkBusy ? <RefreshCw className="animate-spin" size={16} /> : <CreditCard size={16} />}
              Pagamento Stripe
            </button>
          )}
          {order && !loading && order.status === 'expedido' && isWebsiteStorePickup(order) && onMarkPickupCollected && (
            <button
              type="button"
              disabled={collectBusy}
              title="Regista que o cliente já recolheu os artigos na loja"
              onClick={async () => {
                setCollectBusy(true);
                try {
                  await onMarkPickupCollected(order);
                  setReload((k) => k + 1);
                  onPickupNotified?.();
                } catch {
                  /* erro já tratado pelo handler / toast */
                } finally {
                  setCollectBusy(false);
                }
              }}
              className="px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2"
            >
              {collectBusy ? <RefreshCw className="animate-spin" size={16} /> : <CheckCircle2 size={16} />}
              Marcar como retirado na loja
            </button>
          )}
          {order && !loading && order.status === 'expedido' && isWebsiteStorePickup(order) && !order.pickup_ready_notified_at && (
            <button
              type="button"
              disabled={pickupBusy || !order.email?.trim()}
              title={!order.email?.trim() ? 'Este pedido não tem email — não é possível notificar pelo correio.' : 'Envia ao cliente um email para levantamento na loja'}
              onClick={async () => {
                setPickupBusy(true);
                try {
                  await api.post(`/${order.id}/pickup-ready`);
                  toast('success', `Email enviado — pedido #${order.id} liberado para levantamento na loja.`);
                  setReload((k) => k + 1);
                  onPickupNotified?.();
                } catch (err: any) {
                  toast('error', err?.response?.data?.error || 'Erro ao enviar email de levantamento');
                } finally {
                  setPickupBusy(false);
                }
              }}
              className="px-5 py-2.5 rounded-xl bg-violet-600 text-white text-sm font-bold hover:bg-violet-700 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2"
            >
              {pickupBusy ? <RefreshCw className="animate-spin" size={16} /> : <PackageCheck size={16} />}
              Libertar p/ levantamento
            </button>
          )}
          {order && !loading && canCreateTroca(order) && (
            <button
              type="button"
              title="Inicia uma troca: devolve artigos deste pedido e adiciona novos."
              onClick={() => {
                onClose();
                router.push(`/dashboard/troca/${order.id}`);
              }}
              className="px-5 py-2.5 rounded-xl bg-violet-600 text-white text-sm font-bold hover:bg-violet-700 flex items-center gap-2"
            >
              <RotateCcw size={16} />
              Trocar
            </button>
          )}
          {order && !loading && canExpedirOrPrintOrder(order) && onMarkExpedited && (
            <button
              type="button"
              disabled={expedirBusy}
              title={
                order.status === 'pago' && !isPhysicalStoreTakeaway(order) && !isTrocaOrder(order)
                  ? 'Passa a «Expedido» e abre o romaneio. Entrega: depois Ship2U / CTT.'
                  : 'Abre o romaneio para reimprimir.'
              }
              onClick={async () => {
                setExpedirBusy(true);
                try {
                  await onMarkExpedited(order);
                  setReload((k) => k + 1);
                  onPickupNotified?.();
                } finally {
                  setExpedirBusy(false);
                }
              }}
              className="px-5 py-2.5 rounded-xl bg-amber-500 text-white text-sm font-bold hover:bg-amber-600 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2"
            >
              {expedirBusy ? <RefreshCw className="animate-spin" size={16} /> : <Printer size={16} />}
              {expedirBusy
                ? (isPhysicalStoreTakeaway(order) ? 'A imprimir…' : 'A expedir…')
                : order.status === 'pago' && !isPhysicalStoreTakeaway(order) && !isTrocaOrder(order)
                  ? 'Expedir pedido (imprimir)'
                  : 'Imprimir recibo'}
            </button>
          )}
          {order && !loading && order.status === 'expedido' && isHomeDeliveryOrder(order) && onRunShip2uCypress && (
            <>
              <button
                type="button"
                disabled={ship2uCypressBusy || ship2uBusyOrderId === order.id}
                title="Automação Ship2U com recolha agendada. Não muda o estado do pedido aqui; depois de postar usa «Enviar via CTT»."
                onClick={async () => {
                  setShip2uCypressBusy(true);
                  try {
                    await onRunShip2uCypress(order, 'default');
                    setReload((k) => k + 1);
                    onPickupNotified?.();
                  } finally {
                    setShip2uCypressBusy(false);
                  }
                }}
                className="px-5 py-2.5 rounded-xl bg-slate-800 text-white text-sm font-bold hover:bg-slate-900 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2"
              >
                {ship2uCypressBusy ? <RefreshCw className="animate-spin" size={16} /> : <Bot size={16} />}
                {ship2uCypressBusy ? 'Ship2U em execução…' : 'Ship2U'}
              </button>
              <button
                type="button"
                disabled={ship2uCypressBusy || ship2uBusyOrderId === order.id}
                title="Automação Ship2U sem recolha (cliente / loja entrega ao estafeta)."
                onClick={async () => {
                  setShip2uCypressBusy(true);
                  try {
                    await onRunShip2uCypress(order, 'sem_retirada');
                    setReload((k) => k + 1);
                    onPickupNotified?.();
                  } finally {
                    setShip2uCypressBusy(false);
                  }
                }}
                className="px-5 py-2.5 rounded-xl bg-slate-700 text-white text-sm font-bold hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2"
              >
                {ship2uCypressBusy ? <RefreshCw className="animate-spin" size={16} /> : <Bot size={16} />}
                {ship2uCypressBusy ? 'A executar…' : 'Ship2U Sem Retirada'}
              </button>
            </>
          )}
          {order && !loading && order.status === 'expedido' && !isTrocaOrder(order) && onShip && (
            <button
              type="button"
              disabled={shipBusy}
              title="Depois de postar o pacote — marca como enviado (CTT)."
              onClick={async () => {
                setShipBusy(true);
                try {
                  await onShip(order);
                  setReload((k) => k + 1);
                  onPickupNotified?.();
                } finally {
                  setShipBusy(false);
                }
              }}
              className="px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2"
            >
              {shipBusy ? <RefreshCw className="animate-spin" size={16} /> : <Send size={16} />}
              Enviar via CTT
            </button>
          )}
          <button
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl bg-zinc-100 text-sm font-bold hover:bg-zinc-200"
          >
            Fechar
          </button>
        </div>
      </div>
      </div>

      <StripeCheckoutLinkModal
        open={Boolean(stripeLinkUrl)}
        onClose={() => setStripeLinkUrl(null)}
        orderId={orderId}
        totalEur={Number(order?.total_amount ?? 0)}
        checkoutUrl={stripeLinkUrl ?? ''}
        customerHint={order?.full_name?.trim() || order?.whatsapp_number || null}
      />
    </>
  );
}
