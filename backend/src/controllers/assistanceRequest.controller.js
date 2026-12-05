import crypto from 'crypto';
import mongoose from 'mongoose';
import AssistanceRequest, {
  ASSISTANCE_CATEGORIES,
  ASSISTANCE_STATUSES,
} from '../models/AssistanceRequest.js';
import DisasterResource from '../models/DisasterResource.js';
import { getDatabaseStatus } from '../config/db.js';
import { validateCoordinates } from '../middleware/validate.js';
import { resolveStateAndDistrict } from '../services/lgdDirectoryService.js';

export const __assistanceTestDeps = {
  getDatabaseStatus,
  AssistanceRequest,
  DisasterResource,
};

function generateRequestCode() {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randPart = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `AST-${datePart}-${randPart}`;
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getOfficialIdentifier(req) {
  if (req.user?.name) {
    return `${req.user.name} (${req.user.email})`;
  }
  return req.user?.email || 'Government Official';
}

function isValidPhotoAttachment(val) {
  if (val === null || val === undefined || val === '') return true;
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (trimmed.length > 600000) return false;
  if (/^https?:\/\/\S+$/i.test(trimmed)) return true;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) return true;
  return false;
}

// POST /api/assistance-requests (Authenticated Citizen or Admin)
export const createAssistanceRequest = async (req, res, next) => {
  try {
    const { isConnected } = __assistanceTestDeps.getDatabaseStatus();
    if (!isConnected) {
      return res.status(503).json({
        success: false,
        error: 'Database Unavailable',
        message: 'Database is not connected. Assistance request could not be submitted.',
      });
    }

    const {
      category,
      stateCode,
      districtLgdCode,
      address,
      landmark,
      coordinates,
      peopleCount,
      description,
      contactNumber,
      photoAttachment,
    } = req.body;

    if (!ASSISTANCE_CATEGORIES.includes(category)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Category',
        message: 'Please select a valid emergency assistance category.',
      });
    }

    const resolvedGeo = resolveStateAndDistrict(stateCode, districtLgdCode);
    if (!resolvedGeo) {
      return res.status(400).json({
        success: false,
        error: 'Invalid State or District',
        message: 'Please select a valid State/UT and matching District.',
      });
    }

    const parsedPeople = Number(peopleCount);
    if (!Number.isInteger(parsedPeople) || parsedPeople < 1 || parsedPeople > 10000) {
      return res.status(400).json({
        success: false,
        error: 'Invalid People Count',
        message: 'Number of people requiring assistance must be an integer between 1 and 10000.',
      });
    }

    const cleanAddress = typeof address === 'string' ? address.trim() : '';
    if (cleanAddress.length < 3 || cleanAddress.length > 250) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Address',
        message: 'Address must be between 3 and 250 characters.',
      });
    }

    const cleanDescription = typeof description === 'string' ? description.trim() : '';
    if (cleanDescription.length < 5 || cleanDescription.length > 1000) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Description',
        message: 'Emergency description must be between 5 and 1000 characters.',
      });
    }

    const cleanPhone = typeof contactNumber === 'string' ? contactNumber.trim() : '';
    if (!/^[+\d\s()-]{7,20}$/.test(cleanPhone)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Contact Number',
        message: 'Please provide a valid contact phone number (7 to 20 characters).',
      });
    }

    if (!isValidPhotoAttachment(photoAttachment)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Photo Attachment',
        message: 'Photo attachment must be a valid image upload (PNG/JPEG/WebP under 450 KB) or image URL.',
      });
    }

    let locationPayload;
    if (coordinates !== undefined && coordinates !== null) {
      if (!validateCoordinates(coordinates)) {
        return res.status(400).json({
          success: false,
          error: 'Invalid Coordinates',
          message: 'GPS coordinates must be [longitude, latitude] within valid geographic bounds.',
        });
      }
      locationPayload = {
        type: 'Point',
        coordinates,
      };
    }

    const userId = req.user._id || req.user.id;
    const requesterName = req.user.name || req.user.email || 'Citizen';

    const doc = await __assistanceTestDeps.AssistanceRequest.create({
      requestCode: generateRequestCode(),
      requestedBy: userId,
      requesterName,
      category,
      stateCode: resolvedGeo.stateCode,
      stateName: resolvedGeo.stateName,
      districtLgdCode: resolvedGeo.districtLgdCode,
      districtName: resolvedGeo.districtName,
      address: cleanAddress,
      landmark: typeof landmark === 'string' ? landmark.trim() : '',
      ...(locationPayload ? { location: locationPayload } : {}),
      peopleCount: parsedPeople,
      description: cleanDescription,
      contactNumber: cleanPhone,
      photoAttachment: photoAttachment ? String(photoAttachment).trim() : null,
      status: 'pending',
      statusHistory: [
        {
          status: 'pending',
          note: 'Emergency assistance request submitted by citizen.',
          updatedBy: requesterName,
          updatedAt: new Date(),
        },
      ],
    });

    return res.status(201).json({
      success: true,
      message: 'Emergency assistance request submitted successfully.',
      data: doc,
    });
  } catch (error) {
    return next(error);
  }
};

