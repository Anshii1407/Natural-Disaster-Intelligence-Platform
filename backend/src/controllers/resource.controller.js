import mongoose from 'mongoose';
import DisasterResource, {
  RESOURCE_CATEGORIES,
  RESOURCE_STATUSES,
  RESOURCE_SOURCE_TYPES,
} from '../models/DisasterResource.js';
import { getDatabaseStatus } from '../config/db.js';
import { getLgdDirectory, resolveStateAndDistrict } from '../services/lgdDirectoryService.js';

function getOfficialIdentifier(req) {
  if (req.user?.name) {
    return `${req.user.name} (${req.user.email})`;
  }
  return req.user?.email || 'Government Official';
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseNonNegativeNumber(val) {
  if (val === undefined || val === null || val === '' || typeof val === 'boolean') {
    return null;
  }
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

// GET /api/dashboard/resources
export const getResources = async (req, res, next) => {
  try {
    const {
      stateCode = '',
      districtLgdCode = '',
      category = '',
      status = '',
      availability = '',
      dataSourceType = 'verified_operational',
      search = '',
      page = 1,
      limit = 25,
    } = req.query;

    const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 25, 1), 100);
    const parsedPage = Math.max(parseInt(page, 10) || 1, 1);

    const { isConnected } = getDatabaseStatus();
    if (!isConnected) {
      return res.status(200).json({
        success: true,
        total: 0,
        page: parsedPage,
        limit: parsedLimit,
        totalPages: 0,
        data: [],
        dbConnected: false,
        note: 'Database disconnected. Resource records are unavailable.',
      });
    }

    const filter = {};

    if (dataSourceType && dataSourceType !== 'all') {
      if (!RESOURCE_SOURCE_TYPES.includes(dataSourceType)) {
        return res.status(400).json({
          success: false,
          error: 'Invalid Source Filter',
          message: 'Invalid dataSourceType filter.',
        });
      }
      filter.dataSourceType = dataSourceType;
    }

    if (stateCode) filter.stateCode = String(stateCode).trim();
    if (districtLgdCode) filter.districtLgdCode = String(districtLgdCode).trim();
    if (category) filter.category = String(category).trim();
    if (status) filter.status = String(status).trim();

    if (availability === 'available') {
      filter.availableQuantity = { $gt: 0 };
      if (!status) {
        filter.status = { $in: ['Available', 'Standby'] };
      }
    } else if (availability === 'deployed') {
      filter.status = 'Deployed';
    }

    if (search && String(search).trim().length > 0) {
      const regex = new RegExp(escapeRegex(String(search).trim()), 'i');
      filter.$or = [
        { name: regex },
        { stateName: regex },
        { districtName: regex },
        { deployedLocation: regex },
        { notes: regex },
      ];
    }

    const skip = (parsedPage - 1) * parsedLimit;
    const [resources, total] = await Promise.all([
      DisasterResource.find(filter)
        .sort({ updatedAt: -1, createdAt: -1 })
        .skip(skip)
        .limit(parsedLimit),
      DisasterResource.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      total,
      page: parsedPage,
      limit: parsedLimit,
      totalPages: Math.ceil(total / parsedLimit),
      data: resources,
      dbConnected: true,
    });
  } catch (error) {
    return next(error);
  }
};

