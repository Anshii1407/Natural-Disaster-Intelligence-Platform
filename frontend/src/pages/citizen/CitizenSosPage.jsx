import React, { useEffect, useMemo, useState } from 'react';
import {
  PhoneCall,
  ShieldAlert,
  Navigation,
  CheckCircle2,
  AlertCircle,
  Loader2,
  MapPin,
  Send,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import BackToCitizenReportingLink from '../../components/common/BackToCitizenReportingLink';
import StatusBadge from '../../components/common/StatusBadge';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import { LGD_STATES, LGD_DISTRICTS } from '../../data/assessmentOverviewData';
import {
  submitCitizenReportApi,
  saveSubmittedReportId,
} from '../../services/citizenApi';
import { getDistrictCentroidsMap, formatDateTime } from '../../utils/districtLookup';

const NATIONAL_HELPLINES = [
  { name: 'National Emergency Number', number: '112', note: 'Police, Fire & Medical Rescue (All India)' },
  { name: 'NDMA Disaster Helpline', number: '1078', note: 'National Disaster Management Authority' },
  { name: 'State Disaster Control Room', number: '1070', note: 'State Emergency Operations Centre' },
  { name: 'Ambulance / Medical Emergency', number: '108', note: 'Emergency Medical Response' },
  { name: 'Fire & Rescue Service', number: '101', note: 'Fire & Structural Collapse Rescue' },
  { name: 'Women / Child Distress', number: '1091', note: 'Emergency Support Helpline' },
];

export default function CitizenSosPage() {
  const { user, token } = useAuth();

  const [hazardType, setHazardType] = useState('flood');
  const [selectedStateCode, setSelectedStateCode] = useState('');
  const [selectedDistrictCode, setSelectedDistrictCode] = useState('');
  const [longitude, setLongitude] = useState('');
  const [latitude, setLatitude] = useState('');
  const [address, setAddress] = useState('');
  const [description, setDescription] = useState('');

  const [centroidsMap, setCentroidsMap] = useState(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [locationMessage, setLocationMessage] = useState('');
  const [formError, setFormError] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [sentSos, setSentSos] = useState(null);

  useEffect(() => {
    getDistrictCentroidsMap().then(setCentroidsMap);
  }, []);

  const filteredDistricts = useMemo(() => {
    if (!selectedStateCode) return [];
    return LGD_DISTRICTS.filter((d) => d.state_code === selectedStateCode);
  }, [selectedStateCode]);

  const handleDistrictSelect = (code) => {
    setSelectedDistrictCode(code);
    if (!code) return;
    const dist = LGD_DISTRICTS.find((d) => d.district_lgd_code === code);
    if (dist && !address) {
      setAddress(`${dist.district_name}, ${dist.state_name}`);
    }
    const center = centroidsMap?.get(String(code));
    if (center) {
      setLongitude(String(center[0]));
      setLatitude(String(center[1]));
      setLocationMessage(`Auto-filled approximate center for ${dist?.district_name}.`);
    } else {
      setLocationMessage('District selected. Use GPS or enter exact coordinates if needed.');
    }
  };

  const handleUseGps = () => {
    setFormError('');
    if (!navigator.geolocation) {
      setFormError('GPS location is not supported by this browser. Please select a district or enter coordinates.');
      return;
    }
    setGpsLoading(true);
    setLocationMessage('Detecting your current GPS coordinates...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lon = Math.round(pos.coords.longitude * 100000) / 100000;
        const lat = Math.round(pos.coords.latitude * 100000) / 100000;
        setLongitude(String(lon));
        setLatitude(String(lat));
        setLocationMessage(`GPS coordinates captured (${lat}, ${lon}).`);
        setGpsLoading(false);
      },
      () => {
        setFormError('Unable to access GPS. Allow location permission or select your district below.');
        setLocationMessage('');
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handlePreSubmit = (e) => {
    e.preventDefault();
    setFormError('');

    const lon = Number(longitude);
    const lat = Number(latitude);
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90 || longitude === '' || latitude === '') {
      setFormError('Please provide your location using GPS or by selecting a district / entering valid coordinates.');
      return;
    }

    if (!description || description.trim().length < 5) {
      setFormError('Please briefly describe your emergency situation (at least 5 characters).');
      return;
    }

    setConfirmOpen(true);
  };

  const handleConfirmSendSos = async () => {
    setIsSending(true);
    setFormError('');
    try {
      const payload = {
        hazardType,
        coordinates: [Number(longitude), Number(latitude)],
        address: address.trim(),
        description: `[EMERGENCY SOS] ${description.trim()}`,
        severitySelfReported: 'critical',
      };

      const res = await submitCitizenReportApi(payload, token);
      if (res?.data?._id) {
        saveSubmittedReportId(res.data._id, user?.id);
      }
      setSentSos(res?.data || null);
      setConfirmOpen(false);
      setDescription('');
    } catch (err) {
      setFormError(err?.message || 'Unable to send SOS request. Please call 112 immediately.');
      setConfirmOpen(false);
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="space-y-6">
      <BackToCitizenReportingLink />
      {/* Urgent Life-Safety Banner */}
      <div className="bg-rose-500/10 border border-rose-500/40 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center text-rose-300 shrink-0">
            <ShieldAlert className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h1 className="text-xl sm:text-2xl font-bold text-cool-white">
              Emergency SOS &amp; Helplines
            </h1>
            <p className="text-xs sm:text-sm text-rose-100/90 leading-relaxed">
              In immediate life-threatening danger, call <strong className="text-white">112</strong> or{' '}
              <strong className="text-white">1078</strong> directly. Online SOS logs a critical-priority request
              directly into the Government Authority triage queue.
            </p>
          </div>
        </div>

        <a
          href="tel:112"
          className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-bold shadow-md transition-colors shrink-0"
        >
          <PhoneCall className="w-4 h-4" aria-hidden="true" />
          <span>Call 112 Now</span>
        </a>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* SOS Request Form */}
        <section className="lg:col-span-7 bg-navy-surface border border-navy-border rounded-2xl p-6 space-y-5">
          <div className="border-b border-navy-border pb-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-cool-white">Send Urgent Assistance Request</h2>
              <StatusBadge variant="alert" showDot={false}>Critical Priority</StatusBadge>
            </div>
            <p className="text-xs text-cool-muted mt-1">
              Share your location and situation so emergency authorities can review and dispatch assistance.
            </p>
          </div>

          {sentSos && (
            <div role="status" className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                <span>SOS Request Logged in Authority Queue</span>
              </div>
              <p className="text-xs text-cool-muted">
                Reference ID: <span className="font-mono text-cool-white">{sentSos._id}</span> &middot; Status:{' '}
                <strong className="text-amber-accent uppercase">{sentSos.status}</strong> &middot;{' '}
                {formatDateTime(sentSos.createdAt)}
              </p>
            </div>
          )}

          {formError && (
            <div role="alert" className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-start gap-2.5 text-xs sm:text-sm text-rose-200">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{formError}</span>
            </div>
          )}

          <form onSubmit={handlePreSubmit} className="space-y-4">
            <div>
              <label htmlFor="sos-hazard" className="block text-xs font-medium text-cool-white mb-1.5">
                Emergency Type
              </label>
              <select
                id="sos-hazard"
                value={hazardType}
                onChange={(e) => setHazardType(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white focus:outline-none focus:border-electric"
              >
                <option value="flood">Flood / Trapped by Rising Water</option>
                <option value="waterlogging">Severe Waterlogging</option>
                <option value="infrastructure_damage">Building / Road / Bridge Collapse</option>
                <option value="heatwave">Severe Heatstroke / Heatwave Emergency</option>
                <option value="other">Other Life-Safety Emergency</option>
              </select>
            </div>

            {/* GPS & Quick District Picker */}
            <div className="p-4 rounded-xl bg-navy-base border border-navy-border space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-cool-white flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
                  Your Location
                </span>
                <button
                  type="button"
                  onClick={handleUseGps}
                  disabled={gpsLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-electric/15 hover:bg-electric/25 border border-electric/30 text-xs font-semibold text-electric cursor-pointer disabled:opacity-60"
                >
                  {gpsLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>Use My GPS Location</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="sos-state" className="block text-[11px] text-cool-muted mb-1">
                    State / UT (Optional auto-fill)
                  </label>
                  <select
                    id="sos-state"
                    value={selectedStateCode}
                    onChange={(e) => {
                      setSelectedStateCode(e.target.value);
                      setSelectedDistrictCode('');
                    }}
                    className="w-full px-3 py-2 rounded-lg bg-navy-surface border border-navy-border text-xs text-cool-white focus:outline-none focus:border-electric"
                  >
                    <option value="">Select State...</option>
                    {LGD_STATES.map((s) => (
                      <option key={s.state_code} value={s.state_code}>
                        {s.state_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="sos-district" className="block text-[11px] text-cool-muted mb-1">
                    District
                  </label>
                  <select
                    id="sos-district"
                    value={selectedDistrictCode}
                    onChange={(e) => handleDistrictSelect(e.target.value)}
                    disabled={!selectedStateCode}
                    className="w-full px-3 py-2 rounded-lg bg-navy-surface border border-navy-border text-xs text-cool-white focus:outline-none focus:border-electric disabled:opacity-50"
                  >
                    <option value="">Select District...</option>
                    {filteredDistricts.map((d) => (
                      <option key={d.district_lgd_code} value={d.district_lgd_code}>
                        {d.district_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="sos-lat" className="block text-[11px] text-cool-muted mb-1">
                    Latitude
                  </label>
                  <input
                    id="sos-lat"
                    type="text"
                    inputMode="decimal"
                    value={latitude}
                    onChange={(e) => setLatitude(e.target.value)}
                    placeholder="e.g., 26.1445"
                    className="w-full px-3 py-2 rounded-lg bg-navy-surface border border-navy-border text-xs text-cool-white focus:outline-none focus:border-electric"
                  />
                </div>
                <div>
                  <label htmlFor="sos-lng" className="block text-[11px] text-cool-muted mb-1">
                    Longitude
                  </label>
                  <input
                    id="sos-lng"
                    type="text"
                    inputMode="decimal"
                    value={longitude}
                    onChange={(e) => setLongitude(e.target.value)}
                    placeholder="e.g., 91.7362"
                    className="w-full px-3 py-2 rounded-lg bg-navy-surface border border-navy-border text-xs text-cool-white focus:outline-none focus:border-electric"
                  />
                </div>
              </div>

              {locationMessage && (
                <p className="text-[11px] text-teal-300">{locationMessage}</p>
              )}
            </div>

            <div>
              <label htmlFor="sos-address" className="block text-xs font-medium text-cool-white mb-1.5">
                Nearest Landmark / Address
              </label>
              <input
                id="sos-address"
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Street, village, ward number, or nearby landmark"
                className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white placeholder:text-cool-faint focus:outline-none focus:border-electric"
              />
            </div>

            <div>
              <label htmlFor="sos-description" className="block text-xs font-medium text-cool-white mb-1.5">
                Situation &amp; Number of People Needing Help
              </label>
              <textarea
                id="sos-description"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe water level, injuries, number of people stranded, and access condition..."
                className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white placeholder:text-cool-faint focus:outline-none focus:border-electric"
              />
            </div>

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold shadow-md transition-colors cursor-pointer"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
              <span>Send Emergency SOS Request</span>
            </button>
          </form>
        </section>

        {/* Official Helplines Directory */}
        <aside className="lg:col-span-5 bg-navy-surface border border-navy-border rounded-2xl p-6 space-y-4">
          <div className="border-b border-navy-border pb-3">
            <h2 className="text-base font-semibold text-cool-white">Official Emergency Helplines</h2>
            <p className="text-xs text-cool-muted mt-0.5">
              National toll-free reference numbers (India). Tap any number on mobile to call.
            </p>
          </div>

          <div className="space-y-2.5">
            {NATIONAL_HELPLINES.map((line) => (
              <a
                key={line.number}
                href={`tel:${line.number}`}
                className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-navy-base hover:bg-navy-elevated border border-navy-border transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-cool-white">{line.name}</div>
                  <div className="text-xs text-cool-muted truncate">{line.note}</div>
                </div>
                <span className="px-3 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-200 font-mono text-sm font-bold shrink-0">
                  {line.number}
                </span>
              </a>
            ))}
          </div>
        </aside>
      </div>

      <ConfirmDialog
        isOpen={confirmOpen}
        title="Confirm Emergency SOS Request"
        message="This will submit a critical-priority emergency assistance report to government disaster authorities. Please confirm that you need urgent help at the specified location."
        confirmLabel="Send SOS Request"
        cancelLabel="Review Details"
        variant="danger"
        isBusy={isSending}
        onConfirm={handleConfirmSendSos}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
