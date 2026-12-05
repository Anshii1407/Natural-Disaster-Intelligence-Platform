import React, { useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  HandHeart,
  Navigation,
  Send,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ClipboardList,
  LogIn,
  UserPlus,
  Image as ImageIcon,
  X,
  ArrowRight,
  PhoneCall,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import BackToCitizenReportingLink from '../../components/common/BackToCitizenReportingLink';
import StatusBadge from '../../components/common/StatusBadge';
import { LGD_STATES, LGD_DISTRICTS } from '../../data/assessmentOverviewData';
import { ASSISTANCE_CATEGORY_OPTIONS } from '../../data/assistanceCatalog';
import { createAssistanceRequestApi } from '../../services/assistanceApi';

export default function CitizenAssistancePage() {
  const { isAuthenticated, token } = useAuth();
  const location = useLocation();

  const [category, setCategory] = useState('rescue_evacuation');
  const [stateCode, setStateCode] = useState('');
  const [districtLgdCode, setDistrictLgdCode] = useState('');
  const [address, setAddress] = useState('');
  const [landmark, setLandmark] = useState('');
  const [gpsCoords, setGpsCoords] = useState(null); // [lng, lat] or null
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsMessage, setGpsMessage] = useState('');
  const [peopleCount, setPeopleCount] = useState('1');
  const [contactNumber, setContactNumber] = useState('');
  const [description, setDescription] = useState('');
  const [photoAttachment, setPhotoAttachment] = useState('');
  const [photoName, setPhotoName] = useState('');

  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [createdRequest, setCreatedRequest] = useState(null);

  const sortedStates = useMemo(
    () => [...LGD_STATES].sort((a, b) => a.state_name.localeCompare(b.state_name)),
    []
  );

  const filteredDistricts = useMemo(() => {
    if (!stateCode) return [];
    return LGD_DISTRICTS.filter((d) => d.state_code === stateCode).sort((a, b) =>
      a.district_name.localeCompare(b.district_name)
    );
  }, [stateCode]);

  const handleRequestGps = () => {
    setFormError('');
    if (!navigator.geolocation) {
      setFormError('GPS location is not supported by your browser. Address and district are sufficient.');
      return;
    }
    setGpsLoading(true);
    setGpsMessage('Requesting browser GPS location...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lng = Math.round(pos.coords.longitude * 100000) / 100000;
        const lat = Math.round(pos.coords.latitude * 100000) / 100000;
        setGpsCoords([lng, lat]);
        setGpsMessage(`GPS attached (${lat}, ${lng}).`);
        setGpsLoading(false);
      },
      () => {
        setGpsMessage('GPS permission denied or unavailable. Continuing without GPS.');
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handlePhotoSelect = (e) => {
    setFormError('');
    const file = e.target.files?.[0];
    if (!file) return;

    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setFormError('Please select a PNG, JPEG, or WebP image file.');
      return;
    }
    if (file.size > 400 * 1024) {
      setFormError('Please attach an image smaller than 400 KB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPhotoAttachment(reader.result);
        setPhotoName(file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    setCreatedRequest(null);

    if (!stateCode || !districtLgdCode) {
      setFormError('Please select your State / UT and District.');
      return;
    }
    if (!address.trim() || address.trim().length < 3) {
      setFormError('Please provide your street address or locality (at least 3 characters).');
      return;
    }

    const parsedPeople = Number(peopleCount);
    if (!Number.isInteger(parsedPeople) || parsedPeople < 1 || parsedPeople > 10000) {
      setFormError('Number of people requiring assistance must be at least 1.');
      return;
    }

    if (!/^[+\d\s()-]{7,20}$/.test(contactNumber.trim())) {
      setFormError('Please enter a valid contact phone number.');
      return;
    }

    if (!description.trim() || description.trim().length < 5) {
      setFormError('Please describe the emergency assistance needed (at least 5 characters).');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await createAssistanceRequestApi(
        {
          category,
          stateCode,
          districtLgdCode,
          address: address.trim(),
          landmark: landmark.trim(),
          ...(gpsCoords ? { coordinates: gpsCoords } : {}),
          peopleCount: parsedPeople,
          contactNumber: contactNumber.trim(),
          description: description.trim(),
          photoAttachment: photoAttachment || null,
        },
        token
      );
      setCreatedRequest(res?.data || null);
      setDescription('');
      setAddress('');
      setLandmark('');
      setPhotoAttachment('');
      setPhotoName('');
      setGpsCoords(null);
      setGpsMessage('');
    } catch (err) {
      setFormError(err?.message || 'Unable to submit assistance request right now.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <BackToCitizenReportingLink />
      {/* Header */}
      <header className="border-b border-navy-border pb-5 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <span className="text-xs font-mono font-semibold uppercase tracking-wider text-electric flex items-center gap-1.5">
            <HandHeart className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Citizen Assistance</span>
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-cool-white mt-1">
            Request Emergency Assistance
          </h1>
          <p className="text-sm text-cool-muted mt-1 max-w-3xl leading-relaxed">
            Submit a direct request for rescue, medical aid, shelter, food, drinking water, or emergency supplies.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            to="/citizen/requests"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-navy-surface hover:bg-navy-elevated border border-navy-border text-xs font-semibold text-cool-white transition-colors"
          >
            <ClipboardList className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
            <span>My Requests</span>
          </Link>
          <a
            href="tel:112"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600/90 hover:bg-rose-500 text-xs font-semibold text-white transition-colors"
          >
            <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Call 112</span>
          </a>
        </div>
      </header>

      {!isAuthenticated ? (
        <section className="bg-navy-surface border border-navy-border rounded-2xl p-8 text-center space-y-4 max-w-2xl mx-auto">
          <div className="w-12 h-12 rounded-2xl bg-electric/15 border border-electric/30 flex items-center justify-center mx-auto text-electric">
            <HandHeart className="w-6 h-6" aria-hidden="true" />
          </div>
          <h2 className="text-xl font-semibold text-cool-white">
            Sign In to Request &amp; Track Assistance
          </h2>
          <p className="text-sm text-cool-muted leading-relaxed">
            Sign in with your Citizen account so emergency teams can verify your contact details and you can
            privately track request status and assigned resources in <strong>My Requests</strong>.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Link
              to="/login"
              state={{ from: location }}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-electric hover:bg-electric-hover text-white text-sm font-semibold transition-colors"
            >
              <LogIn className="w-4 h-4" aria-hidden="true" />
              <span>Sign In</span>
            </Link>
            <Link
              to="/register"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-navy-base hover:bg-navy-elevated border border-navy-border text-cool-white text-sm font-medium transition-colors"
            >
              <UserPlus className="w-4 h-4" aria-hidden="true" />
              <span>Create Citizen Account</span>
            </Link>
          </div>
        </section>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Request Form */}
          <section className="lg:col-span-8 bg-navy-surface border border-navy-border rounded-2xl p-6 space-y-5">
            <div className="border-b border-navy-border pb-3">
              <h2 className="text-lg font-semibold text-cool-white">Assistance Request Details</h2>
              <p className="text-xs text-cool-muted mt-0.5">
                Your request is visible only to you and authorized government emergency officials.
              </p>
            </div>

            {createdRequest && (
              <div role="status" className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-emerald-300">
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    <span>Emergency Assistance Request Submitted</span>
                  </span>
                  <StatusBadge variant="pending" showDot={false}>
                    {createdRequest.status}
                  </StatusBadge>
                </div>
                <p className="text-xs text-cool-muted">
                  Request ID: <span className="font-mono text-cool-white font-semibold">{createdRequest.requestCode}</span>
                </p>
                <Link
                  to="/citizen/requests"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-electric hover:text-electric-hover"
                >
                  <span>Track status in My Requests</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
            )}

            {formError && (
              <div role="alert" className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-start gap-2.5 text-xs sm:text-sm text-rose-200">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="assist-category" className="block text-xs font-medium text-cool-white mb-1.5">
                    Request Category *
                  </label>
                  <select
                    id="assist-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
                  >
                    {ASSISTANCE_CATEGORY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="assist-people" className="block text-xs font-medium text-cool-white mb-1.5">
                    Number of People Requiring Assistance *
                  </label>
                  <input
                    id="assist-people"
                    type="text"
                    inputMode="numeric"
                    value={peopleCount}
                    onChange={(e) => setPeopleCount(e.target.value)}
                    placeholder="e.g., 4"
                    className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
                  />
                </div>

                <div>
                  <label htmlFor="assist-state" className="block text-xs font-medium text-cool-white mb-1.5">
                    State / Union Territory *
                  </label>
                  <select
                    id="assist-state"
                    value={stateCode}
                    onChange={(e) => {
                      setStateCode(e.target.value);
                      setDistrictLgdCode('');
                    }}
                    className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
                  >
                    <option value="">Select State / UT...</option>
                    {sortedStates.map((st) => (
                      <option key={st.state_code} value={st.state_code}>
                        {st.state_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="assist-district" className="block text-xs font-medium text-cool-white mb-1.5">
                    District *
                  </label>
                  <select
                    id="assist-district"
                    value={districtLgdCode}
                    onChange={(e) => setDistrictLgdCode(e.target.value)}
                    disabled={!stateCode}
                    className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white disabled:opacity-50"
                  >
                    <option value="">
                      {stateCode ? `Select District (${filteredDistricts.length})...` : 'Select State/UT first'}
                    </option>
                    {filteredDistricts.map((dist) => (
                      <option key={dist.district_lgd_code} value={dist.district_lgd_code}>
                        {dist.district_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="assist-address" className="block text-xs font-medium text-cool-white mb-1.5">
                    Address / Locality *
                  </label>
                  <input
                    id="assist-address"
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="House no., street, village, or ward"
                    className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
                  />
                </div>

                <div>
                  <label htmlFor="assist-landmark" className="block text-xs font-medium text-cool-white mb-1.5">
                    Nearest Landmark
                  </label>
                  <input
                    id="assist-landmark"
                    type="text"
                    value={landmark}
                    onChange={(e) => setLandmark(e.target.value)}
                    placeholder="School, bridge, temple, or junction"
                    className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                <div>
                  <label htmlFor="assist-phone" className="block text-xs font-medium text-cool-white mb-1.5">
                    Contact Phone Number *
                  </label>
                  <input
                    id="assist-phone"
                    type="tel"
                    value={contactNumber}
                    onChange={(e) => setContactNumber(e.target.value)}
                    placeholder="e.g., +91 9876543210"
                    className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
                  />
                </div>

                <div className="p-3 rounded-xl bg-navy-base border border-navy-border space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-cool-white">
                      Optional GPS Location
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleRequestGps}
                        disabled={gpsLoading}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-electric/15 hover:bg-electric/25 border border-electric/30 text-xs font-semibold text-electric cursor-pointer"
                      >
                        {gpsLoading ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>Share GPS</span>
                      </button>
                      {gpsCoords && (
                        <button
                          type="button"
                          onClick={() => {
                            setGpsCoords(null);
                            setGpsMessage('');
                          }}
                          aria-label="Remove GPS coordinates"
                          className="p-1.5 rounded-lg bg-navy-surface border border-navy-border text-cool-muted hover:text-cool-white cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-[11px] text-cool-muted">
                    {gpsMessage || 'Shared only if you grant browser location permission.'}
                  </p>
                </div>
              </div>

              <div>
                <label htmlFor="assist-description" className="block text-xs font-medium text-cool-white mb-1.5">
                  Emergency Description *
                </label>
                <textarea
                  id="assist-description"
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe immediate needs, water depth, medical urgency, or access constraints..."
                  className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
                />
              </div>

              {/* Optional Photo Attachment */}
              <div className="p-3.5 rounded-xl bg-navy-base border border-navy-border space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="assist-photo" className="text-xs font-medium text-cool-white flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
                    <span>Optional Photo Attachment (PNG, JPEG, WebP up to 400 KB)</span>
                  </label>
                  {photoAttachment && (
                    <button
                      type="button"
                      onClick={() => {
                        setPhotoAttachment('');
                        setPhotoName('');
                      }}
                      className="text-xs text-rose-300 hover:underline cursor-pointer"
                    >
                      Remove Photo
                    </button>
                  )}
                </div>
                <input
                  id="assist-photo"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handlePhotoSelect}
                  className="block w-full text-xs text-cool-muted file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-navy-border file:text-xs file:font-medium file:bg-navy-surface file:text-cool-white hover:file:bg-navy-elevated"
                />
                {photoName && (
                  <p className="text-[11px] text-teal-300">Attached: {photoName}</p>
                )}
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-electric hover:bg-electric-hover text-white text-sm font-semibold shadow-sm transition-colors cursor-pointer disabled:opacity-60"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Submitting Request...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" aria-hidden="true" />
                    <span>Submit Assistance Request</span>
                  </>
                )}
              </button>
            </form>
          </section>

          {/* Info & Quick Guidance Sidebar */}
          <aside className="lg:col-span-4 space-y-4">
            <div className="bg-navy-surface border border-navy-border rounded-2xl p-5 space-y-3">
              <h2 className="text-base font-semibold text-cool-white">How Assistance Requests Work</h2>
              <ol className="space-y-2 text-xs text-cool-muted list-decimal list-inside leading-relaxed">
                <li>Submit your assistance category, location, people count, and contact details.</li>
                <li>Receive a unique Request ID (e.g., <span className="font-mono text-cool-white">AST-...</span>).</li>
                <li>Government emergency coordinators review your request and assign verified teams or supplies.</li>
                <li>Track live progress and assigned resource contact details in <strong>My Requests</strong>.</li>
              </ol>
            </div>

            <div className="bg-rose-500/10 border border-rose-500/35 rounded-2xl p-5 space-y-2">
              <h3 className="text-sm font-semibold text-rose-200">Immediate Life-Safety Danger?</h3>
              <p className="text-xs text-rose-100/90 leading-relaxed">
                If someone is in immediate danger, call <strong>112</strong> (National Emergency) or{' '}
                <strong>108</strong> (Ambulance) right away in addition to submitting this form.
              </p>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
