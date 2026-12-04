import React from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BarChart3,
  Bot,
  CalendarCheck,
  CalendarClock,
  ChevronRight,
  CreditCard,
  FileText,
  History,
  Landmark,
  SlidersHorizontal,
  Target,
  Trophy,
} from 'lucide-react';
import type { AppRoute } from './DashboardPage';

interface MorePageProps {
  onNavigate: (route: AppRoute) => void;
}

const MENU_ITEMS: Array<{
  route: AppRoute;
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  highlight?: boolean;
}> = [
  {
    route: 'assistant',
    title: 'Assistente Financeiro',
    subtitle: 'Conversa inteligente, diagnóstico mensal, reserva e simulações',
    icon: Bot,
    highlight: true,
  },
  {
    route: 'journey',
    title: 'Jornada Grana GO',
    subtitle: 'Mascote Casco, níveis, XP, desafios e medalhas',
    icon: Trophy,
    highlight: true,
  },
  {
    route: 'accounts',
    title: 'Contas e Saldos',
    subtitle: 'Saldos individuais, nova conta e transferências',
    icon: Landmark,
  },
  {
    route: 'receipts',
    title: 'Comprovantes',
    subtitle: 'Leitura inteligente, anexos e consulta de recibos',
    icon: FileText,
  },
  {
    route: 'history',
    title: 'Histórico financeiro',
    subtitle: 'Consulta por mês, ano, categoria e busca',
    icon: History,
  },
  {
    route: 'cards',
    title: 'Cartões de crédito',
    subtitle: 'Faturas abertas, fechadas, limites e parcelas',
    icon: CreditCard,
  },
  {
    route: 'payables',
    title: 'Contas a pagar',
    subtitle: 'Vencidas, vencendo hoje e compromissos futuros',
    icon: CalendarClock,
  },
  {
    route: 'receivables',
    title: 'Contas a receber',
    subtitle: 'Recebimentos previstos e confirmados',
    icon: CalendarCheck,
  },
  {
    route: 'planning',
    title: 'Orçamentos / Planejamento',
    subtitle: 'Limites mensais com alertas de 70%, 90% e 100%',
    icon: Target,
  },
  {
    route: 'reports',
    title: 'Relatórios e Gráficos',
    subtitle: 'Evolução de saldo, economias, XP e exportação CSV/JSON',
    icon: BarChart3,
  },
  {
    route: 'incomes',
    title: 'Receitas',
    subtitle: 'Consultar, editar e gerenciar entradas',
    icon: ArrowDownLeft,
  },
  {
    route: 'expenses',
    title: 'Despesas',
    subtitle: 'Consultar, editar e gerenciar gastos',
    icon: ArrowUpRight,
  },
  {
    route: 'settings',
    title: 'Configurações',
    subtitle: 'Conta, padrões, código de recuperação e backup',
    icon: SlidersHorizontal,
  },
];

export function MorePage({ onNavigate }: MorePageProps) {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0B3B2B]">Mais opções</h1>
        <p className="text-sm text-slate-500 mt-1">Acesse todos os módulos do GRANA GO.</p>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
        {MENU_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.route}
              type="button"
              onClick={() => onNavigate(item.route)}
              className={`w-full min-h-[68px] px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors first:rounded-t-2xl last:rounded-b-2xl ${
                item.highlight
                  ? 'bg-gradient-to-r from-emerald-50 to-amber-50/50 hover:from-emerald-100/70'
                  : 'hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    item.highlight
                      ? 'bg-[#0B3B2B] text-[#D4AF37]'
                      : 'bg-slate-100 text-[#0B3B2B]'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="font-display font-bold text-sm text-[#0B3B2B]">{item.title}</p>
                  <p className="text-xs text-slate-500 truncate mt-0.5">{item.subtitle}</p>
                </div>
              </div>
              <ChevronRight className="w-5 h-5 text-slate-400 shrink-0" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
