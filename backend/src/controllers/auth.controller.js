import crypto from 'crypto';
import User from '../models/User.js';
import { generateToken } from '../utils/jwt.js';
import { getDatabaseStatus } from '../config/db.js';
import {
  sendPasswordResetEmail,
  isEmailDeliveryConfigured,
} from '../services/emailService.js';

export const __authControllerTestDeps = {
  User,
  getDatabaseStatus,
  sendPasswordResetEmail,
  isEmailDeliveryConfigured,
};

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

function hashResetToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function getResetExpiryMinutes() {
  const raw = parseInt(process.env.PASSWORD_RESET_TOKEN_EXPIRY_MINUTES || '20', 10);
  if (!Number.isFinite(raw)) return 20;
  return Math.min(Math.max(raw, 15), 30);
}

const DEV_RESET_ORIGINS = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5174',
  'http://localhost:5175',
  'http://127.0.0.1:5175',
]);

function getResetPasswordBaseUrl(req) {
  const configuredBase = (process.env.RESET_PASSWORD_URL_BASE || '').trim();
  if (configuredBase) {
    return configuredBase.replace(/\/+$/, '');
  }
  const configuredClient = (process.env.CLIENT_URL || '')
    .split(',')[0]
    .trim()
    .replace(/\/+$/, '');
  if (configuredClient) {
    return `${configuredClient}/reset-password`;
  }
  const reqOrigin = typeof req?.get === 'function' ? (req.get('origin') || '').trim() : '';
  if (process.env.NODE_ENV !== 'production' && DEV_RESET_ORIGINS.has(reqOrigin)) {
    return `${reqOrigin}/reset-password`;
  }
  return 'http://localhost:5173/reset-password';
}

export function validateNewPasswordStrength(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    return 'Password must be between 8 and 128 characters long.';
  }
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
    return 'Password must include at least one uppercase letter, one lowercase letter, and one number.';
  }
  return null;
}

/**
 * Public Citizen Registration
 * SECURITY RULE: Public registration creates CITIZEN accounts only.
 * Any role parameter supplied in req.body is strictly overridden to 'CITIZEN'.
 */
