export const RESOURCE_CATEGORY_OPTIONS = [
  { value: 'ndrf_sdrf_team', label: 'NDRF & SDRF Rescue Teams', defaultUnit: 'personnel' },
  { value: 'ambulance_medical', label: 'Ambulances & Medical Response Teams', defaultUnit: 'vehicles' },
  { value: 'relief_camp_shelter', label: 'Relief Camps & Shelters', defaultUnit: 'beds' },
  { value: 'food_water_supply', label: 'Food & Drinking Water Supplies', defaultUnit: 'kits' },
  { value: 'rescue_boat', label: 'Rescue Boats', defaultUnit: 'boats' },
  { value: 'emergency_pump_equipment', label: 'Emergency Pumps & Equipment', defaultUnit: 'units' },
  { value: 'fire_emergency_team', label: 'Fire & Emergency Response Teams', defaultUnit: 'personnel' },
  { value: 'other', label: 'Other Disaster-Response Resources', defaultUnit: 'units' },
];

export const RESOURCE_CATEGORY_LABELS = Object.fromEntries(
  RESOURCE_CATEGORY_OPTIONS.map((item) => [item.value, item.label])
);

export const RESOURCE_STATUS_OPTIONS = ['Available', 'Standby', 'Deployed', 'Unavailable'];