// GET /api/assistance-requests/my (Citizen accesses strictly their own requests)
export const getMyAssistanceRequests = async (req, res, next) => {
  try {
    const { isConnected } = __assistanceTestDeps.getDatabaseStatus();
    if (!isConnected) {
      return res.status(200).json({
        success: true,
        total: 0,
        data: [],
        dbConnected: false,
        note: 'Database disconnected.',
      });
    }

    const userId = req.user._id || req.user.id;
    const { status = '', category = '', limit = 50, page = 1 } = req.query;

    const filter = { requestedBy: userId };
    if (status && ASSISTANCE_STATUSES.includes(status)) filter.status = status;
    if (category && ASSISTANCE_CATEGORIES.includes(category)) filter.category = category;

    const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 100);
    const parsedPage = Math.max(parseInt(page, 10) || 1, 1);
    const skip = (parsedPage - 1) * parsedLimit;

    const [items, total] = await Promise.all([
      __assistanceTestDeps.AssistanceRequest.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parsedLimit),
      __assistanceTestDeps.AssistanceRequest.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      total,
      page: parsedPage,
      limit: parsedLimit,
      data: items,
      dbConnected: true,
    });
  } catch (error) {
    return next(error);
  }
};

// GET /api/assistance-requests/:id (Strictly owner only for non-ADMIN)
export const getMyAssistanceRequestById = async (req, res, next) => {
  try {
    const { isConnected } = __assistanceTestDeps.getDatabaseStatus();
    if (!isConnected) {
      return res.status(503).json({
        success: false,
        error: 'Database Unavailable',
        message: 'Database is not connected.',
      });
    }

    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Request ID',
        message: 'Invalid assistance request ID.',
      });
    }

    const item = await __assistanceTestDeps.AssistanceRequest.findById(req.params.id);
    if (!item) {
      return res.status(404).json({
        success: false,
        error: 'Not Found',
        message: 'Assistance request not found.',
      });
    }

    const callerId = String(req.user._id || req.user.id);
    if (req.user.role !== 'ADMIN' && String(item.requestedBy) !== callerId) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden',
        message: 'You are only authorized to view your own assistance requests.',
      });
    }

    return res.status(200).json({
      success: true,
      data: item,
    });
  } catch (error) {
    return next(error);
  }
};

const CANCELLABLE_STATUSES = new Set(['pending', 'under_review']);

