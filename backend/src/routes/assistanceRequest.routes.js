import express from 'express';
import {
  createAssistanceRequest,
  getMyAssistanceRequests,
  getMyAssistanceRequestById,
  cancelMyAssistanceRequest,
} from '../controllers/assistanceRequest.controller.js';
import { authenticate } from '../middleware/auth.js';
import { requireFields } from '../middleware/validate.js';

const router = express.Router();

// All citizen assistance request endpoints require authenticated user
router.use(authenticate);

router.post(
  '/',
  requireFields([
    'category',
    'stateCode',
    'districtLgdCode',
    'address',
    'peopleCount',
    'description',
    'contactNumber',
  ]),
  createAssistanceRequest
);
router.get('/my', getMyAssistanceRequests);
router.patch('/:id/cancel', cancelMyAssistanceRequest);
router.get('/:id', getMyAssistanceRequestById);

export default router;
