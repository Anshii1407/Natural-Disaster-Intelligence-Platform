import rateLimit from 'express-rate-limit';

/**
 * Factory to create rate-limiting middleware for sensitive authentication endpoints.
 *
 * @param {Object} [customOptions] - Custom configuration overrides
 * @returns {Function} Express rate limit middleware
 */
export const createAuthLimiter = (customOptions = {}) => {
  const windowMs =
    customOptions.windowMs ||
    (process.env.AUTH_RATE_LIMIT_WINDOW_MS
      ? parseInt(process.env.AUTH_RATE_LIMIT_WINDOW_MS, 10)
      : 15 * 60 * 1000); // Default 15 minutes

  const limit =
    customOptions.limit !== undefined
      ? customOptions.limit
      : process.env.AUTH_RATE_LIMIT_MAX
      ? parseInt(process.env.AUTH_RATE_LIMIT_MAX, 10)
      : 10; // Default 10 requests per window

  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    statusCode: 429,
    validate: { xForwardedForHeader: false, default: true },
    handler: (req, res) => {
      res.status(429).json({
        success: false,
        error: 'Too Many Requests',
        message: 'Too many authentication attempts from this IP address. Please try again after 15 minutes.',
      });
    },
    ...customOptions,
  });
};

/**
 * Standard rate limiter for public authentication endpoints (register and login).
 */
export const authLimiter = createAuthLimiter();

const resetRateLimitHandler = (req, res) => {
  res.status(429).json({
    success: false,
    error: 'Too Many Requests',
    message: 'Too many password reset attempts from this IP address. Please try again later.',
  });
};

/**
 * Dedicated per-endpoint rate limiters for password-reset endpoints so React StrictMode
 * validation fetches or normal retries do not prematurely exhaust a shared bucket.
 */
export const forgotPasswordLimiter = createAuthLimiter({
  limit: process.env.PASSWORD_RESET_RATE_LIMIT_MAX
    ? parseInt(process.env.PASSWORD_RESET_RATE_LIMIT_MAX, 10)
    : 5,
  handler: resetRateLimitHandler,
});

export const resetValidateLimiter = createAuthLimiter({
  limit: 20,
  handler: resetRateLimitHandler,
});

export const resetPasswordSubmitLimiter = createAuthLimiter({
  limit: 10,
  handler: resetRateLimitHandler,
});

export const passwordResetLimiter = forgotPasswordLimiter;

export default authLimiter;
