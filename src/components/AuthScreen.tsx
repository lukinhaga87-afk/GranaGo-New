import React, { useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  CreditCard,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  Sparkles,
  User,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { apiRequest } from '../services/api';
import type { AvatarGender } from '../types/finance';
import { BottomSheetModal } from './BottomSheetModal';
import { AvatarSelectorCards, UserAvatar, avatarGenderToId } from './UserAvatar';
import { formatCpf, isValidCpf, normalizeCpf } from '../utils/cpf';

export function AuthScreen() {
  const { login, register } = useAuth();
  const { showToast } = useToast();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [registerStep, setRegisterStep] = useState<1 | 2>(1);
  const [selectedAvatarGender, setSelectedAvatarGender] = useState<AvatarGender | null>(null);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [cpf, setCpf] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Change password modal
  const [pwdModalOpen, setPwdModalOpen] = useState(false);
  const [pwdIdentifier, setPwdIdentifier] = useState('');
  const [pwdCurrent, setPwdCurrent] = useState('');
  const [pwdNew, setPwdNew] = useState('');
  const [pwdConfirm, setPwdConfirm] = useState('');
  const [pwdError, setPwdError] = useState('');
  const [pwdSubmitting, setPwdSubmitting] = useState(false);
  const [showPwdNew, setShowPwdNew] = useState(false);

  // Administrative recovery modal (without email)
  const [recModalOpen, setRecModalOpen] = useState(false);
  const [recIdentifier, setRecIdentifier] = useState('');
  const [recCode, setRecCode] = useState('');
  const [recNewPwd, setRecNewPwd] = useState('');
  const [recConfirmPwd, setRecConfirmPwd] = useState('');
  const [recError, setRecError] = useState('');
  const [recSubmitting, setRecSubmitting] = useState(false);
  const [recSuccessNewCode, setRecSuccessNewCode] = useState<string | null>(null);
  const [copiedRec, setCopiedRec] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (mode === 'login') {
      if (!identifier.trim() || !password) {
        setError('Informe seu usuário (ou CPF) e senha.');
        return;
      }
      setSubmitting(true);
      try {
        await login(identifier.trim(), password);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Não foi possível entrar.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const cleanUser = username.trim().replace(/^@+/, '').toLowerCase().replace(/\s+/g, '');
    const cleanCpf = normalizeCpf(cpf);
    if (!name.trim() || name.trim().length < 2) {
      setError('Informe seu nome (mínimo 2 caracteres).');
      return;
    }
    if (!cleanUser && !cleanCpf) {
      setError('Informe um nome de usuário ou um CPF para criar sua conta.');
      return;
    }
    if (cleanUser && !/^[a-z0-9._-]{3,32}$/.test(cleanUser)) {
      setError('Usuário deve ter 3 a 32 caracteres (letras, números, ponto, traço ou sublinhado).');
      return;
    }
    if (cpf.trim() && !isValidCpf(cleanCpf)) {
      setError('CPF inválido. Você pode deixar o CPF em branco se preferir.');
      return;
    }
    if (password.length < 6) {
      setError('A senha deve ter pelo menos 6 caracteres.');
      return;
    }

    if (registerStep === 1) {
      setRegisterStep(2);
      return;
    }

    if (!selectedAvatarGender) {
      setError('Selecione um avatar para continuar.');
      return;
    }

    setSubmitting(true);
    try {
      await register({
        name: name.trim(),
        username: cleanUser || undefined,
        cpf: cleanCpf || undefined,
        password,
        avatarGender: selectedAvatarGender,
        avatarId: avatarGenderToId(selectedAvatarGender),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível criar sua conta.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenChangePwd = () => {
    setPwdIdentifier(identifier);
    setPwdCurrent('');
    setPwdNew('');
    setPwdConfirm('');
    setPwdError('');
    setShowPwdNew(false);
    setPwdModalOpen(true);
  };

  const handleSubmitChangePwd = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdError('');
    if (!pwdIdentifier.trim()) {
      setPwdError('Informe seu usuário ou CPF.');
      return;
    }
    if (pwdNew.length < 6) {
      setPwdError('A nova senha deve ter pelo menos 6 caracteres.');
      return;
    }
    if (pwdNew !== pwdConfirm) {
      setPwdError('A confirmação da nova senha não confere.');
      return;
    }
    if (pwdNew === pwdCurrent) {
      setPwdError('A nova senha deve ser diferente da senha atual.');
      return;
    }

    setPwdSubmitting(true);
    try {
      await apiRequest('/api/auth/change-password-identifier', {
        method: 'POST',
        body: JSON.stringify({
          identifier: pwdIdentifier.trim(),
          currentPassword: pwdCurrent,
          newPassword: pwdNew,
        }),
      });
      setIdentifier(pwdIdentifier.trim());
      setPassword('');
      setPwdModalOpen(false);
      showToast('Senha alterada com sucesso. Entre com sua nova senha.');
    } catch (err) {
      setPwdError(err instanceof Error ? err.message : 'Não foi possível trocar a senha.');
    } finally {
      setPwdSubmitting(false);
    }
  };

  const handleOpenRecover = () => {
    setRecIdentifier(identifier);
    setRecCode('');
    setRecNewPwd('');
    setRecConfirmPwd('');
    setRecError('');
    setRecSuccessNewCode(null);
    setCopiedRec(false);
    setRecModalOpen(true);
  };

  const handleSubmitRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecError('');
    if (!recIdentifier.trim() || !recCode.trim()) {
      setRecError('Informe seu usuário/CPF e o código de recuperação.');
      return;
    }
    if (recNewPwd.length < 6) {
      setRecError('A nova senha deve ter pelo menos 6 caracteres.');
      return;
    }
    if (recNewPwd !== recConfirmPwd) {
      setRecError('A confirmação da nova senha não confere.');
      return;
    }

    setRecSubmitting(true);
    try {
      const res = await apiRequest<{ ok: boolean; newRecoveryCode: string }>('/api/auth/admin-recover', {
        method: 'POST',
        body: JSON.stringify({
          identifier: recIdentifier.trim(),
          recoveryCode: recCode.trim(),
          newPassword: recNewPwd,
        }),
      });
      setRecSuccessNewCode(res.newRecoveryCode);
      setIdentifier(recIdentifier.trim());
      setPassword('');
      showToast('Senha redefinida com sucesso! Guarde seu novo código de recuperação.');
    } catch (err) {
      setRecError(err instanceof Error ? err.message : 'Não foi possível recuperar o acesso.');
    } finally {
      setRecSubmitting(false);
    }
  };

  const copyNewRecoveryCode = () => {
    if (!recSuccessNewCode) return;
    navigator.clipboard.writeText(recSuccessNewCode).then(() => {
      setCopiedRec(true);
      setTimeout(() => setCopiedRec(false), 2000);
    });
  };

  return (
    <div className="min-h-screen bg-[#f3f7f4] flex flex-col lg:flex-row">
      {/* Brand Panel */}
      <div className="bg-gradient-to-br from-[#052e16] via-[#0B3B2B] to-[#14532D] text-white px-6 py-8 lg:w-[45%] lg:px-14 lg:py-14 flex flex-col justify-between relative overflow-hidden">
        <div className="flex items-center gap-3 relative z-10">
          <div className="w-11 h-11 rounded-2xl bg-[#16A34A] text-white border border-[#D4AF37]/60 flex items-center justify-center shrink-0 shadow-lg font-display font-extrabold text-lg">
            GG
          </div>
          <div>
            <span className="font-display text-xl font-extrabold tracking-tight block leading-none">
              GRANA <span className="text-[#F59E0B]">GO</span>
            </span>
            <span className="text-xs text-emerald-200 font-medium">Sua grana. Sua evolução.</span>
          </div>
        </div>

        <div className="my-8 lg:my-0 space-y-6 relative z-10 max-w-md">
          <div className="flex items-center gap-4">
            {mode === 'register' && selectedAvatarGender ? (
              <UserAvatar avatarGender={selectedAvatarGender} size="xl" />
            ) : (
              <div className="flex items-center -space-x-3 shrink-0">
                <UserAvatar avatarId="casco" size="lg" className="relative z-10" />
                <UserAvatar avatarId="leia" size="lg" className="relative z-0" />
              </div>
            )}
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#F59E0B] inline-flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Evolução financeira real</span>
              </p>
              <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white mt-1 leading-tight">
                Organize seu dinheiro, suba de nível e conquiste suas metas.
              </h1>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-sm pt-2">
            <div className="rounded-2xl bg-white/10 border border-white/10 p-3.5">
              <p className="font-bold text-[#F59E0B]">Sem e-mail</p>
              <p className="text-emerald-100/90 text-xs mt-1 leading-relaxed">
                Acesso direto com usuário e senha, com dados privados e isolados.
              </p>
            </div>
            <div className="rounded-2xl bg-white/10 border border-white/10 p-3.5">
              <p className="font-bold text-[#4ADE80]">Casco &amp; Leia</p>
              <p className="text-emerald-100/90 text-xs mt-1 leading-relaxed">
                Escolha seu avatar no cadastro e evolua sua jornada financeira.
              </p>
            </div>
          </div>
        </div>

        <p className="hidden lg:block text-xs text-emerald-200/75 relative z-10">
          GRANA GO · Controle financeiro pessoal inteligente e persistente.
        </p>
      </div>

      {/* Form Panel */}
      <div className="flex-1 flex items-center justify-center p-5 sm:p-10">
        <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setRegisterStep(1);
                setError('');
              }}
              className={`flex-1 min-h-[44px] text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
                mode === 'login' ? 'bg-white text-[#0B3B2B] shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Entrar
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setRegisterStep(1);
                setError('');
              }}
              className={`flex-1 min-h-[44px] text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
                mode === 'register' ? 'bg-white text-[#0B3B2B] shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Criar conta
            </button>
          </div>

          {mode === 'register' ? (
            <div className="flex items-center justify-between gap-2 mb-3">
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                Etapa {registerStep} de 2
              </span>
              {registerStep === 2 ? (
                <button
                  type="button"
                  onClick={() => {
                    setRegisterStep(1);
                    setError('');
                  }}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-[#0B3B2B] transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Voltar aos dados
                </button>
              ) : null}
            </div>
          ) : null}

          <h2 className="font-display text-2xl font-extrabold text-[#0B3B2B]">
            {mode === 'login'
              ? 'Entrar no Grana GO'
              : registerStep === 1
                ? 'Criar sua conta'
                : 'Escolha seu avatar'}
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            {mode === 'login'
              ? 'Use seu nome de usuário ou CPF e senha. Não pedimos e-mail.'
              : registerStep === 1
                ? 'Crie seu acesso apenas com usuário e senha (CPF opcional).'
                : 'Selecione o avatar que mais combina com você.'}
          </p>

          {error ? (
            <div className="mt-4 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm font-medium">
              {error}
            </div>
          ) : null}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {mode === 'login' ? (
              <>
                <div>
                  <label htmlFor="auth-identifier" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Usuário ou CPF
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="auth-identifier"
                      type="text"
                      autoComplete="username"
                      required
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="ex: maria.silva ou 000.000.000-00"
                      className="w-full min-h-[48px] pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A] focus:border-[#0B3B2B]"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="auth-password" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Senha
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Sua senha"
                      className="w-full min-h-[48px] pl-10 pr-12 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A] focus:border-[#0B3B2B]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                      className="min-w-[44px] min-h-[44px] absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center text-slate-400 hover:text-slate-700"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </>
            ) : registerStep === 1 ? (
              <>
                <div>
                  <label htmlFor="auth-name" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Seu nome
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="auth-name"
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Como deseja ser chamado(a)"
                      className="w-full min-h-[48px] pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A] focus:border-[#0B3B2B]"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="auth-username" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Usuário
                  </label>
                  <div className="relative">
                    <Sparkles className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="auth-username"
                      type="text"
                      autoComplete="username"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/\s+/g, ''))}
                      placeholder="ex: lucas.grana"
                      className="w-full min-h-[48px] pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A] focus:border-[#0B3B2B]"
                    />
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Use letras, números, ponto, traço ou sublinhado (mín. 3 caracteres).
                  </p>
                </div>

                <div>
                  <label htmlFor="auth-cpf-opt" className="block text-sm font-medium text-slate-700 mb-1.5">
                    CPF <span className="text-slate-400 font-normal">(opcional)</span>
                  </label>
                  <div className="relative">
                    <CreditCard className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="auth-cpf-opt"
                      type="text"
                      inputMode="numeric"
                      maxLength={14}
                      value={cpf}
                      onChange={(e) => setCpf(formatCpf(e.target.value))}
                      placeholder="000.000.000-00"
                      className="w-full min-h-[48px] pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-900 font-mono tabular-nums text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A] focus:border-[#0B3B2B]"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="auth-password" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Senha
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Mínimo 6 caracteres"
                      className="w-full min-h-[48px] pl-10 pr-12 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A] focus:border-[#0B3B2B]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                      className="min-w-[44px] min-h-[44px] absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center text-slate-400 hover:text-slate-700"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="space-y-3">
                <AvatarSelectorCards
                  selected={selectedAvatarGender}
                  onSelect={(gender) => {
                    setSelectedAvatarGender(gender);
                    setError('');
                  }}
                  disabled={submitting}
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || (mode === 'register' && registerStep === 2 && !selectedAvatarGender)}
              className="w-full min-h-[50px] mt-2 rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-base transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {submitting
                ? 'Carregando...'
                : mode === 'login'
                  ? 'Entrar no GRANA GO'
                  : 'Continuar'}
            </button>

            {mode === 'login' ? (
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleOpenChangePwd}
                  className="min-h-[44px] px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-[#0B3B2B] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <KeyRound className="w-3.5 h-3.5 text-[#16A34A]" />
                  Trocar senha
                </button>
                <button
                  type="button"
                  onClick={handleOpenRecover}
                  className="min-h-[44px] px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-[#0B3B2B] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-[#D4AF37]" />
                  Recuperar acesso
                </button>
              </div>
            ) : null}
          </form>
        </div>
      </div>

      {/* Change Password Modal */}
      <BottomSheetModal
        open={pwdModalOpen}
        onClose={() => setPwdModalOpen(false)}
        title="Trocar senha"
        subtitle="Informe seu usuário ou CPF, senha atual e escolha uma nova senha"
      >
        <form onSubmit={handleSubmitChangePwd} className="space-y-4">
          {pwdError ? (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
              {pwdError}
            </div>
          ) : null}

          <div>
            <label htmlFor="auth-pwd-id" className="block text-sm font-medium text-slate-700 mb-1.5">
              Usuário ou CPF
            </label>
            <input
              id="auth-pwd-id"
              type="text"
              required
              value={pwdIdentifier}
              onChange={(e) => setPwdIdentifier(e.target.value)}
              placeholder="Seu usuário ou CPF"
              className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          <div>
            <label htmlFor="auth-pwd-current" className="block text-sm font-medium text-slate-700 mb-1.5">
              Senha atual
            </label>
            <input
              id="auth-pwd-current"
              type="password"
              required
              autoComplete="current-password"
              value={pwdCurrent}
              onChange={(e) => setPwdCurrent(e.target.value)}
              placeholder="Sua senha atual"
              className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          <div>
            <label htmlFor="auth-pwd-new" className="block text-sm font-medium text-slate-700 mb-1.5">
              Nova senha
            </label>
            <div className="relative">
              <input
                id="auth-pwd-new"
                type={showPwdNew ? 'text' : 'password'}
                required
                minLength={6}
                autoComplete="new-password"
                value={pwdNew}
                onChange={(e) => setPwdNew(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className="w-full min-h-[48px] pl-3.5 pr-12 rounded-xl border border-slate-200 text-sm"
              />
              <button
                type="button"
                onClick={() => setShowPwdNew((prev) => !prev)}
                aria-label={showPwdNew ? 'Ocultar nova senha' : 'Mostrar nova senha'}
                className="min-w-[44px] min-h-[44px] absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center text-slate-400 hover:text-slate-700"
              >
                {showPwdNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="auth-pwd-confirm" className="block text-sm font-medium text-slate-700 mb-1.5">
              Confirmar nova senha
            </label>
            <input
              id="auth-pwd-confirm"
              type={showPwdNew ? 'text' : 'password'}
              required
              minLength={6}
              autoComplete="new-password"
              value={pwdConfirm}
              onChange={(e) => setPwdConfirm(e.target.value)}
              placeholder="Repita a nova senha"
              className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={pwdSubmitting}
            className="w-full min-h-[50px] rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-base disabled:opacity-60 transition-colors"
          >
            {pwdSubmitting ? 'Salvando...' : 'Salvar nova senha'}
          </button>
        </form>
      </BottomSheetModal>

      {/* Administrative Recovery Modal (no email) */}
      <BottomSheetModal
        open={recModalOpen}
        onClose={() => setRecModalOpen(false)}
        title="Recuperação de acesso"
        subtitle="Use seu código pessoal de recuperação ou chave administrativa, sem depender de e-mail"
      >
        {recSuccessNewCode ? (
          <div className="space-y-4">
            <div className="rounded-2xl bg-[#ECFDF5] border border-emerald-200 p-4 text-sm text-[#0B3B2B]">
              <p className="font-bold">Senha redefinida com sucesso!</p>
              <p className="text-xs text-slate-600 mt-1">
                Por segurança, seu código de recuperação foi atualizado. Anote o novo código abaixo:
              </p>
              <div className="mt-3 flex items-center justify-between gap-2 bg-white border border-emerald-200 rounded-xl px-3.5 py-2.5">
                <span className="font-mono font-bold text-base text-[#0B3B2B] tracking-wider">
                  {recSuccessNewCode}
                </span>
                <button
                  type="button"
                  onClick={copyNewRecoveryCode}
                  className="min-h-[36px] px-3 rounded-lg bg-[#0B3B2B] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  {copiedRec ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedRec ? 'Copiado' : 'Copiar'}
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setRecModalOpen(false)}
              className="w-full min-h-[48px] rounded-xl bg-[#0B3B2B] text-white font-semibold text-sm"
            >
              Voltar para o login
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmitRecover} className="space-y-4">
            {recError ? (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
                {recError}
              </div>
            ) : null}

            <div>
              <label htmlFor="rec-id" className="block text-sm font-medium text-slate-700 mb-1.5">
                Usuário ou CPF
              </label>
              <input
                id="rec-id"
                type="text"
                required
                value={recIdentifier}
                onChange={(e) => setRecIdentifier(e.target.value)}
                placeholder="Seu usuário ou CPF"
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm"
              />
            </div>

            <div>
              <label htmlFor="rec-code" className="block text-sm font-medium text-slate-700 mb-1.5">
                Código de recuperação ou chave administrativa
              </label>
              <input
                id="rec-code"
                type="text"
                required
                value={recCode}
                onChange={(e) => setRecCode(e.target.value)}
                placeholder="ex: GRANA-XXXX-XXXX"
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 font-mono text-sm"
              />
            </div>

            <div>
              <label htmlFor="rec-new-pwd" className="block text-sm font-medium text-slate-700 mb-1.5">
                Nova senha
              </label>
              <input
                id="rec-new-pwd"
                type="password"
                required
                minLength={6}
                value={recNewPwd}
                onChange={(e) => setRecNewPwd(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm"
              />
            </div>

            <div>
              <label htmlFor="rec-confirm-pwd" className="block text-sm font-medium text-slate-700 mb-1.5">
                Confirmar nova senha
              </label>
              <input
                id="rec-confirm-pwd"
                type="password"
                required
                minLength={6}
                value={recConfirmPwd}
                onChange={(e) => setRecConfirmPwd(e.target.value)}
                placeholder="Repita a nova senha"
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={recSubmitting}
              className="w-full min-h-[50px] rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-base disabled:opacity-60 transition-colors"
            >
              {recSubmitting ? 'Validando...' : 'Redefinir senha'}
            </button>
          </form>
        )}
      </BottomSheetModal>
    </div>
  );
}