// PATCH /api/assistance-requests/:id/cancel (Citizen cancels own pending/under_review request)
export const cancelMyAssistanceRequest = async (req, res, next) => {
  try {
    const { isConnected } = __assistanceTestDeps.getDatabaseStatus();
    if (!isConnected) {
      return res.status(503).json({
        success: false,
        error: 'Database Unavailable',
        message: 'Database is not connected. Request could not be cancelled.',
      });
    }

    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Request ID',
        message: 'Invalid assistance request ID.',
      });
    }

    const requestDoc = await __assistanceTestDeps.AssistanceRequest.findById(req.params.id);
    if (!requestDoc) {
      return res.status(404).json({
        success: false,
        error: 'Not Found',
        message: 'Assistance request not found.',
      });
    }

    const callerId = String(req.user._id || req.user.id);
    if (String(requestDoc.requestedBy) !== callerId) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden',
        message: 'You are only authorized to cancel your own assistance requests.',
      });
    }

    if (!CANCELLABLE_STATUSES.has(requestDoc.status)) {
      return res.status(400).json({
        success: false,
        error: 'Cannot Cancel Request',
        message: `Requests can only be cancelled while Pending Review or Under Review (current status: ${requestDoc.status}).`,
      });
    }

    const rawNote = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    const cancelNote = rawNote.slice(0, 300) || 'Request cancelled by citizen.';
    const citizenLabel = req.user?.name || req.user?.email || 'Citizen';

    requestDoc.status = 'cancelled';
    requestDoc.statusHistory.push({
      status: 'cancelled',
      note: cancelNote,
      updatedBy: citizenLabel,
      updatedAt: new Date(),
    });

    await requestDoc.save();

    return res.status(200).json({
      success: true,
      message: 'Emergency assistance request cancelled.',
      data: requestDoc,
    });
  } catch (error) {
    return next(error);
  }
};

// GET /api/dashboard/assistance-requests (ADMIN only)
export const getAllAssistanceRequestsAdmin = async (req, res, next) => {
  try {
    const {
      status = '',
      category = '',
      stateCode = '',
      districtLgdCode = '',
      search = '',
      limit = 30,
      page = 1,
    } = req.query;

    const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 30, 1), 100);
    const parsedPage = Math.max(parseInt(page, 10) || 1, 1);

    const { isConnected } = __assistanceTestDeps.getDatabaseStatus();
    if (!isConnected) {
      return res.status(200).json({
        success: true,
        total: 0,
        page: parsedPage,
        limit: parsedLimit,
        totalPages: 0,
        data: [],
        dbConnected: false,
      });
    }

    const filter = {};
    if (status) filter.status = String(status).trim();
    if (category) filter.category = String(category).trim();
    if (stateCode) filter.stateCode = String(stateCode).trim();
    if (districtLgdCode) filter.districtLgdCode = String(districtLgdCode).trim();

    if (search && String(search).trim()) {
      const regex = new RegExp(escapeRegex(String(search).trim()), 'i');
      filter.$or = [
        { requestCode: regex },
        { requesterName: regex },
        { stateName: regex },
        { districtName: regex },
        { address: regex },
        { description: regex },
      ];
    }

    const skip = (parsedPage - 1) * parsedLimit;
    const [items, total] = await Promise.all([
      __assistanceTestDeps.AssistanceRequest.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parsedLimit),
      __assistanceTestDeps.AssistanceRequest.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      total,
      page: parsedPage,
      limit: parsedLimit,
      totalPages: Math.ceil(total / parsedLimit),
      data: items,
      dbConnected: true,
    });
  } catch (error) {
    return next(error);
  }
};

// GET /api/dashboard/assistance-requests/summary (ADMIN only)
export const getAssistanceRequestsSummaryAdmin = async (req, res, next) => {
  try {
    const { isConnected } = __assistanceTestDeps.getDatabaseStatus();
    const emptyCounts = {
      total: 0,
      pending: 0,
      under_review: 0,
      resource_assigned: 0,
      dispatched: 0,
      fulfilled: 0,
      cancelled: 0,
      rejected: 0,
    };

    if (!isConnected) {
      return res.status(200).json({
        success: true,
        dbConnected: false,
        summary: emptyCounts,
      });
    }

    const grouped = await __assistanceTestDeps.AssistanceRequest.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);

    const summary = { ...emptyCounts };
    for (const row of grouped) {
      if (row._id in summary) {
        summary[row._id] = row.count;
      }
      summary.total += row.count;
    }

    return res.status(200).json({
      success: true,
      dbConnected: true,
      summary,
    });
  } catch (error) {
    return next(error);
  }
};

