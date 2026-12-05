import React, { useState, useEffect, useCallback } from 'react';
import { AuthContext } from './authContextDef';
import { loginApi, registerApi, getMeApi } from '../services/authApi';
import {
  TOKEN_STORAGE_KEY,
  SESSION_EXPIRED_EVENT,
  isJwtTokenValidAndUnexpired,
  getJwtRemainingMs,
} from '../utils/jwtClient';

const MAX_TIMEOUT_MS = 2147483647;

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  const clearSessionState = useCallback(() => {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    setToken(null);
    setUser(null);
  }, []);

  // Initialize auth state on mount from stored JWT token
  useEffect(() => {
    let isMounted = true;

    async function initializeAuth() {
      const storedToken = localStorage.getItem(TOKEN_STORAGE_KEY);
      if (!storedToken || !isJwtTokenValidAndUnexpired(storedToken)) {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
        if (isMounted) {
          setToken(null);
          setUser(null);
          setIsLoading(false);
        }
        return;
      }

      try {
        const response = await getMeApi(storedToken);
        const verifiedUser = response?.user;
        if (
          isMounted &&
          verifiedUser &&
          ['CITIZEN', 'ADMIN'].includes(verifiedUser.role) &&
          isJwtTokenValidAndUnexpired(storedToken)
        ) {
          setToken(storedToken);
          setUser(verifiedUser);
        } else {
          localStorage.removeItem(TOKEN_STORAGE_KEY);
          if (isMounted) {
            setToken(null);
            setUser(null);
          }
        }
      } catch {
        // Token is invalid, expired, or server rejected it: safely purge
        localStorage.removeItem(TOKEN_STORAGE_KEY);
        if (isMounted) {
          setToken(null);
          setUser(null);
        }
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    }

    initializeAuth();

    return () => {
      isMounted = false;
    };
  }, []);

  // Automatically log out when the active JWT reaches its `exp` deadline
  useEffect(() => {
    if (!token) return undefined;

    const remainingMs = getJwtRemainingMs(token);
    const delayMs = Math.min(Math.max(0, remainingMs), MAX_TIMEOUT_MS);
    const timer = setTimeout(() => {
      clearSessionState();
    }, delayMs);

    return () => clearTimeout(timer);
  }, [token, clearSessionState]);

  // Synchronize logout across browser tabs, bfcache restores, history back, and API 401s
  useEffect(() => {
    const verifyActiveStorageSession = () => {
      const storedToken = localStorage.getItem(TOKEN_STORAGE_KEY);
      if (!storedToken || !isJwtTokenValidAndUnexpired(storedToken)) {
        clearSessionState();
      }
    };

    const handleStorage = (e) => {
      if (e.key === null || e.key === TOKEN_STORAGE_KEY) {
        verifyActiveStorageSession();
      }
    };

    const handlePageShow = () => {
      verifyActiveStorageSession();
    };

    const handlePopState = () => {
      verifyActiveStorageSession();
    };

    const handleSessionExpired = () => {
      clearSessionState();
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('popstate', handlePopState);
    window.addEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);

    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
    };
  }, [clearSessionState]);

  const login = useCallback(async (email, password) => {
    const data = await loginApi({ email, password });
    if (
      data?.token &&
      data?.user &&
      ['CITIZEN', 'ADMIN'].includes(data.user.role) &&
      isJwtTokenValidAndUnexpired(data.token)
    ) {
      localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
      setToken(data.token);
      setUser(data.user);
      return data.user;
    }
    throw new Error('Authentication response did not contain valid credentials.');
  }, []);

  const register = useCallback(async (name, email, password) => {
    const data = await registerApi({ name, email, password });
    if (
      data?.token &&
      data?.user &&
      ['CITIZEN', 'ADMIN'].includes(data.user.role) &&
      isJwtTokenValidAndUnexpired(data.token)
    ) {
      localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
      setToken(data.token);
      setUser(data.user);
      return data.user;
    }
    throw new Error('Registration response did not contain valid user credentials.');
  }, []);

  const logout = useCallback(() => {
    clearSessionState();
  }, [clearSessionState]);

  const hasValidSession = Boolean(user && token && isJwtTokenValidAndUnexpired(token));

  const value = {
    user: hasValidSession ? user : null,
    token: hasValidSession ? token : null,
    isLoading,
    isAuthenticated: hasValidSession,
    isAdmin: hasValidSession && user?.role === 'ADMIN',
    login,
    register,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
