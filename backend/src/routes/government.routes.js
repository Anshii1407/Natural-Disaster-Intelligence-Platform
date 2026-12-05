import express from 'express';
import {
  getDashboardSummary,
  getAllReportsForTriage,
  updateReportStatus,
  createAlert,
  getActiveAlerts,
  cancelAlert,
} from '../controllers/government.controller.js';
import {
  getResources,
  getResourceSummary,
  createResource,
  updateResource,
  updateResourceStatus,
  deleteResource,
} from '../controllers/resource.controller.js';
import {
  getAllAssistanceRequestsAdmin,
  getAssistanceRequestsSummaryAdmin,
  updateAssistanceRequestStatusAdmin,
  allocateResourceToRequestAdmin,
} from '../controllers/assistanceRequest.controller.js';
import { requireFields } from '../middleware/validate.js';
import { authenticate, requireRole } from '../middleware/auth.js';

const router = express.Router();

// All Government Dashboard routes require authenticated ADMIN access
router.use(authenticate, requireRole('ADMIN'));

router.get('/summary', getDashboardSummary);
router.get('/reports', getAllReportsForTriage);
router.patch('/reports/:id/status', requireFields(['status']), updateReportStatus);
router.post(
  '/alerts',
  requireFields(['title', 'description', 'disasterType', 'severity', 'affectedArea', 'expiresAt']),
  createAlert
);
router.get('/alerts', getActiveAlerts);
router.patch('/alerts/:id/cancel', cancelAlert);

// Nationwide Disaster Resource Management
router.get('/resources', getResources);
router.get('/resources/summary', getResourceSummary);
router.post(
  '/resources',
  requireFields(['name', 'category', 'stateCode', 'districtLgdCode', 'quantity']),
  createResource
);
router.put('/resources/:id', updateResource);
router.patch('/resources/:id', updateResource);
router.patch('/resources/:id/status', requireFields(['status']), updateResourceStatus);
router.delete('/resources/:id', deleteResource);

// Government Citizen Assistance Requests Management
router.get('/assistance-requests', getAllAssistanceRequestsAdmin);
router.get('/assistance-requests/summary', getAssistanceRequestsSummaryAdmin);
router.patch(
  '/assistance-requests/:id/status',
  requireFields(['status']),
  updateAssistanceRequestStatusAdmin
);
router.patch(
  '/assistance-requests/:id/allocate',
  requireFields(['resourceId']),
  allocateResourceToRequestAdmin
);

export default router;