// PATCH /api/dashboard/assistance-requests/:id/status (ADMIN only)
export const updateAssistanceRequestStatusAdmin = async (req, res, next) => {
  try {
    const { isConnected } = __assistanceTestDeps.getDatabaseStatus();
    if (!isConnected) {
      return res.status(503).json({
        success: false,
        error: 'Database Unavailable',
        message: 'Database is not connected.',
      });
    }

    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Request ID',
        message: 'Invalid assistance request ID.',
      });
    }

    const { status, note = '' } = req.body;
    if (!ASSISTANCE_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Status',
        message: 'Provided status is not valid for an assistance request.',
      });
    }

    const requestDoc = await __assistanceTestDeps.AssistanceRequest.findById(req.params.id);
    if (!requestDoc) {
      return res.status(404).json({
        success: false,
        error: 'Not Found',
        message: 'Assistance request not found.',
      });
    }

    const official = getOfficialIdentifier(req);
    requestDoc.status = status;
    requestDoc.statusHistory.push({
      status,
      note: typeof note === 'string' ? note.trim().slice(0, 400) : '',
      updatedBy: official,
      updatedAt: new Date(),
    });

    await requestDoc.save();

    return res.status(200).json({
      success: true,
      message: `Assistance request status updated to ${status}.`,
      data: requestDoc,
    });
  } catch (error) {
    return next(error);
  }
};

// Atomically deducts allocated quantity and updates resource status without race conditions
async function deductResourceAtomically(
  ResourceModel,
  { resourceId, deductQty, deployedLocation, official }
) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const current = await ResourceModel.findOne({
      _id: resourceId,
      dataSourceType: 'verified_operational',
    });

    if (!current) {
      return { errorStatus: 404, error: 'Not Found', message: 'Verified operational resource not found.' };
    }

    if (current.status === 'Unavailable') {
      return {
        errorStatus: 400,
        error: 'Resource Unavailable',
        message: `${current.name} is currently marked Unavailable and cannot be allocated.`,
      };
    }

    if (current.availableQuantity < deductQty) {
      return {
        errorStatus: 400,
        error: 'Insufficient Inventory',
        message: `Insufficient available quantity for ${current.name}. Available: ${current.availableQuantity} ${current.unit || 'units'}, requested: ${deductQty}.`,
      };
    }

    // Exact depletion -> transitions resource deployment status to 'Deployed' atomically
    if (current.availableQuantity === deductQty) {
      const depletedDoc = await ResourceModel.findOneAndUpdate(
        {
          _id: resourceId,
          dataSourceType: 'verified_operational',
          status: { $ne: 'Unavailable' },
          availableQuantity: deductQty,
        },
        {
          $inc: { availableQuantity: -deductQty },
          $set: {
            status: 'Deployed',
            deployedLocation,
            updatedBy: official,
          },
        },
        { new: true }
      );
      if (depletedDoc) {
        return { resource: depletedDoc, previousStatus: current.status, previousDeployedLocation: current.deployedLocation || '' };
      }
      continue;
    }

    // Partial depletion -> decrements availableQuantity atomically and ensures active status
    const nextPartialStatus = current.status === 'Standby' ? 'Available' : current.status;
    const partialDoc = await ResourceModel.findOneAndUpdate(
      {
        _id: resourceId,
        dataSourceType: 'verified_operational',
        status: { $ne: 'Unavailable' },
        availableQuantity: { $gt: deductQty },
      },
      {
        $inc: { availableQuantity: -deductQty },
        $set: {
          status: nextPartialStatus,
          deployedLocation,
          updatedBy: official,
        },
      },
      { new: true }
    );
    if (partialDoc) {
      return { resource: partialDoc, previousStatus: current.status, previousDeployedLocation: current.deployedLocation || '' };
    }
  }

  return {
    errorStatus: 409,
    error: 'Insufficient Inventory',
    message: 'Resource inventory changed concurrently and is no longer sufficient for this allocation.',
  };
}

