import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import type { AvatarGender, AvatarId, UserProfile } from '../types/finance';
import { ApiError, apiRequest, setAuthToken } from '../services/api';

interface RegisterInput {
  name: string;
  username?: string;
  cpf?: string;
  password: string;
  avatarGender?: AvatarGender;
  avatarId?: AvatarId;
}

interface RegisterResult {
  recoveryCode?: string;
}

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  serviceError: string | null;
  pendingRecoveryCode: string | null;
  clearPendingRecoveryCode: () => void;
  retrySessionCheck: () => Promise<void>;
  login: (identifier: string, password: string) => Promise<void>;
  register: (input: RegisterInput) => Promise<RegisterResult>;
  updateAvatar: (avatarGender: AvatarGender) => Promise<UserProfile>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [serviceError, setServiceError] = useState<string | null>(null);
  const [pendingRecoveryCode, setPendingRecoveryCode] = useState<string | null>(null);

  const checkSession = useCallback(async () => {
    setLoading(true);
    setServiceError(null);
    try {
      const res = await apiRequest<{ user: UserProfile }>('/api/auth/me', { timeoutMs: 12000 });
      setUser(res.user);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 503 || err.status === 504 || err.status >= 500)) {
        setServiceError(err.message);
      } else {
        setAuthToken(null);
        setUser(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    checkSession();
  }, [checkSession]);

  const login = useCallback(async (identifier: string, password: string) => {
    setServiceError(null);
    const res = await apiRequest<{ user: UserProfile; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password }),
      timeoutMs: 15000,
    });
    setAuthToken(res.token);
    setUser(res.user);
  }, []);

  const register = useCallback(async (input: RegisterInput): Promise<RegisterResult> => {
    setServiceError(null);
    const res = await apiRequest<{ user: UserProfile; token: string; recoveryCode?: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
      timeoutMs: 15000,
    });
    setAuthToken(res.token);
    setUser(res.user);
    if (res.recoveryCode) {
      setPendingRecoveryCode(res.recoveryCode);
    }
    return { recoveryCode: res.recoveryCode };
  }, []);

  const updateAvatar = useCallback(async (avatarGender: AvatarGender): Promise<UserProfile> => {
    const avatarId: AvatarId = avatarGender === 'female' ? 'leia' : 'casco';
    const res = await apiRequest<{ user: UserProfile }>('/api/auth/avatar', {
      method: 'PUT',
      body: JSON.stringify({ avatarGender, avatarId }),
      timeoutMs: 12000,
    });
    setUser(res.user);
    return res.user;
  }, []);

  const clearPendingRecoveryCode = useCallback(() => {
    setPendingRecoveryCode(null);
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST', timeoutMs: 8000 });
    } catch {
      // Ignore network errors on logout
    }
    setPendingRecoveryCode(null);
    setAuthToken(null);
    setUser(null);
    setServiceError(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        serviceError,
        pendingRecoveryCode,
        clearPendingRecoveryCode,
        retrySessionCheck: checkSession,
        login,
        register,
        updateAvatar,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth deve ser usado dentro de AuthProvider');
  return ctx;
}