// GET /api/dashboard/resources/summary
export const getResourceSummary = async (req, res, next) => {
  try {
    const { stateCode = '', districtLgdCode = '' } = req.query;
    const { states, districts } = getLgdDirectory();

    const emptySummary = {
      totalRecords: 0,
      totalQuantity: 0,
      totalAvailable: 0,
      byStatus: {
        Available: 0,
        Standby: 0,
        Deployed: 0,
        Unavailable: 0,
      },
      byCategory: {},
      byState: [],
      byDistrict: [],
    };

    const { isConnected } = getDatabaseStatus();
    if (!isConnected) {
      return res.status(200).json({
        success: true,
        dbConnected: false,
        coverage: {
          totalStates: states.length,
          totalDistricts: districts.length,
          statesWithVerifiedResources: 0,
          districtsWithVerifiedResources: 0,
        },
        verifiedSummary: emptySummary,
        sampleRecordCount: 0,
        note: 'Database disconnected.',
      });
    }

    // Strict separation: verified operational metrics exclude sample_demonstration
    const verifiedMatch = { dataSourceType: 'verified_operational' };
    if (stateCode) verifiedMatch.stateCode = String(stateCode).trim();
    if (districtLgdCode) verifiedMatch.districtLgdCode = String(districtLgdCode).trim();

    const [
      totalsAgg,
      statusAgg,
      categoryAgg,
      stateAgg,
      districtAgg,
      coverageAgg,
      sampleRecordCount,
    ] = await Promise.all([
      DisasterResource.aggregate([
        { $match: verifiedMatch },
        {
          $group: {
            _id: null,
            totalRecords: { $sum: 1 },
            totalQuantity: { $sum: '$quantity' },
            totalAvailable: { $sum: '$availableQuantity' },
          },
        },
      ]),
      DisasterResource.aggregate([
        { $match: verifiedMatch },
        { $group: { _id: '$status', count: { $sum: 1 }, available: { $sum: '$availableQuantity' } } },
      ]),
      DisasterResource.aggregate([
        { $match: verifiedMatch },
        {
          $group: {
            _id: '$category',
            count: { $sum: 1 },
            quantity: { $sum: '$quantity' },
            available: { $sum: '$availableQuantity' },
          },
        },
      ]),
      DisasterResource.aggregate([
        { $match: { dataSourceType: 'verified_operational' } },
        {
          $group: {
            _id: { stateCode: '$stateCode', stateName: '$stateName' },
            count: { $sum: 1 },
            totalQuantity: { $sum: '$quantity' },
            availableQuantity: { $sum: '$availableQuantity' },
            deployedCount: {
              $sum: { $cond: [{ $eq: ['$status', 'Deployed'] }, 1, 0] },
            },
          },
        },
        { $sort: { count: -1, '_id.stateName': 1 } },
      ]),
      stateCode
        ? DisasterResource.aggregate([
            { $match: { dataSourceType: 'verified_operational', stateCode: String(stateCode).trim() } },
            {
              $group: {
                _id: { districtLgdCode: '$districtLgdCode', districtName: '$districtName' },
                count: { $sum: 1 },
                totalQuantity: { $sum: '$quantity' },
                availableQuantity: { $sum: '$availableQuantity' },
                deployedCount: {
                  $sum: { $cond: [{ $eq: ['$status', 'Deployed'] }, 1, 0] },
                },
              },
            },
            { $sort: { count: -1, '_id.districtName': 1 } },
          ])
        : Promise.resolve([]),
      DisasterResource.aggregate([
        { $match: { dataSourceType: 'verified_operational' } },
        {
          $group: {
            _id: null,
            states: { $addToSet: '$stateCode' },
            districts: { $addToSet: '$districtLgdCode' },
          },
        },
      ]),
      DisasterResource.countDocuments({ dataSourceType: 'sample_demonstration' }),
    ]);

    const totals = totalsAgg[0] || { totalRecords: 0, totalQuantity: 0, totalAvailable: 0 };
    const byStatus = { Available: 0, Standby: 0, Deployed: 0, Unavailable: 0 };
    for (const row of statusAgg) {
      if (row._id in byStatus) {
        byStatus[row._id] = row.count;
      }
    }

    const byCategory = {};
    for (const row of categoryAgg) {
      byCategory[row._id] = {
        count: row.count,
        quantity: row.quantity,
        available: row.available,
      };
    }

    const byState = stateAgg.map((row) => ({
      stateCode: row._id.stateCode,
      stateName: row._id.stateName,
      count: row.count,
      totalQuantity: row.totalQuantity,
      availableQuantity: row.availableQuantity,
      deployedCount: row.deployedCount,
    }));

    const byDistrict = districtAgg.map((row) => ({
      districtLgdCode: row._id.districtLgdCode,
      districtName: row._id.districtName,
      count: row.count,
      totalQuantity: row.totalQuantity,
      availableQuantity: row.availableQuantity,
      deployedCount: row.deployedCount,
    }));

    const cov = coverageAgg[0] || { states: [], districts: [] };

    return res.status(200).json({
      success: true,
      dbConnected: true,
      coverage: {
        totalStates: states.length,
        totalDistricts: districts.length,
        statesWithVerifiedResources: cov.states.length,
        districtsWithVerifiedResources: cov.districts.length,
      },
      verifiedSummary: {
        totalRecords: totals.totalRecords,
        totalQuantity: totals.totalQuantity,
        totalAvailable: totals.totalAvailable,
        byStatus,
        byCategory,
        byState,
        byDistrict,
      },
      sampleRecordCount,
    });
  } catch (error) {
    return next(error);
  }
};