// PATCH /api/dashboard/assistance-requests/:id/allocate (ADMIN only)
export const allocateResourceToRequestAdmin = async (req, res, next) => {
  try {
    const { isConnected } = __assistanceTestDeps.getDatabaseStatus();
    if (!isConnected) {
      return res.status(503).json({
        success: false,
        error: 'Database Unavailable',
        message: 'Database is not connected.',
      });
    }

    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Request ID',
        message: 'Invalid assistance request ID.',
      });
    }

    const { resourceId, allocatedQuantity, nextStatus = 'resource_assigned', note = '' } = req.body;
    if (!resourceId || !mongoose.Types.ObjectId.isValid(resourceId)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Resource ID',
        message: 'Please select a valid verified resource to allocate.',
      });
    }

    if (!['resource_assigned', 'dispatched'].includes(nextStatus)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Status',
        message: 'Allocation status must be resource_assigned or dispatched.',
      });
    }

    let deductQty = 1;
    if (allocatedQuantity !== undefined && allocatedQuantity !== null && allocatedQuantity !== '') {
      const parsedQty = Number(allocatedQuantity);
      if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
        return res.status(400).json({
          success: false,
          error: 'Invalid Allocated Quantity',
          message: 'Allocated quantity must be greater than 0.',
        });
      }
      deductQty = parsedQty;
    }

    const requestDoc = await __assistanceTestDeps.AssistanceRequest.findById(req.params.id);
    if (!requestDoc) {
      return res.status(404).json({
        success: false,
        error: 'Not Found',
        message: 'Assistance request not found.',
      });
    }

    if (['cancelled', 'rejected', 'fulfilled'].includes(requestDoc.status)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Request State',
        message: `Cannot allocate resources to a ${requestDoc.status} assistance request.`,
      });
    }

    const official = getOfficialIdentifier(req);
    const targetLocation = `${requestDoc.districtName}, ${requestDoc.stateName}`;
    const ResourceModel = __assistanceTestDeps.DisasterResource;

    const deduction = await deductResourceAtomically(ResourceModel, {
      resourceId,
      deductQty,
      deployedLocation: targetLocation,
      official,
    });

    if (deduction.errorStatus) {
      return res.status(deduction.errorStatus).json({
        success: false,
        error: deduction.error,
        message: deduction.message,
      });
    }

    const resourceDoc = deduction.resource;
    const allocatedAt = new Date();
    const cleanNote = typeof note === 'string' ? note.trim().slice(0, 400) : '';
    const historyNote =
      cleanNote ||
      `Allocated ${deductQty} ${resourceDoc.unit || 'units'} of ${resourceDoc.name}.`;

    const allocationSnapshot = {
      resourceId: resourceDoc._id,
      resourceName: resourceDoc.name,
      category: resourceDoc.category,
      stateName: resourceDoc.stateName,
      districtName: resourceDoc.districtName,
      unit: resourceDoc.unit,
      allocatedQuantity: deductQty,
      contactPhone: resourceDoc.contactPhone || '',
      assignedAt: allocatedAt,
      assignedBy: official,
    };

    requestDoc.assignedResource = allocationSnapshot;
    if (!Array.isArray(requestDoc.allocationHistory)) {
      requestDoc.allocationHistory = [];
    }
    requestDoc.allocationHistory.push(allocationSnapshot);
    requestDoc.status = nextStatus;
    requestDoc.statusHistory.push({
      status: nextStatus,
      note: historyNote,
      updatedBy: official,
      updatedAt: allocatedAt,
    });

    try {
      await requestDoc.save();
    } catch (saveErr) {
      // Compensating rollback to avoid leaking deducted resource inventory
      await ResourceModel.findOneAndUpdate(
        { _id: resourceDoc._id },
        {
          $inc: { availableQuantity: deductQty },
          $set: {
            status: deduction.previousStatus,
            deployedLocation: deduction.previousDeployedLocation,
          },
        }
      ).catch(() => {});
      throw saveErr;
    }

    const updatedResource = await ResourceModel.findOneAndUpdate(
      { _id: resourceDoc._id },
      {
        $push: {
          allocationHistory: {
            requestId: requestDoc._id,
            requestCode: requestDoc.requestCode,
            allocatedQuantity: deductQty,
            unit: resourceDoc.unit || 'units',
            previousAvailableQuantity: resourceDoc.availableQuantity + deductQty,
            remainingAvailableQuantity: resourceDoc.availableQuantity,
            allocatedToLocation: targetLocation,
            allocatedBy: official,
            allocatedAt,
            note: historyNote,
          },
        },
      },
      { new: true }
    );

    return res.status(200).json({
      success: true,
      message: 'Verified resource allocated to citizen assistance request.',
      data: requestDoc,
      resource: updatedResource || resourceDoc,
    });
  } catch (error) {
    return next(error);
  }
};
