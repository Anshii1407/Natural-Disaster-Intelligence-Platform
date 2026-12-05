import express from 'express';
import {
  register,
  login,
  getMe,
  forgotPassword,
  validateResetToken,
  resetPassword,
} from '../controllers/auth.controller.js';
import { authenticate } from '../middleware/auth.js';
import { requireFields } from '../middleware/validate.js';
import authLimiter, {
  forgotPasswordLimiter,
  resetValidateLimiter,
  resetPasswordSubmitLimiter,
} from '../middleware/rateLimiter.js';

const router = express.Router();

router.post('/register', authLimiter, requireFields(['name', 'email', 'password']), register);
router.post('/login', authLimiter, requireFields(['email', 'password']), login);
router.post('/forgot-password', forgotPasswordLimiter, requireFields(['email']), forgotPassword);
router.get('/reset-password/validate', resetValidateLimiter, validateResetToken);
router.post(
  '/reset-password',
  resetPasswordSubmitLimiter,
  requireFields(['token', 'password']),
  resetPassword
);
router.get('/me', authenticate, getMe);

export default router;
