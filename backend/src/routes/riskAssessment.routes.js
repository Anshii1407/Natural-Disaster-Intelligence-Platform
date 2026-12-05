import express from 'express';
import {
  createAssessment,
  getLatestAssessments,
  getAssessmentHistory,
} from '../controllers/riskAssessment.controller.js';
import { getFloodDistrictRainfall } from '../controllers/flood.controller.js';
import { requireFields } from '../middleware/validate.js';
import { authenticateInternalOrAdmin, optionalAuthenticate } from '../middleware/auth.js';
import { validateDistrictRainfallQuery } from '../middleware/validateFloodPrediction.js';

const router = express.Router();

// Risk assessment ingestion requires authorized AI internal service or NDIP ADMIN
router.post(
  '/',
  authenticateInternalOrAdmin,
  requireFields(['disasterType', 'region', 'coordinates', 'riskLevel']),
  createAssessment
);
router.get('/latest', getLatestAssessments);
router.get('/history', getAssessmentHistory);
router.get(
  '/rainfall',
  optionalAuthenticate,
  validateDistrictRainfallQuery,
  getFloodDistrictRainfall
);

export default router;
