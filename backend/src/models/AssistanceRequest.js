import mongoose from 'mongoose';

export const ASSISTANCE_CATEGORIES = [
  'rescue_evacuation',
  'ambulance_medical',
  'emergency_shelter',
  'food_water',
  'emergency_supplies',
  'other',
];

export const ASSISTANCE_STATUSES = [
  'pending',
  'under_review',
  'resource_assigned',
  'dispatched',
  'fulfilled',
  'cancelled',
  'rejected',
];

const statusHistoryEntrySchema = new mongoose.Schema(
  {
    status: {
      type: String,
      required: true,
      enum: ASSISTANCE_STATUSES,
    },
    note: {
      type: String,
      trim: true,
      maxlength: 400,
      default: '',
    },
    updatedBy: {
      type: String,
      trim: true,
      default: 'System',
    },
    updatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false }
);

const assignedResourceSchema = new mongoose.Schema(
  {
    resourceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DisasterResource',
      required: true,
    },
    resourceName: {
      type: String,
      required: true,
      trim: true,
    },
    category: {
      type: String,
      required: true,
      trim: true,
    },
    stateName: {
      type: String,
      trim: true,
      default: '',
    },
    districtName: {
      type: String,
      trim: true,
      default: '',
    },
    unit: {
      type: String,
      trim: true,
      default: 'units',
    },
    allocatedQuantity: {
      type: Number,
      min: 0,
      default: null,
    },
    contactPhone: {
      type: String,
      trim: true,
      default: '',
    },
    assignedAt: {
      type: Date,
      default: Date.now,
    },
    assignedBy: {
      type: String,
      trim: true,
      default: '',
    },
  },
  { _id: false }
);

const assistanceRequestSchema = new mongoose.Schema(
  {
    requestCode: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    requestedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Authenticated citizen reference is required'],
      index: true,
    },
    requesterName: {
      type: String,
      trim: true,
      default: '',
    },
    category: {
      type: String,
      required: [true, 'Assistance category is required'],
      enum: {
        values: ASSISTANCE_CATEGORIES,
        message: '{VALUE} is not a valid assistance request category.',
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
    },
    districtLgdCode: {
      type: String,
      required: [true, 'District code is required'],
      trim: true,
      index: true,
    },
    districtName: {
      type: String,
      required: [true, 'District name is required'],
      trim: true,
    },
    address: {
      type: String,
      required: [true, 'Address is required'],
      trim: true,
      minlength: [3, 'Address must be at least 3 characters'],
      maxlength: [250, 'Address cannot exceed 250 characters'],
    },
    landmark: {
      type: String,
      trim: true,
      maxlength: [150, 'Landmark cannot exceed 150 characters'],
      default: '',
    },
    location: {
      type: {
        type: String,
        enum: ['Point'],
      },
      coordinates: {
        type: [Number], // [longitude, latitude]
        default: undefined,
      },
    },
    peopleCount: {
      type: Number,
      required: [true, 'Number of people requiring assistance is required'],
      min: [1, 'At least 1 person must be specified'],
      max: [10000, 'People count cannot exceed 10000'],
    },
    description: {
      type: String,
      required: [true, 'Emergency description is required'],
      trim: true,
      minlength: [5, 'Emergency description must be at least 5 characters'],
      maxlength: [1000, 'Emergency description cannot exceed 1000 characters'],
    },
    contactNumber: {
      type: String,
      required: [true, 'Contact number is required'],
      trim: true,
      minlength: [7, 'Contact number must be at least 7 characters'],
      maxlength: [20, 'Contact number cannot exceed 20 characters'],
    },
    photoAttachment: {
      type: String,
      default: null,
      maxlength: [600000, 'Photo attachment exceeds maximum allowed size'],
    },
    status: {
      type: String,
      required: true,
      enum: {
        values: ASSISTANCE_STATUSES,
        message: '{VALUE} is not a valid request status.',
      },
      default: 'pending',
      index: true,
    },
    statusHistory: {
      type: [statusHistoryEntrySchema],
      default: [],
    },
    assignedResource: {
      type: assignedResourceSchema,
      default: null,
    },
    allocationHistory: {
      type: [assignedResourceSchema],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

assistanceRequestSchema.index({ requestedBy: 1, createdAt: -1 });
assistanceRequestSchema.index({ status: 1, stateCode: 1, districtLgdCode: 1 });

export default mongoose.model('AssistanceRequest', assistanceRequestSchema);