// POST /api/dashboard/resources
export const createResource = async (req, res, next) => {
  try {
    const { isConnected } = getDatabaseStatus();
    if (!isConnected) {
      return res.status(503).json({
        success: false,
        error: 'Database Unavailable',
        message: 'Database is not connected. Resource record could not be created.',
      });
    }

    const {
      name,
      category,
      stateCode,
      districtLgdCode,
      quantity,
      availableQuantity,
      unit,
      status,
      deployedLocation,
      contactName,
      contactPhone,
      contactEmail,
      notes,
      dataSourceType,
    } = req.body;

    if (!RESOURCE_CATEGORIES.includes(category)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Category',
        message: 'Please select a valid disaster response resource category.',
      });
    }

    const resolvedGeo = resolveStateAndDistrict(stateCode, districtLgdCode);
    if (!resolvedGeo) {
      return res.status(400).json({
        success: false,
        error: 'Invalid State or District',
        message: 'Selected district does not match the selected State or Union Territory.',
      });
    }

    const totalQty = parseNonNegativeNumber(quantity);
    if (totalQty === null) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Quantity',
        message: 'Quantity / personnel count must be a non-negative number.',
      });
    }

    const availQty =
      availableQuantity !== undefined && availableQuantity !== null && availableQuantity !== ''
        ? parseNonNegativeNumber(availableQuantity)
        : totalQty;

    if (availQty === null || availQty > totalQty) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Available Quantity',
        message: 'Available quantity must be between 0 and the total quantity.',
      });
    }

    const nextStatus = status || 'Available';
    if (!RESOURCE_STATUSES.includes(nextStatus)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Status',
        message: 'Status must be Available, Standby, Deployed, or Unavailable.',
      });
    }

    const nextSourceType = dataSourceType || 'verified_operational';
    if (!RESOURCE_SOURCE_TYPES.includes(nextSourceType)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Data Source Type',
        message: 'dataSourceType must be verified_operational or sample_demonstration.',
      });
    }

    const resource = await DisasterResource.create({
      name: String(name).trim(),
      category,
      stateCode: resolvedGeo.stateCode,
      stateName: resolvedGeo.stateName,
      districtLgdCode: resolvedGeo.districtLgdCode,
      districtName: resolvedGeo.districtName,
      quantity: totalQty,
      availableQuantity: availQty,
      unit: unit ? String(unit).trim() : 'units',
      status: nextStatus,
      deployedLocation: deployedLocation ? String(deployedLocation).trim() : '',
      contactName: contactName ? String(contactName).trim() : '',
      contactPhone: contactPhone ? String(contactPhone).trim() : '',
      contactEmail: contactEmail ? String(contactEmail).trim() : '',
      notes: notes ? String(notes).trim() : '',
      dataSourceType: nextSourceType,
      updatedBy: getOfficialIdentifier(req),
    });

    return res.status(201).json({
      success: true,
      message: 'Resource record created successfully.',
      data: resource,
    });
  } catch (error) {
    return next(error);
  }
};