export const register = async (req, res, next) => {
  try {
    const { isConnected } = __authControllerTestDeps.getDatabaseStatus();
    if (!isConnected) {
      return res.status(503).json({
        success: false,
        error: 'Database Unavailable',
        message: 'MongoDB Atlas is not connected. User registration is temporarily unavailable.',
      });
    }

    const { name, email, password } = req.body;

    // Basic format checks
    if (!name || typeof name !== 'string' || name.trim().length < 2) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Input',
        message: 'Name must be at least 2 characters long.',
      });
    }

    if (!email || typeof email !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'Invalid Input',
        message: 'A valid email address is required.',
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    if (!emailRegex.test(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Input',
        message: 'Please provide a valid email format.',
      });
    }

    if (!password || typeof password !== 'string' || password.length < 6) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Input',
        message: 'Password must be at least 6 characters long.',
      });
    }

    // Check if email is already registered
    const existingUser = await __authControllerTestDeps.User.findOne({ email: normalizedEmail });
    if (existingUser) {
      return res.status(400).json({
        success: false,
        error: 'Email In Use',
        message: 'An account with this email address already exists.',
      });
    }

    // Strict Role Enforcement: CITIZEN only
    const user = await __authControllerTestDeps.User.create({
      name: name.trim(),
      email: normalizedEmail,
      password,
      role: 'CITIZEN', // Never allow 'ADMIN' from public registration
    });

    const token = generateToken({
      id: user._id.toString(),
      role: user.role,
      email: user.email,
      tokenVersion: user.tokenVersion ?? 0,
    });

    res.status(201).json({
      success: true,
      message: 'Citizen account registered successfully.',
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * User Login (CITIZEN or ADMIN)
 * Authenticates user credentials and returns signed JWT token.
 */
export const login = async (req, res, next) => {
  try {
    const { isConnected } = __authControllerTestDeps.getDatabaseStatus();
    if (!isConnected) {
      return res.status(503).json({
        success: false,
        error: 'Database Unavailable',
        message: 'MongoDB Atlas is not connected. User authentication is temporarily unavailable.',
      });
    }

    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        error: 'Missing Credentials',
        message: 'Both email and password are required to log in.',
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    // Retrieve user including hashed password field
    const user = await __authControllerTestDeps.User.findOne({ email: normalizedEmail }).select('+password');
    if (!user) {
      return res.status(401).json({
        success: false,
        error: 'Invalid Credentials',
        message: 'Invalid email or password.',
      });
    }

    if (!user.isActive) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden',
        message: 'User account has been deactivated. Please contact support.',
      });
    }

    const isMatch = await user.matchPassword(password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        error: 'Invalid Credentials',
        message: 'Invalid email or password.',
      });
    }

    const token = generateToken({
      id: user._id.toString(),
      role: user.role,
      email: user.email,
      tokenVersion: user.tokenVersion ?? 0,
    });

    res.status(200).json({
      success: true,
      message: 'Authentication successful.',
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Get Authenticated User Profile
 * Returns currently logged-in user profile from req.user
 */
export const getMe = async (req, res, next) => {
  try {
    res.status(200).json({
      success: true,
      user: {
        id: req.user._id || req.user.id,
        name: req.user.name,
        email: req.user.email,
        role: req.user.role,
      },
    });
  } catch (error) {
    next(error);
  }
};

const GENERIC_FORGOT_MESSAGE =
  'If an active account is registered with that email address, password reset instructions have been sent.';

/**
 * Forgot Password
 * Generates a single-use cryptographic reset token, stores only its SHA-256 hash
 * with a 15-30 minute expiry, sends reset email when SMTP is configured,
 * and always returns a generic non-enumerating response.
 */
export const forgotPassword = async (req, res, next) => {
  try {
    const { isConnected } = __authControllerTestDeps.getDatabaseStatus();
    if (!isConnected) {
      return res.status(503).json({
        success: false,
        error: 'Database Unavailable',
        message: 'Database is not connected. Password reset is temporarily unavailable.',
      });
    }

    const rawEmail = req.body?.email;
    if (!rawEmail || typeof rawEmail !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'Invalid Input',
        message: 'A valid email address is required.',
      });
    }

    const normalizedEmail = rawEmail.trim().toLowerCase();
    if (!EMAIL_REGEX.test(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Input',
        message: 'Please provide a valid email format.',
      });
    }

    // Fail clearly before querying user so attackers cannot enumerate accounts
    if (!__authControllerTestDeps.isEmailDeliveryConfigured()) {
      console.warn(
        '[Auth Email] Password reset requested while SMTP delivery is NOT configured (missing SMTP_HOST, SMTP_USER, or SMTP_PASS).'
      );
      return res.status(503).json({
        success: false,
        error: 'Email Delivery Not Configured',
        message:
          'Password reset email service is not configured on this server. Please configure SMTP credentials (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM) in backend/.env.',
      });
    }

    const user = await __authControllerTestDeps.User.findOne({ email: normalizedEmail });
    if (!user || !user.isActive) {
      return res.status(200).json({
        success: true,
        message: GENERIC_FORGOT_MESSAGE,
      });
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashResetToken(rawToken);
    const expiresMinutes = getResetExpiryMinutes();
    const expiresAt = new Date(Date.now() + expiresMinutes * 60 * 1000);

    user.resetPasswordTokenHash = tokenHash;
    user.resetPasswordExpiresAt = expiresAt;
    await user.save();

    const resetUrl = `${getResetPasswordBaseUrl(req)}?token=${encodeURIComponent(rawToken)}`;

    try {
      await __authControllerTestDeps.sendPasswordResetEmail({
        to: user.email,
        recipientName: user.name,
        resetUrl,
        expiresMinutes,
      });
    } catch (mailErr) {
      // Never leak reset tokens in error messages or logs
      console.error(`[Auth Email] Failed to send password reset email: ${mailErr.message}`);
      return res.status(503).json({
        success: false,
        error: 'Email Delivery Failed',
        message: 'Unable to send password reset email right now. Please verify SMTP settings and try again.',
      });
    }

    return res.status(200).json({
      success: true,
      message: GENERIC_FORGOT_MESSAGE,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * Validate Reset Password Token
 * Verifies whether a submitted reset token matches an unexpired user record.
 */
export const validateResetToken = async (req, res, next) => {
  try {
    const { isConnected } = __authControllerTestDeps.getDatabaseStatus();
    if (!isConnected) {
      return res.status(503).json({
        success: false,
        error: 'Database Unavailable',
        message: 'Database is not connected.',
      });
    }

    const rawToken = typeof req.query?.token === 'string' ? req.query.token.trim() : '';
    if (!rawToken || rawToken.length < 32) {
      return res.status(400).json({
        success: false,
        valid: false,
        error: 'Invalid or Expired Token',
        message: 'This password reset link is invalid or has expired. Please request a new one.',
      });
    }

    const tokenHash = hashResetToken(rawToken);
    const user = await __authControllerTestDeps.User.findOne({
      resetPasswordTokenHash: tokenHash,
      resetPasswordExpiresAt: { $gt: new Date() },
      isActive: true,
    });

    if (!user) {
      return res.status(400).json({
        success: false,
        valid: false,
        error: 'Invalid or Expired Token',
        message: 'This password reset link is invalid or has expired. Please request a new one.',
      });
    }

    return res.status(200).json({
      success: true,
      valid: true,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * Reset Password
 * Validates token & strength, atomically consumes single-use token, hashes new password
 * via bcrypt pre-save hook, and increments tokenVersion to invalidate all existing sessions.
 */
export const resetPassword = async (req, res, next) => {
  try {
    const { isConnected } = __authControllerTestDeps.getDatabaseStatus();
    if (!isConnected) {
      return res.status(503).json({
        success: false,
        error: 'Database Unavailable',
        message: 'Database is not connected. Password reset is temporarily unavailable.',
      });
    }

    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const newPassword = req.body?.password;
    const confirmPassword = req.body?.confirmPassword;

    if (!rawToken || rawToken.length < 32) {
      return res.status(400).json({
        success: false,
        error: 'Invalid or Expired Token',
        message: 'This password reset link is invalid or has expired. Please request a new one.',
      });
    }

    const strengthError = validateNewPasswordStrength(newPassword);
    if (strengthError) {
      return res.status(400).json({
        success: false,
        error: 'Weak Password',
        message: strengthError,
      });
    }

    if (confirmPassword !== undefined && newPassword !== confirmPassword) {
      return res.status(400).json({
        success: false,
        error: 'Password Mismatch',
        message: 'Password and confirmation do not match.',
      });
    }

    const tokenHash = hashResetToken(rawToken);

    // Atomically consume the single-use reset token so it cannot be reused concurrently
    const user = await __authControllerTestDeps.User.findOneAndUpdate(
      {
        resetPasswordTokenHash: tokenHash,
        resetPasswordExpiresAt: { $gt: new Date() },
      },
      {
        $set: {
          resetPasswordTokenHash: null,
          resetPasswordExpiresAt: null,
        },
      },
      { returnDocument: 'after' }
    );

    if (!user) {
      return res.status(400).json({
        success: false,
        error: 'Invalid or Expired Token',
        message: 'This password reset token is invalid, expired, or has already been used.',
      });
    }

    if (!user.isActive) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden',
        message: 'User account has been deactivated.',
      });
    }

    user.password = newPassword;
    user.resetPasswordTokenHash = null;
    user.resetPasswordExpiresAt = null;
    user.passwordChangedAt = new Date();
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    await user.save();

    return res.status(200).json({
      success: true,
      message: 'Your password has been reset successfully. You can now sign in with your new password.',
    });
  } catch (error) {
    return next(error);
  }
};
