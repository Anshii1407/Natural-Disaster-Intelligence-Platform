import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { KeyRound, Mail, ArrowLeft, AlertCircle, CheckCircle2, Loader2, ShieldCheck } from 'lucide-react';
import StatusBadge from '../components/common/StatusBadge';
import { forgotPasswordApi } from '../services/authApi';

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [formError, setFormError] = useState('');
  const [submittedMessage, setSubmittedMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    setSubmittedMessage('');

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setFormError('Please enter your registered email address.');
      return;
    }
    if (!EMAIL_REGEX.test(trimmedEmail)) {
      setFormError('Please provide a valid email format.');
      return;
    }

    try {
      setIsSubmitting(true);
      const res = await forgotPasswordApi({ email: trimmedEmail });
      setSubmittedMessage(
        res?.message ||
          'If an active account is registered with that email address, password reset instructions have been sent.'
      );
      setEmail('');
    } catch (err) {
      setFormError(err?.message || 'Unable to process your password reset request right now.');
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
            <StatusBadge variant="info">Account Recovery</StatusBadge>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-cool-white">
            Forgot Password
          </h1>
          <p className="text-xs sm:text-sm text-cool-muted max-w-sm mx-auto">
            Enter your registered email address and we will send a secure single-use password reset link if an active account exists.
          </p>
        </div>

        <div className="bg-navy-surface border border-navy-border rounded-2xl p-6 sm:p-8 shadow-xl space-y-5">
          {submittedMessage && (
            <div
              role="status"
              className="flex items-start gap-3 p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 text-xs sm:text-sm"
            >
              <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-400" />
              <div className="flex-1 leading-snug">{submittedMessage}</div>
            </div>
          )}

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
                htmlFor="forgot-email"
                className="block text-xs font-medium uppercase tracking-wider text-cool-muted"
              >
                Registered Email Address
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-cool-faint">
                  <Mail className="w-4 h-4" />
                </div>
                <input
                  id="forgot-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@agency.gov or personal@domain.com"
                  autoComplete="email"
                  disabled={isSubmitting}
                  required
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-navy-elevated/70 border border-navy-border text-cool-white placeholder:text-cool-faint/60 text-sm focus:outline-none focus:ring-2 focus:ring-electric focus:border-electric transition-colors disabled:opacity-60"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-electric hover:bg-electric-hover text-white text-sm font-semibold tracking-wide transition-all duration-150 shadow-md shadow-electric/20 disabled:opacity-60 cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Sending Reset Instructions...</span>
                </>
              ) : (
                <span>Send Reset Link</span>
              )}
            </button>
          </form>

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
          <span>Reset links are single-use and expire automatically for security</span>
        </div>
      </div>
    </div>
  );
}