// PATCH /api/dashboard/resources/:id
export const updateResource = async (req, res, next) => {
  try {
    const { isConnected } = getDatabaseStatus();
    if (!isConnected) {
      return res.status(503).json({
        success: false,
        error: 'Database Unavailable',
        message: 'Database is not connected. Resource could not be updated.',
      });
    }

    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Resource ID',
        message: 'Invalid resource identifier.',
      });
    }

    const existing = await DisasterResource.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({
        success: false,
        error: 'Not Found',
        message: 'Resource record not found.',
      });
    }

    const updates = {};

    if (req.body.name !== undefined) {
      const trimmed = String(req.body.name).trim();
      if (trimmed.length < 2) {
        return res.status(400).json({
          success: false,
          error: 'Invalid Name',
          message: 'Resource name must be at least 2 characters.',
        });
      }
      updates.name = trimmed;
    }

    if (req.body.category !== undefined) {
      if (!RESOURCE_CATEGORIES.includes(req.body.category)) {
        return res.status(400).json({
          success: false,
          error: 'Invalid Category',
          message: 'Invalid resource category.',
        });
      }
      updates.category = req.body.category;
    }

    if (req.body.stateCode !== undefined || req.body.districtLgdCode !== undefined) {
      const nextState = req.body.stateCode ?? existing.stateCode;
      const nextDistrict = req.body.districtLgdCode ?? existing.districtLgdCode;
      const resolvedGeo = resolveStateAndDistrict(nextState, nextDistrict);
      if (!resolvedGeo) {
        return res.status(400).json({
          success: false,
          error: 'Invalid State or District',
          message: 'Selected district does not belong to the selected State or Union Territory.',
        });
      }
      updates.stateCode = resolvedGeo.stateCode;
      updates.stateName = resolvedGeo.stateName;
      updates.districtLgdCode = resolvedGeo.districtLgdCode;
      updates.districtName = resolvedGeo.districtName;
    }

    const nextTotalQty =
      req.body.quantity !== undefined ? parseNonNegativeNumber(req.body.quantity) : existing.quantity;
    if (nextTotalQty === null) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Quantity',
        message: 'Quantity must be a non-negative number.',
      });
    }

    const nextAvailQty =
      req.body.availableQuantity !== undefined
        ? parseNonNegativeNumber(req.body.availableQuantity)
        : Math.min(existing.availableQuantity, nextTotalQty);

    if (nextAvailQty === null || nextAvailQty > nextTotalQty) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Available Quantity',
        message: 'Available quantity must be between 0 and total quantity.',
      });
    }

    if (req.body.quantity !== undefined) updates.quantity = nextTotalQty;
    if (req.body.availableQuantity !== undefined || req.body.quantity !== undefined) {
      updates.availableQuantity = nextAvailQty;
    }

    if (req.body.status !== undefined) {
      if (!RESOURCE_STATUSES.includes(req.body.status)) {
        return res.status(400).json({
          success: false,
          error: 'Invalid Status',
          message: 'Status must be Available, Standby, Deployed, or Unavailable.',
        });
      }
      updates.status = req.body.status;
    }

    if (req.body.dataSourceType !== undefined) {
      if (!RESOURCE_SOURCE_TYPES.includes(req.body.dataSourceType)) {
        return res.status(400).json({
          success: false,
          error: 'Invalid Data Source Type',
          message: 'dataSourceType must be verified_operational or sample_demonstration.',
        });
      }
      updates.dataSourceType = req.body.dataSourceType;
    }

    for (const strField of ['unit', 'deployedLocation', 'contactName', 'contactPhone', 'contactEmail', 'notes']) {
      if (req.body[strField] !== undefined) {
        updates[strField] = String(req.body[strField]).trim();
      }
    }

    updates.updatedBy = getOfficialIdentifier(req);

    const updated = await DisasterResource.findByIdAndUpdate(req.params.id, updates, {
      new: true,
      runValidators: true,
    });

    return res.status(200).json({
      success: true,
      message: 'Resource record updated successfully.',
      data: updated,
    });
  } catch (error) {
    return next(error);
  }
};

// PATCH /api/dashboard/resources/:id/status
export const updateResourceStatus = async (req, res, next) => {
  try {
    const { isConnected } = getDatabaseStatus();
    if (!isConnected) {
      return res.status(503).json({
        success: false,
        error: 'Database Unavailable',
        message: 'Database is not connected. Status could not be updated.',
      });
    }

    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Resource ID',
        message: 'Invalid resource identifier.',
      });
    }

    const { status, availableQuantity, deployedLocation } = req.body;
    if (!RESOURCE_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Status',
        message: 'Status must be Available, Standby, Deployed, or Unavailable.',
      });
    }

    const existing = await DisasterResource.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({
        success: false,
        error: 'Not Found',
        message: 'Resource record not found.',
      });
    }

    const updates = {
      status,
      updatedBy: getOfficialIdentifier(req),
    };

    if (availableQuantity !== undefined) {
      const avail = parseNonNegativeNumber(availableQuantity);
      if (avail === null || avail > existing.quantity) {
        return res.status(400).json({
          success: false,
          error: 'Invalid Available Quantity',
          message: 'Available quantity must be between 0 and total quantity.',
        });
      }
      updates.availableQuantity = avail;
    }

    if (deployedLocation !== undefined) {
      updates.deployedLocation = String(deployedLocation).trim();
    }

    const updated = await DisasterResource.findByIdAndUpdate(req.params.id, updates, {
      new: true,
      runValidators: true,
    });

    return res.status(200).json({
      success: true,
      message: `Resource deployment status updated to ${status}.`,
      data: updated,
    });
  } catch (error) {
    return next(error);
  }
};

// DELETE /api/dashboard/resources/:id
export const deleteResource = async (req, res, next) => {
  try {
    const { isConnected } = getDatabaseStatus();
    if (!isConnected) {
      return res.status(503).json({
        success: false,
        error: 'Database Unavailable',
        message: 'Database is not connected. Resource could not be deleted.',
      });
    }

    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Resource ID',
        message: 'Invalid resource identifier.',
      });
    }

    const deleted = await DisasterResource.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({
        success: false,
        error: 'Not Found',
        message: 'Resource record not found.',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Resource record deleted successfully.',
    });
  } catch (error) {
    return next(error);
  }
};
