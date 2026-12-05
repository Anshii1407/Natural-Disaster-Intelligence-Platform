import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Lock,
  Eye,
  EyeOff,
  AlertCircle,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  ArrowLeft,
  KeyRound,
} from 'lucide-react';
import StatusBadge from '../components/common/StatusBadge';
import { useAuth } from '../hooks/useAuth';
import { validateResetTokenApi, resetPasswordApi } from '../services/authApi';

function checkPasswordRules(password) {
  return {
    minLength: password.length >= 8 && password.length <= 128,
    hasUpper: /[A-Z]/.test(password),
    hasLower: /[a-z]/.test(password),
    hasDigit: /\d/.test(password),
  };
}

function ResetPasswordFormView({ token }) {
  const { logout } = useAuth();

  const [tokenState, setTokenState] = useState({
    status: token ? 'checking' : 'invalid',
    error: token ? '' : 'No password reset token was found in this link.',
  });
  const [retryNonce, setRetryNonce] = useState(0);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [formError, setFormError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!token) return undefined;

    const controller = new AbortController();
    let active = true;

    validateResetTokenApi(token, { signal: controller.signal })
      .then(() => {
        if (!active) return;
        setTokenState({ status: 'valid', error: '' });
      })
      .catch((err) => {
        if (!active || err?.name === 'AbortError') return;
        if (err?.status && err.status !== 400) {
          setTokenState({
            status: 'error',
            error:
              err?.message || 'Unable to verify this reset link right now. Please retry.',
          });
          return;
        }
        setTokenState({
          status: 'invalid',
          error:
            err?.message ||
            'This password reset link is invalid, expired, or has already been used.',
        });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [token, retryNonce]);

  const rules = checkPasswordRules(password);
  const passwordValid = rules.minLength && rules.hasUpper && rules.hasLower && rules.hasDigit;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');

    if (!passwordValid) {
      setFormError(
        'Password must be 8–128 characters long and include uppercase, lowercase, and numeric characters.'
      );
      return;
    }

    if (password !== confirmPassword) {
      setFormError('Passwords do not match. Please re-enter.');
      return;
    }

    try {
      setIsSubmitting(true);
      const res = await resetPasswordApi({ token, password, confirmPassword });
      logout();
      setSuccessMsg(
        res?.message ||
          'Your password has been reset successfully. You can now sign in with your new password.'
      );
      setPassword('');
      setConfirmPassword('');
    } catch (err) {
      setFormError(
        err?.message || 'Unable to reset password. The reset link may have expired or already been used.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col items-center justify-center py-6 sm:py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-electric/15 border border-electric/30 text-electric shadow-sm mb-2">
            <KeyRound className="w-6 h-6" />
          </div>
          <div className="flex items-center justify-center gap-2">
            <StatusBadge variant="info">Password Recovery</StatusBadge>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-cool-white">
            Set New Password
          </h1>
          <p className="text-xs sm:text-sm text-cool-muted max-w-sm mx-auto">
            Create a strong new password for your NDIP account. Resetting your password invalidates all previous login sessions.
          </p>
        </div>

        <div className="bg-navy-surface border border-navy-border rounded-2xl p-6 sm:p-8 shadow-xl space-y-5">
          {tokenState.status === 'checking' && (
            <div className="py-8 flex flex-col items-center justify-center space-y-3 text-center">
              <Loader2 className="w-7 h-7 text-electric animate-spin" />
              <p className="text-xs sm:text-sm text-cool-muted">Validating password reset link...</p>
            </div>
          )}

          {tokenState.status === 'invalid' && !successMsg && (
            <div className="space-y-4 text-center">
              <div
                role="alert"
                className="flex items-start gap-3 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs sm:text-sm text-left"
              >
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-rose-400" />
                <div className="flex-1 leading-snug">{tokenState.error}</div>
              </div>
              <Link
                to="/forgot-password"
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-electric hover:bg-electric-hover text-white text-xs sm:text-sm font-semibold"
              >
                <span>Request a New Reset Link</span>
              </Link>
            </div>
          )}

          {tokenState.status === 'error' && !successMsg && (
            <div className="space-y-4 text-center">
              <div
                role="alert"
                className="flex items-start gap-3 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs sm:text-sm text-left"
              >
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-rose-400" />
                <div className="flex-1 leading-snug">{tokenState.error}</div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setTokenState({ status: 'checking', error: '' });
                  setRetryNonce((n) => n + 1);
                }}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-electric hover:bg-electric-hover text-white text-xs sm:text-sm font-semibold cursor-pointer"
              >
                <span>Retry Verification</span>
              </button>
            </div>
          )}

          {successMsg && (
            <div className="space-y-4 text-center">
              <div
                role="status"
                className="flex items-start gap-3 p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 text-xs sm:text-sm text-left"
              >
                <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-400" />
                <div className="flex-1 leading-snug">{successMsg}</div>
              </div>
              <Link
                to="/login"
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-electric hover:bg-electric-hover text-white text-sm font-semibold"
              >
                <span>Sign In with New Password</span>
              </Link>
            </div>
          )}

          {tokenState.status === 'valid' && !successMsg && (
            <>
              {formError && (
                <div
                  role="alert"
                  className="flex items-start gap-3 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs sm:text-sm"
                >
                  <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-rose-400" />
                  <div className="flex-1 leading-snug">{formError}</div>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                <div className="space-y-1.5">
                  <label
                    htmlFor="reset-password"
                    className="block text-xs font-medium uppercase tracking-wider text-cool-muted"
                  >
                    New Password
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-cool-faint">
                      <Lock className="w-4 h-4" />
                    </div>
                    <input
                      id="reset-password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Create a strong new password"
                      autoComplete="new-password"
                      disabled={isSubmitting}
                      required
                      className="w-full pl-10 pr-10 py-2.5 rounded-xl bg-navy-elevated/70 border border-navy-border text-cool-white placeholder:text-cool-faint/60 text-sm focus:outline-none focus:ring-2 focus:ring-electric focus:border-electric transition-colors disabled:opacity-60"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      disabled={isSubmitting}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-cool-faint hover:text-cool-muted"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="reset-confirm-password"
                    className="block text-xs font-medium uppercase tracking-wider text-cool-muted"
                  >
                    Confirm New Password
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-cool-faint">
                      <Lock className="w-4 h-4" />
                    </div>
                    <input
                      id="reset-confirm-password"
                      type={showPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your new password"
                      autoComplete="new-password"
                      disabled={isSubmitting}
                      required
                      className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-navy-elevated/70 border border-navy-border text-cool-white placeholder:text-cool-faint/60 text-sm focus:outline-none focus:ring-2 focus:ring-electric focus:border-electric transition-colors disabled:opacity-60"
                    />
                  </div>
                </div>

                {/* Password Strength Guidelines */}
                <ul className="p-3 rounded-xl bg-navy-base border border-navy-border space-y-1 text-[11px]">
                  <li className={rules.minLength ? 'text-emerald-300' : 'text-cool-muted'}>
                    {rules.minLength ? '✓' : '•'} At least 8 characters (max 128)
                  </li>
                  <li className={rules.hasUpper ? 'text-emerald-300' : 'text-cool-muted'}>
                    {rules.hasUpper ? '✓' : '•'} At least 1 uppercase letter (A–Z)
                  </li>
                  <li className={rules.hasLower ? 'text-emerald-300' : 'text-cool-muted'}>
                    {rules.hasLower ? '✓' : '•'} At least 1 lowercase letter (a–z)
                  </li>
                  <li className={rules.hasDigit ? 'text-emerald-300' : 'text-cool-muted'}>
                    {rules.hasDigit ? '✓' : '•'} At least 1 number (0–9)
                  </li>
                </ul>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-electric hover:bg-electric-hover text-white text-sm font-semibold tracking-wide transition-all duration-150 shadow-md shadow-electric/20 disabled:opacity-60 cursor-pointer"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Resetting Password...</span>
                    </>
                  ) : (
                    <span>Reset Password</span>
                  )}
                </button>
              </form>
            </>
          )}

          <div className="pt-4 border-t border-navy-border/60 text-center">
            <Link
              to="/login"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-electric hover:text-electric-hover"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Back to Sign In</span>
            </Link>
          </div>
        </div>

        <div className="flex items-center justify-center gap-2 text-[11px] text-cool-faint text-center">
          <ShieldCheck className="w-4 h-4 text-cool-muted" />
          <span>Existing login sessions are automatically invalidated upon reset</span>
        </div>
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = (searchParams.get('token') || '').trim();
  return <ResetPasswordFormView key={token} token={token} />;
}
