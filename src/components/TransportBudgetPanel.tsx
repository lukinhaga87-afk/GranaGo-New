import React, { useState } from 'react';
import {
  AlertTriangle,
  Car,
  CheckCircle2,
  Fuel,
  Info,
  Landmark,
  Lock,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Wrench,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import { useToast } from '../context/ToastContext';
import { BottomSheetModal } from './BottomSheetModal';
import { CurrencyInput } from './CurrencyInput';
import { formatBRL, parseCurrencyInput } from '../utils/format';
import type { TransportBudgetIntelligence } from '../types/finance';

interface TransportBudgetPanelProps {
  data: TransportBudgetIntelligence;
  onUpdated: (next: TransportBudgetIntelligence) => void;
  onAskAssistant?: (question: string) => void;
}

function toInputMoney(val: number | null | undefined): string {
  if (!val || val <= 0) return '';
  return val.toFixed(2).replace('.', ',');
}

export function TransportBudgetPanel({
  data,
  onUpdated,
  onAskAssistant,
}: TransportBudgetPanelProps) {
  const { showToast } = useToast();

  // Config modal state (financing contract + provisions)
  const [configOpen, setConfigOpen] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [refBudgetInput, setRefBudgetInput] = useState('');
  const [finAmountInput, setFinAmountInput] = useState('');
  const [finDueDayInput, setFinDueDayInput] = useState('');
  const [finRemainingInput, setFinRemainingInput] = useState('');
  const [finNotesInput, setFinNotesInput] = useState('');
  const [maintProvInput, setMaintProvInput] = useState('');
  const [maintBalInput, setMaintBalInput] = useState('');
  const [extraProvInput, setExtraProvInput] = useState('');
  const [extraBalInput, setExtraBalInput] = useState('');

  // Assisted distribution approval modal state
  const [approveOpen, setApproveOpen] = useState(false);
  const [approving, setApproving] = useState(false);
  const [propFinInput, setPropFinInput] = useState('');
  const [propFuelInput, setPropFuelInput] = useState('');
  const [propMaintInput, setPropMaintInput] = useState('');
  const [propMaintProvInput, setPropMaintProvInput] = useState('');

  const openConfigModal = () => {
    setRefBudgetInput(toInputMoney(data.totalBudgetReference));
    setFinAmountInput(toInputMoney(data.subcategories.financing.currentMonthAmount));
    setFinDueDayInput(data.subcategories.financing.dueDay ? String(data.subcategories.financing.dueDay) : '');
    setFinRemainingInput(
      data.subcategories.financing.remainingInstallments !== null
        ? String(data.subcategories.financing.remainingInstallments)
        : '',
    );
    setFinNotesInput(data.subcategories.financing.contractNotes || '');
    setMaintProvInput(toInputMoney(data.subcategories.maintenance.monthlyProvision));
    setMaintBalInput(toInputMoney(data.subcategories.maintenance.accumulatedProvisionBalance));
    setExtraProvInput(toInputMoney(data.provisions.extraordinaryProvision.monthlyProvision));
    setExtraBalInput(toInputMoney(data.provisions.extraordinaryProvision.accumulatedBalance));
    setConfigOpen(true);
  };

  const openApproveModal = () => {
    setPropFinInput(toInputMoney(data.distributionProposal.financingLimit));
    setPropFuelInput(toInputMoney(data.distributionProposal.fuelLimit));
    setPropMaintInput(toInputMoney(data.distributionProposal.maintenanceLimit));
    setPropMaintProvInput(
      toInputMoney(
        data.subcategories.maintenance.monthlyProvision > 0
          ? data.subcategories.maintenance.monthlyProvision
          : data.distributionProposal.suggestedMaintenanceProvision,
      ),
    );
    setApproveOpen(true);
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    try {
      const dueDay = finDueDayInput.trim() ? Number(finDueDayInput) : null;
      const remInst = finRemainingInput.trim() ? Number(finRemainingInput) : null;
      const updated = await apiRequest<TransportBudgetIntelligence>('/api/transport/profile', {
        method: 'PUT',
        body: JSON.stringify({
          month: data.month,
          totalBudgetReference: parseCurrencyInput(refBudgetInput) || 1650,
          financingMonthlyAmount: finAmountInput.trim() ? parseCurrencyInput(finAmountInput) : null,
          financingDueDay: dueDay,
          financingRemainingInstallments: remInst,
          financingContractNotes: finNotesInput.trim(),
          maintenanceProvisionMonthly: parseCurrencyInput(maintProvInput),
          maintenanceProvisionBalance: parseCurrencyInput(maintBalInput),
          extraordinaryProvisionMonthly: parseCurrencyInput(extraProvInput),
          extraordinaryProvisionBalance: parseCurrencyInput(extraBalInput),
        }),
      });
      onUpdated(updated);
      setConfigOpen(false);
      showToast('Parâmetros do veículo e provisões atualizados.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao atualizar parâmetros de transporte.', 'error');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleApproveDistribution = async (e: React.FormEvent) => {
    e.preventDefault();
    setApproving(true);
    try {
      const finLim = parseCurrencyInput(propFinInput);
      const fuelLim = parseCurrencyInput(propFuelInput);
      const maintLim = parseCurrencyInput(propMaintInput);
      const maintProv = parseCurrencyInput(propMaintProvInput);

      const updated = await apiRequest<TransportBudgetIntelligence>(
        '/api/transport/approve-distribution',
        {
          method: 'POST',
          body: JSON.stringify({
            month: data.month,
            confirmed: true,
            financingLimit: finLim,
            fuelLimit: fuelLim,
            maintenanceLimit: maintLim,
            maintenanceProvisionMonthly: maintProv,
            totalBudgetReference: Math.max(data.totalBudgetReference, finLim + fuelLim + maintLim),
          }),
        },
      );
      onUpdated(updated);
      setApproveOpen(false);
      showToast('Distribuição de Transporte aprovada e aplicada com sucesso.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao aprovar distribuição.', 'error');
    } finally {
      setApproving(false);
    }
  };

  const { financing, fuel, maintenance } = data.subcategories;
  const { totals, distributionProposal, provisions } = data;
  const proposedSumLive =
    parseCurrencyInput(propFinInput) +
    parseCurrencyInput(propFuelInput) +
    parseCurrencyInput(propMaintInput);

  return (
    <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#0B3B2B] text-[#D4AF37] flex items-center justify-center shrink-0">
            <Car className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base sm:text-lg font-bold text-[#0B3B2B]">
                Orçamento Inteligente de Transporte e Veículo
              </h2>
              <span className="px-2.5 py-0.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-bold font-mono text-[#14532D]">
                Ref.: {formatBRL(data.totalBudgetReference)}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Separação assistida entre Financiamento (fixo), Combustível (variável) e Manutenção (realizado + provisão preventiva).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onAskAssistant ? (
            <button
              type="button"
              onClick={() =>
                onAskAssistant(
                  'Quanto custa manter meu veículo neste mês, quanto devo reservar na provisão de manutenção e qual o impacto real sobre a minha renda?',
                )
              }
              className="min-h-[38px] px-3 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-xs font-bold text-[#14532D] inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#16A34A]" />
              <span>Analisar com IA</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={openConfigModal}
            className="min-h-[38px] px-3 rounded-xl border border-slate-200 hover:border-[#16A34A] text-xs font-bold text-[#0B3B2B] inline-flex items-center gap-1.5"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#16A34A]" />
            <span>Configurar veículo e provisões</span>
          </button>
        </div>
      </div>

      {/* Top 4 Vehicle KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
          <p className="text-[11px] font-semibold text-slate-500">Custo do veículo no mês</p>
          <p className="font-mono tabular-nums text-lg font-extrabold text-[#0B3B2B] mt-1">
            {formatBRL(totals.totalRealizedAndPendingVehicleCost)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Fixo: {formatBRL(totals.fixedVehicleCosts)} · Var.: {formatBRL(totals.variableVehicleCosts)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
          <p className="text-[11px] font-semibold text-slate-500">Impacto sobre a renda</p>
          <p
            className={`font-mono tabular-nums text-lg font-extrabold mt-1 ${
              totals.vehicleWithProvisionIncomeImpactPercent >= 35
                ? 'text-rose-600'
                : totals.vehicleWithProvisionIncomeImpactPercent >= 25
                  ? 'text-amber-600'
                  : 'text-[#0B3B2B]'
            }`}
          >
            {totals.referenceIncome > 0
              ? `${totals.vehicleIncomeImpactPercent.toFixed(1)}%`
              : '—'}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {totals.referenceIncome > 0
              ? `Com provisão: ${totals.vehicleWithProvisionIncomeImpactPercent.toFixed(1)}%`
              : 'Cadastre receitas para calcular'}
          </p>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5">
          <p className="text-[11px] font-semibold text-amber-900">Provisão de manutenção</p>
          <p className="font-mono tabular-nums text-lg font-extrabold text-amber-800 mt-1">
            {formatBRL(maintenance.monthlyProvision)}
            <span className="text-[11px] font-sans font-semibold text-amber-700 ml-1">/mês</span>
          </p>
          <p className="text-[11px] text-amber-800/80 mt-0.5">
            Sugestão: {formatBRL(maintenance.suggestedMonthlyProvision)} · Não é despesa realizada
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
          <p className="text-[11px] font-semibold text-slate-500">Referência de Transporte</p>
          <p
            className={`font-mono tabular-nums text-lg font-extrabold mt-1 ${
              totals.budgetReferenceRemaining < 0 ? 'text-rose-600' : 'text-[#16A34A]'
            }`}
          >
            {formatBRL(totals.budgetReferenceRemaining)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {totals.budgetReferenceUsedPercent.toFixed(0)}% de {formatBRL(data.totalBudgetReference)}
          </p>
        </div>
      </div>

      {/* The 3 Transport Subcategories */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
        {/* A. Financiamento */}
        <div className="rounded-xl border border-slate-200 p-4 space-y-3 flex flex-col justify-between">
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-[#0B3B2B] text-white flex items-center justify-center shrink-0">
                  <Landmark className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display font-bold text-sm text-[#0B3B2B]">
                    A. Financiamento
                  </h3>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Compromisso fixo
                  </span>
                </div>
              </div>
              <Lock className="w-4 h-4 text-slate-400 shrink-0" />
            </div>

            <div className="flex items-baseline justify-between pt-1">
              <span className="text-xs text-slate-500">Parcela no mês</span>
              <span className="font-mono tabular-nums text-lg font-extrabold text-[#0B3B2B]">
                {formatBRL(financing.currentMonthAmount)}
              </span>
            </div>

            <div className="text-xs text-slate-600 space-y-1 bg-slate-50 rounded-lg p-2.5">
              <div className="flex justify-between">
                <span>Vencimento</span>
                <strong className="font-mono text-[#0B3B2B]">
                  {financing.dueDay ? `Dia ${financing.dueDay}` : 'Não informado'}
                </strong>
              </div>
              <div className="flex justify-between">
                <span>Parcelas restantes</span>
                <strong className="font-mono text-[#0B3B2B]">
                  {financing.remainingInstallments !== null
                    ? `${financing.remainingInstallments} parcela(s)`
                    : 'Não informado'}
                </strong>
              </div>
              {financing.configuredLimit > 0 ? (
                <div className="flex justify-between">
                  <span>Limite aprovado</span>
                  <strong className="font-mono text-[#16A34A]">
                    {formatBRL(financing.configuredLimit)}
                  </strong>
                </div>
              ) : null}
            </div>
          </div>

          <p className="text-[11px] text-slate-500 leading-relaxed border-t border-slate-100 pt-2.5">
            {financing.contractProtectionNote}
          </p>
        </div>

        {/* B. Combustível */}
        <div className="rounded-xl border border-slate-200 p-4 space-y-3 flex flex-col justify-between">
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-[#0F766E] text-white flex items-center justify-center shrink-0">
                  <Fuel className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display font-bold text-sm text-[#0B3B2B]">
                    B. Combustível
                  </h3>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Despesa variável · 3 meses
                  </span>
                </div>
              </div>
              {fuel.deltaPercentVs3m !== null ? (
                <span
                  className={`text-[11px] font-mono font-bold inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md ${
                    fuel.deltaPercentVs3m >= 15
                      ? 'bg-rose-50 text-rose-700'
                      : fuel.deltaPercentVs3m <= -10
                        ? 'bg-emerald-50 text-[#14532D]'
                        : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {fuel.deltaPercentVs3m > 0 ? (
                    <TrendingUp className="w-3 h-3" />
                  ) : (
                    <TrendingDown className="w-3 h-3" />
                  )}
                  {fuel.deltaPercentVs3m > 0 ? '+' : ''}
                  {fuel.deltaPercentVs3m.toFixed(0)}%
                </span>
              ) : null}
            </div>

            <div className="flex items-baseline justify-between pt-1">
              <span className="text-xs text-slate-500">Gasto no mês</span>
              <span className="font-mono tabular-nums text-lg font-extrabold text-[#0B3B2B]">
                {formatBRL(fuel.currentMonthAmount)}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5 bg-slate-50 rounded-lg p-2.5 text-center">
              {fuel.last3Months.map((pt) => (
                <div key={pt.month}>
                  <p className="text-[10px] font-semibold text-slate-500">{pt.label}</p>
                  <p className="font-mono text-xs font-bold text-[#0B3B2B] mt-0.5">
                    {formatBRL(pt.amount)}
                  </p>
                </div>
              ))}
            </div>

            <div className="flex justify-between text-xs text-slate-600">
              <span>Média últimos 3 meses</span>
              <strong className="font-mono text-[#0B3B2B]">{formatBRL(fuel.average3m)}</strong>
            </div>
            {fuel.configuredLimit > 0 ? (
              <div className="flex justify-between text-xs text-slate-600">
                <span>Limite aprovado</span>
                <strong className="font-mono text-[#16A34A]">
                  {formatBRL(fuel.configuredLimit)}
                </strong>
              </div>
            ) : null}
          </div>

          {fuel.savingsOpportunities[0] ? (
            <p className="text-[11px] text-slate-600 leading-relaxed border-t border-slate-100 pt-2.5">
              {fuel.savingsOpportunities[0]}
            </p>
          ) : null}
        </div>

        {/* C. Manutenção */}
        <div className="rounded-xl border border-slate-200 p-4 space-y-3 flex flex-col justify-between">
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-[#D97706] text-white flex items-center justify-center shrink-0">
                  <Wrench className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display font-bold text-sm text-[#0B3B2B]">
                    C. Manutenção
                  </h3>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Revisões, pneus e peças
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-baseline justify-between pt-1">
              <span className="text-xs text-slate-500">Realizado no mês</span>
              <span className="font-mono tabular-nums text-lg font-extrabold text-[#0B3B2B]">
                {formatBRL(maintenance.realizedCurrentMonth)}
              </span>
            </div>

            <div className="text-xs text-slate-600 space-y-1 bg-amber-50/60 border border-amber-100 rounded-lg p-2.5">
              <div className="flex justify-between">
                <span>Provisão preventiva/mês</span>
                <strong className="font-mono text-amber-900">
                  {formatBRL(maintenance.monthlyProvision)}
                </strong>
              </div>
              <div className="flex justify-between">
                <span>Acumulado para manutenção</span>
                <strong className="font-mono text-[#0B3B2B]">
                  {formatBRL(maintenance.accumulatedProvisionBalance)}
                </strong>
              </div>
              <div className="flex justify-between">
                <span>Projeção em 12 meses</span>
                <strong className="font-mono text-[#0B3B2B]">
                  {formatBRL(maintenance.projectedProvision12m)}
                </strong>
              </div>
              <div className="flex justify-between">
                <span>Histórico realizado (6m)</span>
                <strong className="font-mono text-slate-700">
                  {formatBRL(maintenance.realizedLast6MonthsTotal)}
                </strong>
              </div>
            </div>
          </div>

          <p className="text-[11px] text-slate-500 leading-relaxed border-t border-slate-100 pt-2.5">
            {maintenance.provisionAccountingNote}
          </p>
        </div>
      </div>

      {/* Assisted Mode Distribution Proposal (No automatic split without approval) */}
      <div
        className={`rounded-xl border p-4 space-y-3 ${
          distributionProposal.ready
            ? 'bg-emerald-50/70 border-emerald-200'
            : 'bg-slate-50 border-slate-200'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            {distributionProposal.ready ? (
              <Sparkles className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
            ) : (
              <Info className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
            )}
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-bold text-[#0B3B2B]">
                {distributionProposal.ready
                  ? 'Proposta de distribuição individualizada pronta para aprovação (Modo Assistido)'
                  : 'Referência total mantida sem divisão automática (Modo Assistido)'}
              </p>
              <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                {distributionProposal.reason}
              </p>
            </div>
          </div>

          {distributionProposal.ready ? (
            <button
              type="button"
              onClick={openApproveModal}
              className="min-h-[40px] px-4 rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white text-xs font-bold shrink-0 transition-colors"
            >
              Revisar e aprovar limites
            </button>
          ) : null}
        </div>

        {distributionProposal.ready ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="rounded-lg bg-white border border-emerald-200/80 p-2.5">
              <span className="text-[10px] font-semibold text-slate-500 block">Financiamento</span>
              <span className="font-mono font-bold text-[#0B3B2B]">
                {formatBRL(distributionProposal.financingLimit)}
              </span>
            </div>
            <div className="rounded-lg bg-white border border-emerald-200/80 p-2.5">
              <span className="text-[10px] font-semibold text-slate-500 block">Combustível</span>
              <span className="font-mono font-bold text-[#0B3B2B]">
                {formatBRL(distributionProposal.fuelLimit)}
              </span>
            </div>
            <div className="rounded-lg bg-white border border-emerald-200/80 p-2.5">
              <span className="text-[10px] font-semibold text-slate-500 block">Manutenção</span>
              <span className="font-mono font-bold text-[#0B3B2B]">
                {formatBRL(distributionProposal.maintenanceLimit)}
              </span>
            </div>
            <div className="rounded-lg bg-white border border-emerald-200/80 p-2.5">
              <span className="text-[10px] font-semibold text-slate-500 block">Total proposto</span>
              <span
                className={`font-mono font-bold ${
                  distributionProposal.exceedsReferenceBy > 0 ? 'text-amber-700' : 'text-[#16A34A]'
                }`}
              >
                {formatBRL(distributionProposal.proposedTotal)}
              </span>
            </div>
          </div>
        ) : null}
      </div>

      {/* Separated 3-Pillar Reserve & Provisions (Section 4) */}
      <div className="rounded-xl border border-slate-200 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#16A34A]" />
            <h3 className="font-display font-bold text-sm text-[#0B3B2B]">
              Reserva Principal e Provisões Separadas
            </h3>
          </div>
          <span className="text-[11px] text-slate-500">
            Provisões comprometem o planejamento, mas não entram como despesa realizada
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="rounded-xl bg-emerald-50/60 border border-emerald-200/80 p-3.5 space-y-1">
            <p className="text-[11px] font-bold text-[#14532D] uppercase tracking-wider">
              1. Reserva principal ({provisions.mainReserve.percentTarget}%)
            </p>
            <p className="font-mono tabular-nums text-base font-extrabold text-[#16A34A]">
              {formatBRL(provisions.mainReserve.recommendedMonthly)}
              <span className="text-[11px] font-sans font-medium text-slate-600 ml-1">/mês</span>
            </p>
            <p className="text-[11px] text-slate-600">
              Acumulado: <strong className="font-mono">{formatBRL(provisions.mainReserve.accumulatedBalance)}</strong>
            </p>
          </div>

          <div className="rounded-xl bg-amber-50/50 border border-amber-200/80 p-3.5 space-y-1">
            <p className="text-[11px] font-bold text-amber-900 uppercase tracking-wider">
              2. Provisão manutenção veículo
            </p>
            <p className="font-mono tabular-nums text-base font-extrabold text-amber-800">
              {formatBRL(provisions.vehicleMaintenanceProvision.monthlyProvision)}
              <span className="text-[11px] font-sans font-medium text-slate-600 ml-1">/mês</span>
            </p>
            <p className="text-[11px] text-slate-600">
              Acumulado:{' '}
              <strong className="font-mono">
                {formatBRL(provisions.vehicleMaintenanceProvision.accumulatedBalance)}
              </strong>{' '}
              · Sug.: {formatBRL(provisions.vehicleMaintenanceProvision.suggestedMonthlyProvision)}
            </p>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-1">
            <p className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
              3. Provisão extraordinárias
            </p>
            <p className="font-mono tabular-nums text-base font-extrabold text-[#0B3B2B]">
              {formatBRL(provisions.extraordinaryProvision.monthlyProvision)}
              <span className="text-[11px] font-sans font-medium text-slate-600 ml-1">/mês</span>
            </p>
            <p className="text-[11px] text-slate-600">
              Acumulado:{' '}
              <strong className="font-mono">
                {formatBRL(provisions.extraordinaryProvision.accumulatedBalance)}
              </strong>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
          <span className="text-slate-600">
            Comprometido no planejamento (Reserva + Provisões):{' '}
            <strong className="font-mono text-[#0B3B2B]">
              {formatBRL(provisions.totalMonthlyPlanningCommitments)}/mês
            </strong>
          </span>
          <span className="text-slate-600">
            Margem livre após reserva e provisões:{' '}
            <strong className="font-mono text-[#16A34A]">
              {formatBRL(provisions.safeToSpendAfterProvisions)}
            </strong>
          </span>
        </div>
      </div>

      {/* Vehicle Alerts & Opportunities */}
      {data.alerts.length > 0 || data.reductionOpportunities.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {data.alerts.length > 0 ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 space-y-2">
              <p className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                <span>Alertas de transporte e impacto</span>
              </p>
              <ul className="space-y-1.5">
                {data.alerts.map((al) => (
                  <li key={al.id} className="text-xs text-slate-700 leading-relaxed">
                    <strong className="text-[#0B3B2B]">{al.title}:</strong> {al.description}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {data.reductionOpportunities.length > 0 ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
              <p className="text-xs font-bold text-[#0B3B2B] flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-[#16A34A]" />
                <span>Diretrizes e oportunidades de economia</span>
              </p>
              <ul className="space-y-1.5">
                {data.reductionOpportunities.map((op, idx) => (
                  <li key={idx} className="text-xs text-slate-700 leading-relaxed flex items-start gap-1.5">
                    <span className="text-[#16A34A] font-bold">•</span>
                    <span>{op}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Modal 1: Configure Vehicle Contract & Provisions */}
      <BottomSheetModal
        open={configOpen}
        onClose={() => setConfigOpen(false)}
        title="Configurar veículo e provisões"
        subtitle="Defina os dados do financiamento e mantenha suas provisões separadas da reserva principal de 10%."
      >
        <form onSubmit={handleSaveConfig} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Referência de orçamento total de Transporte
            </label>
            <CurrencyInput value={refBudgetInput} onChange={setRefBudgetInput} placeholder="1.650,00" />
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-3">
            <p className="text-xs font-bold text-[#0B3B2B]">Financiamento (compromisso fixo)</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Parcela mensal (opc.)
                </label>
                <CurrencyInput value={finAmountInput} onChange={setFinAmountInput} />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Dia vencimento
                </label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={finDueDayInput}
                  onChange={(e) => setFinDueDayInput(e.target.value)}
                  placeholder="Ex.: 10"
                  className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 bg-white text-sm font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Parcelas restantes
                </label>
                <input
                  type="number"
                  min={0}
                  max={240}
                  value={finRemainingInput}
                  onChange={(e) => setFinRemainingInput(e.target.value)}
                  placeholder="Ex.: 36"
                  className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 bg-white text-sm font-mono font-bold"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Condições do contrato (opcional)
              </label>
              <input
                type="text"
                maxLength={300}
                value={finNotesInput}
                onChange={(e) => setFinNotesInput(e.target.value)}
                placeholder="Ex.: Banco X, taxa 1,4% a.m., desconto para amortização"
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-xs"
              />
            </div>
          </div>

          <div className="rounded-xl bg-amber-50/50 border border-amber-200 p-3.5 space-y-3">
            <p className="text-xs font-bold text-amber-950">
              Provisões separadas (não entram como despesa realizada)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Provisão manutenção / mês
                </label>
                <CurrencyInput value={maintProvInput} onChange={setMaintProvInput} />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Saldo acumulado manutenção
                </label>
                <CurrencyInput value={maintBalInput} onChange={setMaintBalInput} />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Provisão extraordinárias / mês
                </label>
                <CurrencyInput value={extraProvInput} onChange={setExtraProvInput} />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Saldo acumulado extraordinárias
                </label>
                <CurrencyInput value={extraBalInput} onChange={setExtraBalInput} />
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={savingConfig}
            className="w-full min-h-[48px] rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-display font-bold text-sm disabled:opacity-60"
          >
            {savingConfig ? 'Salvando...' : 'Confirmar configurações'}
          </button>
        </form>
      </BottomSheetModal>

      {/* Modal 2: Assisted Approval of Individual Subcategory Limits */}
      <BottomSheetModal
        open={approveOpen}
        onClose={() => setApproveOpen(false)}
        title="Aprovar distribuição de Transporte"
        subtitle={`Modo assistido (${data.monthLabel}): revise os limites propostos antes de aplicar.`}
      >
        <form onSubmit={handleApproveDistribution} className="space-y-4">
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-[#14532D]">
            Nenhum limite individual é alterado automaticamente. Ao confirmar abaixo, o GRANA GO salvará estes tetos para as subcategorias de Transporte neste mês.
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                A. Financiamento (fixo contratual)
              </label>
              <CurrencyInput value={propFinInput} onChange={setPropFinInput} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                B. Combustível (variável)
              </label>
              <CurrencyInput value={propFuelInput} onChange={setPropFuelInput} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                C. Manutenção (limite mensal)
              </label>
              <CurrencyInput value={propMaintInput} onChange={setPropMaintInput} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Provisão preventiva mensal para manutenção (separada)
              </label>
              <CurrencyInput value={propMaintProvInput} onChange={setPropMaintProvInput} />
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex items-center justify-between text-xs">
            <span className="text-slate-600">Soma dos 3 limites individuais</span>
            <strong className="font-mono text-sm text-[#0B3B2B]">{formatBRL(proposedSumLive)}</strong>
          </div>

          <button
            type="submit"
            disabled={approving || proposedSumLive <= 0}
            className="w-full min-h-[48px] rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-display font-bold text-sm disabled:opacity-60"
          >
            {approving ? 'Aplicando limites...' : 'Confirmar e aprovar distribuição'}
          </button>
        </form>
      </BottomSheetModal>
    </section>
  );
}
