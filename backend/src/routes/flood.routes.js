import express from 'express';
import {
  assessAssam48hFlood,
  getAssam48hModelInfo,
  getFloodDistrictRainfall,
  predictAssam48hFlood,
  predictFlood,
} from '../controllers/flood.controller.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import {
  validateAssam48hAssessRequest,
  validateAssam48hPredictionRequest,
  validateDistrictRainfallQuery,
  validateFloodPredictionRequest,
} from '../middleware/validateFloodPrediction.js';

const router = express.Router();

// Protected by existing JWT authentication and ADMIN RBAC authorization
router.get(
  '/rainfall',
  authenticate,
  requireRole('ADMIN'),
  validateDistrictRainfallQuery,
  getFloodDistrictRainfall
);

router.post(
  '/predict',
  authenticate,
  requireRole('ADMIN'),
  validateFloodPredictionRequest,
  predictFlood
);

router.get(
  '/assam-48h/model-info',
  authenticate,
  requireRole('ADMIN'),
  getAssam48hModelInfo
);

router.post(
  '/assam-48h/predict',
  authenticate,
  requireRole('ADMIN'),
  validateAssam48hPredictionRequest,
  predictAssam48hFlood
);

router.post(
  '/assam-48h/assess',
  authenticate,
  requireRole('ADMIN'),
  validateAssam48hAssessRequest,
  assessAssam48hFlood
);

export default router;
