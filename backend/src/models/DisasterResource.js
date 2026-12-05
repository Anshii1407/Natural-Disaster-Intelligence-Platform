import mongoose from 'mongoose';

export const RESOURCE_CATEGORIES = [
  'ndrf_sdrf_team',
  'ambulance_medical',
  'relief_camp_shelter',
  'food_water_supply',
  'rescue_boat',
  'emergency_pump_equipment',
  'fire_emergency_team',
  'other',
];

export const RESOURCE_STATUSES = ['Available', 'Standby', 'Deployed', 'Unavailable'];

export const RESOURCE_SOURCE_TYPES = ['verified_operational', 'sample_demonstration'];

const allocationHistoryEntrySchema = new mongoose.Schema(
  {
    requestId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'AssistanceRequest',
      required: true,
    },
    requestCode: {
      type: String,
      trim: true,
      required: true,
    },
    allocatedQuantity: {
      type: Number,
      min: 0,
      required: true,
    },
    unit: {
      type: String,
      trim: true,
      default: 'units',
    },
    previousAvailableQuantity: {
      type: Number,
      min: 0,
      required: true,
    },
    remainingAvailableQuantity: {
      type: Number,
      min: 0,
      required: true,
    },
    allocatedToLocation: {
      type: String,
      trim: true,
      default: '',
    },
    allocatedBy: {
      type: String,
      trim: true,
      default: 'Government Official',
    },
    allocatedAt: {
      type: Date,
      default: Date.now,
    },
    note: {
      type: String,
      trim: true,
      maxlength: 400,
      default: '',
    },
  },
  { _id: false }
);

const disasterResourceSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Resource name is required'],
      trim: true,
      minlength: [2, 'Resource name must be at least 2 characters'],
      maxlength: [160, 'Resource name cannot exceed 160 characters'],
    },
    category: {
      type: String,
      required: [true, 'Resource category is required'],
      enum: {
        values: RESOURCE_CATEGORIES,
        message: '{VALUE} is not a valid disaster response resource category.',
      },
      index: true,
    },
    stateCode: {
      type: String,
      required: [true, 'State/UT code is required'],
      trim: true,
      index: true,
    },
    stateName: {
      type: String,
      required: [true, 'State/UT name is required'],
      trim: true,
      index: true,
    },
    districtLgdCode: {
      type: String,
      required: [true, 'District LGD code is required'],
      trim: true,
      index: true,
    },
    districtName: {
      type: String,
      required: [true, 'District name is required'],
      trim: true,
      index: true,
    },
    quantity: {
      type: Number,
      required: [true, 'Total quantity or personnel count is required'],
      min: [0, 'Quantity cannot be negative'],
    },
    availableQuantity: {
      type: Number,
      required: [true, 'Available quantity or personnel count is required'],
      min: [0, 'Available quantity cannot be negative'],
    },
    unit: {
      type: String,
      trim: true,
      maxlength: [40, 'Unit label cannot exceed 40 characters'],
      default: 'units',
    },
    status: {
      type: String,
      required: true,
      enum: {
        values: RESOURCE_STATUSES,
        message: '{VALUE} is not a valid deployment status.',
      },
      default: 'Available',
      index: true,
    },
    deployedLocation: {
      type: String,
      trim: true,
      maxlength: [200, 'Deployed location cannot exceed 200 characters'],
      default: '',
    },
    contactName: {
      type: String,
      trim: true,
      maxlength: [100, 'Contact name cannot exceed 100 characters'],
      default: '',
    },
    contactPhone: {
      type: String,
      trim: true,
      maxlength: [30, 'Contact phone cannot exceed 30 characters'],
      default: '',
    },
    contactEmail: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: [120, 'Contact email cannot exceed 120 characters'],
      default: '',
    },
    notes: {
      type: String,
      trim: true,
      maxlength: [500, 'Notes cannot exceed 500 characters'],
      default: '',
    },
    dataSourceType: {
      type: String,
      required: true,
      enum: {
        values: RESOURCE_SOURCE_TYPES,
        message: '{VALUE} is not a valid data source type.',
      },
      default: 'verified_operational',
      index: true,
    },
    updatedBy: {
      type: String,
      trim: true,
      default: 'Government Official',
    },
    allocationHistory: {
      type: [allocationHistoryEntrySchema],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

disasterResourceSchema.index({ dataSourceType: 1, stateCode: 1, districtLgdCode: 1 });
disasterResourceSchema.index({ dataSourceType: 1, category: 1, status: 1 });

export default mongoose.model('DisasterResource', disasterResourceSchema);
