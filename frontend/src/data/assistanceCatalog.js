export const ASSISTANCE_CATEGORY_OPTIONS = [
  { value: 'rescue_evacuation', label: 'Rescue and evacuation' },
  { value: 'ambulance_medical', label: 'Ambulance and medical assistance' },
  { value: 'emergency_shelter', label: 'Emergency shelter' },
  { value: 'food_water', label: 'Food and drinking water' },
  { value: 'emergency_supplies', label: 'Emergency supplies' },
  { value: 'other', label: 'Other disaster-related assistance' },
];

export const ASSISTANCE_CATEGORY_LABELS = Object.fromEntries(
  ASSISTANCE_CATEGORY_OPTIONS.map((c) => [c.value, c.label])
);

export const ASSISTANCE_STATUS_META = {
  pending: { label: 'Pending Review', variant: 'pending' },
  under_review: { label: 'Under Review', variant: 'info' },
  resource_assigned: { label: 'Resource Assigned', variant: 'verified' },
  dispatched: { label: 'Dispatched', variant: 'moderate' },
  fulfilled: { label: 'Fulfilled', variant: 'verified' },
  cancelled: { label: 'Cancelled', variant: 'offline' },
  rejected: { label: 'Declined', variant: 'alert' },
};

export const ASSISTANCE_ADMIN_STATUS_OPTIONS = [
  { value: 'pending', label: 'Pending Review' },
  { value: 'under_review', label: 'Under Review' },
  { value: 'resource_assigned', label: 'Resource Assigned' },
  { value: 'dispatched', label: 'Dispatched' },
  { value: 'fulfilled', label: 'Fulfilled' },
  { value: 'rejected', label: 'Declined' },
];
