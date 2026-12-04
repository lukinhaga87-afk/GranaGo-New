import React, { useEffect, useState } from 'react';
import {
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Plus,
  ShieldCheck,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  AvatarGender,
  BankAccount,
  Category,
  CategoryKind,
  PaymentMethod,
  UserPreferences,
} from '../types/finance';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { apiRequest } from '../services/api';
import { BottomSheetModal } from '../components/BottomSheetModal';
import { ConfirmModal } from '../components/ConfirmModal';
import { AvatarSelectorCards, UserAvatar, resolveAvatarMeta } from '../components/UserAvatar';
import { formatCpf } from '../utils/cpf';

interface SettingsPageProps {
  categories: Category[];
  accounts?: BankAccount[];
  preferences: UserPreferences | null;
  onRefresh: () => void;
}

const CAT_COLORS = ['#0B3B2B', '#16A34A', '#14532D', '#D4AF37', '#D97706', '#DC2626', '#7C3AED', '#DB2777'];

export function SettingsPage({ categories, accounts = [], preferences, onRefresh }: SettingsPageProps) {
  const { user, updateAvatar, logout } = useAuth();
  const { showToast } = useToast();

  const [selectedAvatarGender, setSelectedAvatarGender] = useState<AvatarGender | null>(
    user?.avatarGender ?? null,
  );
  const [savingAvatar, setSavingAvatar] = useState(false);

  const [defaultAccountId, setDefaultAccountId] = useState<string>(
    preferences?.defaultAccountId || '',
  );
  const [defaultPaymentMethod, setDefaultPaymentMethod] = useState<PaymentMethod>(
    preferences?.defaultPaymentMethod || 'pix',
  );
  const [savingPrefs, setSavingPrefs] = useState(false);

  const [catModalOpen, setCatModalOpen] = useState(false);
  const [cName, setCName] = useState('');
  const [cKind, setCKind] = useState<CategoryKind>('expense');
  const [cColor, setCColor] = useState('#0B3B2B');
  const [cEssential, setCEssential] = useState(false);
  const [savingCat, setSavingCat] = useState(false);

  const [deletingCat, setDeletingCat] = useState<Category | null>(null);
  const [busyDelete, setBusyDelete] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showCurrentPwd, setShowCurrentPwd] = useState(false);
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  const [generatingCode, setGeneratingCode] = useState(false);
  const [newRecoveryCode, setNewRecoveryCode] = useState<string | null>(null);

  useEffect(() => {
    setDefaultAccountId(preferences?.defaultAccountId || '');
    setDefaultPaymentMethod(preferences?.defaultPaymentMethod || 'pix');
  }, [preferences]);

  useEffect(() => {
    setSelectedAvatarGender(user?.avatarGender ?? null);
  }, [user?.avatarGender]);

  const handleSaveAvatar = async () => {
    if (!selectedAvatarGender) {
      showToast('Selecione um avatar para salvar.', 'error');
      return;
    }
    setSavingAvatar(true);
    try {
      const updated = await updateAvatar(selectedAvatarGender);
      const updatedMeta = resolveAvatarMeta(updated.avatarId, updated.avatarGender);
      showToast(`Avatar atualizado para ${updatedMeta.name} (${updatedMeta.species}).`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Não foi possível atualizar o avatar.', 'error');
    } finally {
      setSavingAvatar(false);
    }
  };

  const handleSavePreferences = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPrefs(true);
    try {
      await apiRequest('/api/preferences', {
        method: 'PUT',
        body: JSON.stringify({
          defaultAccountId: defaultAccountId || null,
          defaultPaymentMethod,
        }),
      });
      showToast('Padrões do lançamento rápido atualizados.');
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao salvar padrões.', 'error');
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCat(true);
    try {
      await apiRequest('/api/categories', {
        method: 'POST',
        body: JSON.stringify({
          name: cName,
          kind: cKind,
          color: cColor,
          isEssential: cKind === 'expense' ? cEssential : false,
        }),
      });
      showToast('Categoria adicionada.');
      setCatModalOpen(false);
      setCName('');
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao criar categoria.', 'error');
    } finally {
      setSavingCat(false);
    }
  };

  const handleDeleteCategory = async () => {
    if (!deletingCat) return;
    setBusyDelete(true);
    try {
      await apiRequest(`/api/categories/${deletingCat.id}`, { method: 'DELETE' });
      showToast('Categoria excluída.');
      setDeletingCat(null);
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao excluir categoria.', 'error');
    } finally {
      setBusyDelete(false);
    }
  };

  const handleExportBackup = async () => {
    setExporting(true);
    try {
      const backup = await apiRequest<Record<string, unknown>>('/api/backup/export');
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `grana-go-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('Backup do GRANA GO exportado em JSON.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao exportar backup.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleOpenPasswordModal = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmNewPassword('');
    setShowCurrentPwd(false);
    setShowNewPwd(false);
    setPasswordModalOpen(true);
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 6) {
      showToast('A nova senha deve ter pelo menos 6 caracteres.', 'error');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      showToast('A confirmação da nova senha não confere.', 'error');
      return;
    }
    if (newPassword === currentPassword) {
      showToast('A nova senha deve ser diferente da senha atual.', 'error');
      return;
    }

    setChangingPassword(true);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      showToast('Senha alterada com sucesso.');
      setPasswordModalOpen(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao trocar senha.', 'error');
    } finally {
      setChangingPassword(false);
    }
  };

  const handleRegenerateRecoveryCode = async () => {
    setGeneratingCode(true);
    try {
      const res = await apiRequest<{ recoveryCode: string }>('/api/auth/recovery-code/regenerate', {
        method: 'POST',
      });
      setNewRecoveryCode(res.recoveryCode);
      showToast('Novo código de recuperação gerado.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao gerar código de recuperação.', 'error');
    } finally {
      setGeneratingCode(false);
    }
  };

  const handleCopyCode = async () => {
    if (!newRecoveryCode) return;
    try {
      await navigator.clipboard.writeText(newRecoveryCode);
      showToast('Código copiado!');
    } catch {
      showToast('Selecione e copie o código manualmente.', 'info');
    }
  };

  const incomeCats = categories.filter((c) => c.kind === 'income');
  const expenseCats = categories.filter((c) => c.kind === 'expense');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0B3B2B]">Configurações</h1>
        <p className="text-sm text-slate-500 mt-1">
          Conta GRANA GO, recuperação de acesso sem e-mail, padrões de lançamento, categorias e backup.
        </p>
      </div>

      {/* User Account Card */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <UserAvatar avatarId={user?.avatarId} avatarGender={user?.avatarGender} size="lg" />
          <div className="min-w-0">
            <p className="text-xs text-slate-500">Conta conectada</p>
            <p className="font-display text-lg font-bold text-[#0B3B2B] mt-0.5 truncate">{user?.name}</p>
            <div className="text-sm text-slate-600 font-mono tabular-nums space-y-0.5 mt-0.5">
              {user?.username ? <p className="truncate">Usuário: @{user.username}</p> : null}
              {user?.cpf ? <p>CPF: {formatCpf(user.cpf)}</p> : null}
            </div>
            <p className="text-xs font-medium text-slate-500 mt-1">
              {user?.avatarId
                ? `Avatar atual: ${resolveAvatarMeta(user.avatarId, user.avatarGender).name} · ${resolveAvatarMeta(user.avatarId, user.avatarGender).species} (${resolveAvatarMeta(user.avatarId, user.avatarGender).genderLabel})`
                : 'Avatar padrão: Casco · Tartaruga (personalize abaixo)'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleOpenPasswordModal}
            className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-sm font-semibold text-[#0B3B2B] hover:bg-slate-50 inline-flex items-center gap-2"
          >
            <KeyRound className="w-4 h-4 text-[#16A34A]" />
            Trocar senha
          </button>
          <button
            type="button"
            disabled={generatingCode}
            onClick={handleRegenerateRecoveryCode}
            className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-sm font-semibold text-[#0B3B2B] hover:bg-slate-50 inline-flex items-center gap-2"
          >
            <ShieldCheck className="w-4 h-4 text-[#D4AF37]" />
            {generatingCode ? 'Gerando...' : 'Gerar código de recuperação'}
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={handleExportBackup}
            className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-sm font-semibold text-[#0B3B2B] hover:bg-slate-50 inline-flex items-center gap-2"
          >
            <Download className="w-4 h-4" />
            {exporting ? 'Exportando...' : 'Exportar backup'}
          </button>
          <button
            type="button"
            onClick={logout}
            className="min-h-[44px] px-4 rounded-xl bg-red-50 text-red-700 hover:bg-red-100 text-sm font-semibold inline-flex items-center gap-2"
          >
            <LogOut className="w-4 h-4" />
            Sair da conta
          </button>
        </div>
      </div>

      {/* Avatar Customization Card */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold text-[#0B3B2B]">
              Avatar do perfil
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Escolha entre Casco (Masculino) ou Leia (Feminino). A alteração atualiza seu perfil imediatamente sem afetar seus dados financeiros.
            </p>
          </div>
        </div>

        <AvatarSelectorCards
          selected={selectedAvatarGender}
          onSelect={setSelectedAvatarGender}
          disabled={savingAvatar}
          compact
        />

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <p className="text-xs text-slate-500">
            {selectedAvatarGender
              ? `Selecionado: ${resolveAvatarMeta(null, selectedAvatarGender).name} (${resolveAvatarMeta(null, selectedAvatarGender).genderLabel})`
              : 'Selecione uma das opções acima para personalizar seu perfil.'}
          </p>
          <button
            type="button"
            onClick={handleSaveAvatar}
            disabled={
              savingAvatar ||
              !selectedAvatarGender ||
              selectedAvatarGender === user?.avatarGender
            }
            className="min-h-[44px] px-5 rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {savingAvatar ? 'Salvando avatar...' : 'Salvar avatar'}
          </button>
        </div>
      </div>

      {/* Quick Launch Defaults */}
      <form
        onSubmit={handleSavePreferences}
        className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
      >
        <div className="flex items-center gap-2">
          <Zap className="w-4 h-4 text-[#16A34A]" />
          <div>
            <h2 className="font-display text-base font-bold text-[#0B3B2B]">
              Padrões do lançamento rápido
            </h2>
            <p className="text-xs text-slate-500">
              Preenchidos automaticamente ao registrar receitas ou despesas em poucos segundos.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">
              Conta financeira padrão
            </label>
            <select
              value={defaultAccountId}
              onChange={(e) => setDefaultAccountId(e.target.value)}
              className="w-full min-h-[46px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
            >
              <option value="">Automática (primeira conta)</option>
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name} ({acc.institution})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">
              Forma de pagamento padrão
            </label>
            <select
              value={defaultPaymentMethod}
              onChange={(e) => setDefaultPaymentMethod(e.target.value as PaymentMethod)}
              className="w-full min-h-[46px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
            >
              <option value="pix">Pix</option>
              <option value="debito">Débito</option>
              <option value="boleto">Boleto</option>
              <option value="dinheiro">Dinheiro</option>
              <option value="transferencia">Transferência</option>
            </select>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingPrefs}
            className="min-h-[44px] px-5 rounded-xl bg-[#0B3B2B] text-white text-sm font-semibold hover:bg-[#14532D] disabled:opacity-60"
          >
            {savingPrefs ? 'Salvando...' : 'Salvar padrões'}
          </button>
        </div>
      </form>

      {/* Categories Management */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-[#0B3B2B]">Categorias</h2>
            <p className="text-xs text-slate-500">
              Categorias marcadas como essenciais ajudam a calcular sua Reserva de Emergência.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCatModalOpen(true)}
            className="min-h-[42px] px-4 rounded-xl bg-[#0B3B2B] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#14532D]"
          >
            <Plus className="w-4 h-4" />
            Nova categoria
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <h3 className="text-xs font-bold text-slate-500 mb-2">Despesas</h3>
            <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl">
              {expenseCats.map((cat) => (
                <div key={cat.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: cat.color }} />
                    <span className="text-sm font-medium text-[#0B3B2B] truncate">{cat.name}</span>
                    {cat.isEssential ? (
                      <span className="text-[11px] font-semibold text-emerald-700">· Essencial</span>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => setDeletingCat(cat)}
                    aria-label="Excluir categoria"
                    className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div>
            <h3 className="text-xs font-bold text-slate-500 mb-2">Receitas</h3>
            <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl">
              {incomeCats.map((cat) => (
                <div key={cat.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: cat.color }} />
                    <span className="text-sm font-medium text-[#0B3B2B] truncate">{cat.name}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDeletingCat(cat)}
                    aria-label="Excluir categoria"
                    className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Recovery Code Display Modal */}
      <BottomSheetModal
        open={Boolean(newRecoveryCode)}
        onClose={() => setNewRecoveryCode(null)}
        title="Código de recuperação gerado"
        subtitle="Guarde este código em local seguro para recuperar seu acesso sem e-mail."
      >
        <div className="space-y-4">
          <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 text-center space-y-2">
            <span className="text-xs text-slate-600 block">Seu novo código de recuperação</span>
            <p className="font-mono text-2xl font-extrabold tracking-wider text-[#0B3B2B] select-all">
              {newRecoveryCode}
            </p>
          </div>
          <p className="text-xs text-slate-500">
            Por segurança, este código é exibido apenas uma vez e substitui qualquer código anterior.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={handleCopyCode}
              className="min-h-[48px] rounded-xl border border-slate-200 text-[#0B3B2B] text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-slate-50"
            >
              <Copy className="w-4 h-4" />
              Copiar código
            </button>
            <button
              type="button"
              onClick={() => setNewRecoveryCode(null)}
              className="min-h-[48px] rounded-xl bg-[#0B3B2B] text-white text-sm font-semibold hover:bg-[#14532D]"
            >
              Entendi, já anotei
            </button>
          </div>
        </div>
      </BottomSheetModal>

      <BottomSheetModal
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        title="Nova categoria"
      >
        <form onSubmit={handleCreateCategory} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Tipo</label>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl min-h-[46px]">
              <button
                type="button"
                onClick={() => setCKind('expense')}
                className={`rounded-lg text-sm font-semibold ${
                  cKind === 'expense' ? 'bg-[#0B3B2B] text-white' : 'text-slate-600'
                }`}
              >
                Despesa
              </button>
              <button
                type="button"
                onClick={() => setCKind('income')}
                className={`rounded-lg text-sm font-semibold ${
                  cKind === 'income' ? 'bg-[#16A34A] text-white' : 'text-slate-600'
                }`}
              >
                Receita
              </button>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Nome</label>
            <input
              type="text"
              required
              value={cName}
              onChange={(e) => setCName(e.target.value)}
              placeholder="Ex: Pets, Investimentos, Academia..."
              className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          {cKind === 'expense' ? (
            <label className="flex items-center gap-3 p-3 rounded-xl border border-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={cEssential}
                onChange={(e) => setCEssential(e.target.checked)}
                className="w-5 h-5 accent-[#0B3B2B]"
              />
              <div>
                <span className="text-sm font-semibold text-[#0B3B2B] block">Despesa essencial</span>
                <span className="text-xs text-slate-500">
                  Considerada na sugestão mensal da Reserva de Emergência
                </span>
              </div>
            </label>
          ) : null}

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">Cor</label>
            <div className="flex items-center gap-2 flex-wrap">
              {CAT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCColor(c)}
                  className={`w-9 h-9 rounded-xl border-2 ${
                    cColor === c ? 'border-slate-900 scale-105' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={savingCat}
            className="w-full min-h-[50px] rounded-xl bg-[#0B3B2B] text-white font-semibold text-base disabled:opacity-60"
          >
            {savingCat ? 'Salvando...' : 'Criar categoria'}
          </button>
        </form>
      </BottomSheetModal>

      <BottomSheetModal
        open={passwordModalOpen}
        onClose={() => setPasswordModalOpen(false)}
        title="Trocar senha"
        subtitle="Atualize sua senha de acesso ao GRANA GO"
      >
        <form onSubmit={handleChangePassword} className="space-y-4">
          <div>
            <label htmlFor="pwd-current" className="block text-sm font-medium text-slate-700 mb-1.5">
              Senha atual
            </label>
            <div className="relative">
              <input
                id="pwd-current"
                type={showCurrentPwd ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Digite sua senha atual"
                className="w-full min-h-[48px] pl-3.5 pr-12 rounded-xl border border-slate-200 text-sm"
              />
              <button
                type="button"
                onClick={() => setShowCurrentPwd((prev) => !prev)}
                aria-label={showCurrentPwd ? 'Ocultar senha atual' : 'Mostrar senha atual'}
                className="min-w-[44px] min-h-[44px] absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center text-slate-400 hover:text-slate-700"
              >
                {showCurrentPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="pwd-new" className="block text-sm font-medium text-slate-700 mb-1.5">
              Nova senha
            </label>
            <div className="relative">
              <input
                id="pwd-new"
                type={showNewPwd ? 'text' : 'password'}
                required
                minLength={6}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className="w-full min-h-[48px] pl-3.5 pr-12 rounded-xl border border-slate-200 text-sm"
              />
              <button
                type="button"
                onClick={() => setShowNewPwd((prev) => !prev)}
                aria-label={showNewPwd ? 'Ocultar nova senha' : 'Mostrar nova senha'}
                className="min-w-[44px] min-h-[44px] absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center text-slate-400 hover:text-slate-700"
              >
                {showNewPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="pwd-confirm" className="block text-sm font-medium text-slate-700 mb-1.5">
              Confirmar nova senha
            </label>
            <input
              id="pwd-confirm"
              type={showNewPwd ? 'text' : 'password'}
              required
              minLength={6}
              autoComplete="new-password"
              value={confirmNewPassword}
              onChange={(e) => setConfirmNewPassword(e.target.value)}
              placeholder="Repita a nova senha"
              className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={changingPassword}
            className="w-full min-h-[50px] rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-base disabled:opacity-60 transition-colors"
          >
            {changingPassword ? 'Salvando...' : 'Salvar nova senha'}
          </button>
        </form>
      </BottomSheetModal>

      <ConfirmModal
        open={Boolean(deletingCat)}
        onClose={() => setDeletingCat(null)}
        onConfirm={handleDeleteCategory}
        title="Excluir categoria"
        message={`Deseja excluir a categoria "${deletingCat?.name}"?`}
        loading={busyDelete}
      />
    </div>
  );
}
