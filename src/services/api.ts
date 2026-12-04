const LEGACY_TOKEN_KEY = 'gf_auth_token';

// Keep Bearer token strictly in memory (never localStorage/sessionStorage).
// Cross-reload persistence is handled securely via HttpOnly Partitioned cookies.
let memoryToken: string | null = null;

// Safely clear any legacy token previously saved in localStorage without crashing in restricted iframes.
try {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.removeItem(LEGACY_TOKEN_KEY);
  }
} catch {
  // Ignore storage restrictions
}

export function setAuthToken(token: string | null): void {
  memoryToken = token;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(LEGACY_TOKEN_KEY);
    }
  } catch {
    // Ignore storage restrictions
  }
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export class ApiError extends Error {
  status: number;
  data?: unknown;
  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
}

const API_BASE_URL = String(import.meta.env?.VITE_API_BASE_URL || '').replace(/\/+$/, '');

function resolveApiUrl(url: string): string {
  if (!API_BASE_URL || /^https?:\/\//i.test(url)) return url;
  return `${API_BASE_URL}${url.startsWith('/') ? url : `/${url}`}`;
}

export async function apiRequest<T>(url: string, options: ApiRequestOptions = {}): Promise<T> {
  const { timeoutMs, signal: externalSignal, ...fetchOptions } = options;
  const headers = new Headers(fetchOptions.headers || {});
  if (!headers.has('Content-Type') && fetchOptions.body) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'GranaGO');
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  let controller: AbortController | null = null;
  let timerId: number | null = null;
  let signal = externalSignal;

  if (timeoutMs && timeoutMs > 0) {
    controller = new AbortController();
    signal = controller.signal;
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', () => controller?.abort(), { once: true });
      }
    }
    timerId = window.setTimeout(() => controller?.abort(), timeoutMs);
  }

  let res: Response;
  try {
    res = await fetch(resolveApiUrl(url), {
      ...fetchOptions,
      headers,
      credentials: 'include',
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError(
        'A operação excedeu o tempo limite de resposta. Verifique sua conexão ou tente novamente.',
        504,
      );
    }
    throw new ApiError(
      'Não foi possível conectar ao servidor do GRANA GO. Tente novamente em instantes.',
      503,
    );
  } finally {
    if (timerId !== null) {
      window.clearTimeout(timerId);
    }
  }

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    const msg =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : res.status === 503
          ? 'Serviço temporariamente indisponível. Tente novamente em instantes.'
          : res.status === 504
            ? 'O servidor demorou para responder (tempo limite excedido).'
            : `Erro na requisição (${res.status})`;
    throw new ApiError(msg, res.status, data);
  }

  return data as T;
}

export async function fetchAuthorizedBlob(url: string): Promise<Blob> {
  const headers = new Headers();
  headers.set('X-Requested-With', 'GranaGO');
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const res = await fetch(resolveApiUrl(url), {
    headers,
    credentials: 'include',
  });
  if (!res.ok) {
    throw new ApiError(`Não foi possível carregar o arquivo (${res.status})`, res.status);
  }
  return res.blob();
}
