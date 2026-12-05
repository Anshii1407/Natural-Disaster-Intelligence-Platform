import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ClipboardList,
  MapPin,
  Navigation,
  Send,
  CheckCircle2,
  AlertCircle,
  Loader2,
  RefreshCw,
  Clock,
  Info,
  Bell,
  PhoneCall,
  LifeBuoy,
  HandHeart,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import StatusBadge from '../components/common/StatusBadge';
import { LGD_STATES, LGD_DISTRICTS } from '../data/assessmentOverviewData';
import {
  submitCitizenReportApi,
  fetchPublicReportsApi,
  fetchReportByIdApi,
  getSavedReportIds,
  saveSubmittedReportId,
} from '../services/citizenApi';
import { getDistrictCentroidsMap, formatDateTime } from '../utils/districtLookup';

function reportStatusVariant(status) {
  if (status === 'verified' || status === 'resolved') return 'verified';
  if (status === 'rejected') return 'alert';
  return 'pending';
}

function severityBadgeVariant(severity) {
  if (severity === 'critical') return 'severe';
  if (severity === 'high') return 'high';
  if (severity === 'medium') return 'moderate';
  return 'low';
}

export default function CitizenReportingPage() {
  const { user, token } = useAuth();

  // Form state
  const [hazardType, setHazardType] = useState('flood');
  const [severitySelfReported, setSeveritySelfReported] = useState('medium');
  const [selectedStateCode, setSelectedStateCode] = useState('');
  const [selectedDistrictCode, setSelectedDistrictCode] = useState('');
  const [longitude, setLongitude] = useState('');
  const [latitude, setLatitude] = useState('');
  const [address, setAddress] = useState('');
  const [description, setDescription] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');

  const [centroidsMap, setCentroidsMap] = useState(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [locationHint, setLocationHint] = useState('');
  const [formError, setFormError] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Public verified reports feed
  const [feedState, setFeedState] = useState({ status: 'loading', items: [], error: null });
  const [hazardFilter, setHazardFilter] = useState('');

  // My submitted reports tracker
  const [myReports, setMyReports] = useState([]);
  const [loadingMyReports, setLoadingMyReports] = useState(false);

  useEffect(() => {
    getDistrictCentroidsMap().then(setCentroidsMap);
  }, []);

  const filteredDistricts = useMemo(() => {
    if (!selectedStateCode) return [];
    return LGD_DISTRICTS.filter((d) => d.state_code === selectedStateCode);
  }, [selectedStateCode]);

  const [feedNonce, setFeedNonce] = useState(0);
  const [myReportsNonce, setMyReportsNonce] = useState(0);

  const handleRefreshFeed = () => {
    setFeedState((prev) => ({ ...prev, status: 'loading', error: null }));
    setFeedNonce((n) => n + 1);
  };

  const handleRefreshMyReports = () => {
    setLoadingMyReports(true);
    setMyReportsNonce((n) => n + 1);
  };

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    fetchPublicReportsApi({ hazardType: hazardFilter, limit: 15 }, { signal: controller.signal })
      .then((res) => {
        if (!active) return;
        setFeedState({
          status: 'ready',
          items: Array.isArray(res?.data) ? res.data : [],
          error: null,
        });
      })
      .catch((err) => {
        if (!active || err?.isCallerAbort) return;
        setFeedState({
          status: 'error',
          items: [],
          error: err?.message || 'Unable to load verified reports right now.',
        });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [hazardFilter, feedNonce]);

  useEffect(() => {
    const ids = getSavedReportIds(user?.id);
    if (ids.length === 0) return undefined;

    let active = true;
    Promise.all(
      ids.slice(0, 5).map((id) => fetchReportByIdApi(id).then((r) => r?.data).catch(() => null))
    )
      .then((results) => {
        if (!active) return;
        setMyReports(results.filter(Boolean));
      })
      .finally(() => {
        if (active) setLoadingMyReports(false);
      });

    return () => {
      active = false;
    };
  }, [user?.id, myReportsNonce]);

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
      setLocationHint(`Location set to ${dist?.district_name} center (${center[1]}, ${center[0]}).`);
    } else {
      setLocationHint('District selected. Use GPS or enter coordinates below.');
    }
  };

  const handleUseGps = () => {
    setFormError('');
    if (!navigator.geolocation) {
      setFormError('GPS location is not supported by your browser. Please pick a district or enter coordinates.');
      return;
    }
    setGpsLoading(true);
    setLocationHint('Fetching device GPS location...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lon = Math.round(pos.coords.longitude * 100000) / 100000;
        const lat = Math.round(pos.coords.latitude * 100000) / 100000;
        setLongitude(String(lon));
        setLatitude(String(lat));
        setLocationHint(`Device GPS captured (${lat}, ${lon}).`);
        setGpsLoading(false);
      },
      () => {
        setFormError('Could not retrieve GPS location. Please allow permission or select a district.');
        setLocationHint('');
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    setSubmitSuccess(null);

    const lon = Number(longitude);
    const lat = Number(latitude);
    if (
      longitude === '' ||
      latitude === '' ||
      !Number.isFinite(lon) ||
      !Number.isFinite(lat) ||
      lon < -180 ||
      lon > 180 ||
      lat < -90 ||
      lat > 90
    ) {
      setFormError('Please provide valid coordinates using GPS or by selecting a district.');
      return;
    }

    if (!description || description.trim().length < 5) {
      setFormError('Please describe what you observed (at least 5 characters).');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await submitCitizenReportApi(
        {
          hazardType,
          severitySelfReported,
          coordinates: [lon, lat],
          address: address.trim(),
          description: description.trim(),
          mediaUrl: mediaUrl.trim() || null,
        },
        token
      );

      if (res?.data?._id) {
        saveSubmittedReportId(res.data._id, user?.id);
        handleRefreshMyReports();
      }
      setSubmitSuccess(res?.data || null);
      setDescription('');
      setMediaUrl('');
    } catch (err) {
      setFormError(err?.message || 'Unable to submit incident report right now.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="border-b border-navy-border pb-5 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <span className="text-xs font-mono font-semibold uppercase tracking-wider text-electric flex items-center gap-1.5">
            <ClipboardList className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Module 3 &middot; Public Field Intake</span>
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-cool-white mt-1">
            Citizen Reporting
          </h1>
          <p className="text-sm text-cool-muted mt-1 max-w-3xl leading-relaxed">
            Submit local hazard reports, track verification status, and view confirmed community observations.
          </p>
        </div>

        {/* Supporting Citizen Utilities */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            to="/citizen/assistance"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-accent hover:bg-amber-400 text-xs font-semibold text-navy-900 transition-colors"
          >
            <HandHeart className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Request Emergency Assistance</span>
          </Link>
          <Link
            to="/citizen/requests"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-navy-surface hover:bg-navy-elevated border border-navy-border text-xs font-medium text-cool-white transition-colors"
          >
            <ClipboardList className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
            <span>My Requests</span>
          </Link>
          <Link
            to="/citizen/alerts"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-navy-surface hover:bg-navy-elevated border border-navy-border text-xs font-medium text-cool-white transition-colors"
          >
            <Bell className="w-3.5 h-3.5 text-amber-accent" aria-hidden="true" />
            <span>Public Alerts</span>
          </Link>
          <Link
            to="/citizen/sos"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-rose-600/90 hover:bg-rose-500 text-xs font-semibold text-white transition-colors"
          >
            <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Emergency SOS</span>
          </Link>
          <Link
            to="/citizen/safety"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-navy-surface hover:bg-navy-elevated border border-navy-border text-xs font-medium text-cool-white transition-colors"
          >
            <LifeBuoy className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
            <span>Safety Guide</span>
          </Link>
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Submission Form */}
        <section className="lg:col-span-6 bg-navy-surface border border-navy-border rounded-2xl p-6 space-y-5">
          <div className="border-b border-navy-border pb-3">
            <h2 className="text-lg font-semibold text-cool-white">Submit New Observation</h2>
            <p className="text-xs text-cool-muted mt-0.5">
              Reports enter the authority queue with status <strong className="text-cool-white">pending</strong>.
            </p>
          </div>

          {submitSuccess && (
            <div role="status" className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                <span>Report Submitted Successfully</span>
              </div>
              <p className="text-xs text-cool-muted">
                Tracking ID: <span className="font-mono text-cool-white">{submitSuccess._id}</span> &middot; Status:{' '}
                <strong className="text-amber-accent uppercase">{submitSuccess.status}</strong>
              </p>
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
                <label htmlFor="report-hazard" className="block text-xs font-medium text-cool-white mb-1.5">
                  Incident Type
                </label>
                <select
                  id="report-hazard"
                  value={hazardType}
                  onChange={(e) => setHazardType(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white focus:outline-none focus:border-electric"
                >
                  <option value="flood">Flood</option>
                  <option value="waterlogging">Waterlogging</option>
                  <option value="heatwave">Heatwave / Heat Stress</option>
                  <option value="infrastructure_damage">Infrastructure Damage</option>
                  <option value="other">Other Hazard</option>
                </select>
              </div>

              <div>
                <label htmlFor="report-severity" className="block text-xs font-medium text-cool-white mb-1.5">
                  Observed Severity
                </label>
                <select
                  id="report-severity"
                  value={severitySelfReported}
                  onChange={(e) => setSeveritySelfReported(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white focus:outline-none focus:border-electric"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </div>
            </div>

            {/* Location Picker */}
            <div className="p-4 rounded-xl bg-navy-base border border-navy-border space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-cool-white flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
                  Location Coordinates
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
                  <span>Use My GPS</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="report-state" className="block text-[11px] text-cool-muted mb-1">
                    State / UT
                  </label>
                  <select
                    id="report-state"
                    value={selectedStateCode}
                    onChange={(e) => {
                      setSelectedStateCode(e.target.value);
                      setSelectedDistrictCode('');
                    }}
                    className="w-full px-3 py-2 rounded-lg bg-navy-surface border border-navy-border text-xs text-cool-white focus:outline-none focus:border-electric"
                  >
                    <option value="">Choose State...</option>
                    {LGD_STATES.map((s) => (
                      <option key={s.state_code} value={s.state_code}>
                        {s.state_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="report-district" className="block text-[11px] text-cool-muted mb-1">
                    District
                  </label>
                  <select
                    id="report-district"
                    value={selectedDistrictCode}
                    onChange={(e) => handleDistrictSelect(e.target.value)}
                    disabled={!selectedStateCode}
                    className="w-full px-3 py-2 rounded-lg bg-navy-surface border border-navy-border text-xs text-cool-white focus:outline-none focus:border-electric disabled:opacity-50"
                  >
                    <option value="">Choose District...</option>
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
                  <label htmlFor="report-lat" className="block text-[11px] text-cool-muted mb-1">
                    Latitude
                  </label>
                  <input
                    id="report-lat"
                    type="text"
                    inputMode="decimal"
                    value={latitude}
                    onChange={(e) => setLatitude(e.target.value)}
                    placeholder="e.g., 27.4728"
                    className="w-full px-3 py-2 rounded-lg bg-navy-surface border border-navy-border text-xs text-cool-white focus:outline-none focus:border-electric"
                  />
                </div>
                <div>
                  <label htmlFor="report-lng" className="block text-[11px] text-cool-muted mb-1">
                    Longitude
                  </label>
                  <input
                    id="report-lng"
                    type="text"
                    inputMode="decimal"
                    value={longitude}
                    onChange={(e) => setLongitude(e.target.value)}
                    placeholder="e.g., 94.9120"
                    className="w-full px-3 py-2 rounded-lg bg-navy-surface border border-navy-border text-xs text-cool-white focus:outline-none focus:border-electric"
                  />
                </div>
              </div>

              {locationHint && <p className="text-[11px] text-teal-300">{locationHint}</p>}
            </div>

            <div>
              <label htmlFor="report-address" className="block text-xs font-medium text-cool-white mb-1.5">
                Area / Address / Landmark
              </label>
              <input
                id="report-address"
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Locality, street name, or landmark"
                className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white placeholder:text-cool-faint focus:outline-none focus:border-electric"
              />
            </div>

            <div>
              <label htmlFor="report-description" className="block text-xs font-medium text-cool-white mb-1.5">
                Description
              </label>
              <textarea
                id="report-description"
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe what is happening (water depth, blocked roads, power outage, number of affected households)..."
                className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white placeholder:text-cool-faint focus:outline-none focus:border-electric"
              />
            </div>

            <div>
              <label htmlFor="report-media" className="block text-xs font-medium text-cool-white mb-1.5">
                Photo / Evidence URL (Optional)
              </label>
              <input
                id="report-media"
                type="url"
                value={mediaUrl}
                onChange={(e) => setMediaUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white placeholder:text-cool-faint focus:outline-none focus:border-electric"
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-electric hover:bg-electric-hover text-white text-sm font-semibold shadow-sm transition-colors cursor-pointer disabled:opacity-60"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Submitting Report...</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" aria-hidden="true" />
                  <span>Submit Incident Report</span>
                </>
              )}
            </button>
          </form>
        </section>

        {/* Right Column: My Recent Submissions + Verified Public Feed */}
        <div className="lg:col-span-6 space-y-6">
          {/* My Recent Submissions Tracker */}
          <section className="bg-navy-surface border border-navy-border rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-navy-border pb-3">
              <div>
                <h2 className="text-base font-semibold text-cool-white">Your Recent Submissions</h2>
                <p className="text-xs text-cool-muted">Live verification status from this device</p>
              </div>
              <button
                type="button"
                onClick={handleRefreshMyReports}
                disabled={loadingMyReports}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-navy-base hover:bg-navy-elevated border border-navy-border text-xs text-cool-white cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-electric ${loadingMyReports ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>Refresh</span>
              </button>
            </div>

            {myReports.length === 0 ? (
              <p className="text-xs text-cool-muted py-2">
                No reports submitted from this browser yet. Submitted reports will appear here so you can track approval.
              </p>
            ) : (
              <div className="space-y-2.5">
                {myReports.map((rep) => (
                  <div key={rep._id} className="p-3.5 rounded-xl bg-navy-base border border-navy-border space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-cool-white capitalize">
                        {String(rep.hazardType || '').replace('_', ' ')}
                      </span>
                      <StatusBadge variant={reportStatusVariant(rep.status)} showDot={false}>
                        {rep.status}
                      </StatusBadge>
                    </div>
                    <p className="text-xs text-cool-muted line-clamp-2">{rep.description}</p>
                    <div className="text-[11px] text-cool-faint flex items-center justify-between">
                      <span>{rep.address || 'Coordinates recorded'}</span>
                      <span>{formatDateTime(rep.createdAt)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Verified Public Reports Feed */}
          <section className="bg-navy-surface border border-navy-border rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-navy-border pb-3">
              <div>
                <h2 className="text-base font-semibold text-cool-white">Verified Community Reports</h2>
                <p className="text-xs text-cool-muted">Confirmed incidents published for public awareness</p>
              </div>

              <select
                aria-label="Filter verified reports by hazard"
                value={hazardFilter}
                onChange={(e) => {
                  setFeedState((prev) => ({ ...prev, status: 'loading', error: null }));
                  setHazardFilter(e.target.value);
                }}
                className="px-3 py-1.5 rounded-lg bg-navy-base border border-navy-border text-xs text-cool-white focus:outline-none focus:border-electric"
              >
                <option value="">All Hazards</option>
                <option value="flood">Flood</option>
                <option value="waterlogging">Waterlogging</option>
                <option value="heatwave">Heatwave</option>
                <option value="infrastructure_damage">Infrastructure Damage</option>
                <option value="other">Other</option>
              </select>
            </div>

            {feedState.status === 'loading' ? (
              <div className="py-8 flex items-center justify-center gap-2 text-xs text-cool-muted">
                <Loader2 className="w-4 h-4 text-electric animate-spin" aria-hidden="true" />
                <span>Loading verified incident feed...</span>
              </div>
            ) : feedState.status === 'error' ? (
              <div role="alert" className="py-6 text-center space-y-2">
                <p className="text-xs text-rose-200">{feedState.error}</p>
                <button
                  type="button"
                  onClick={handleRefreshFeed}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-navy-base border border-navy-border text-xs text-cool-white cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
                  <span>Retry</span>
                </button>
              </div>
            ) : feedState.items.length === 0 ? (
              <div className="py-8 text-center space-y-2">
                <Info className="w-7 h-7 text-cool-faint mx-auto" aria-hidden="true" />
                <p className="text-sm font-medium text-cool-white">No Verified Incidents Yet</p>
                <p className="text-xs text-cool-muted max-w-sm mx-auto">
                  Verified citizen observations will appear here after authority review.
                </p>
              </div>
            ) : (
              <div className="space-y-3 max-h-[460px] overflow-y-auto pr-1">
                {feedState.items.map((rep) => (
                  <article key={rep._id} className="p-4 rounded-xl bg-navy-base border border-navy-border space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-cool-white capitalize">
                          {String(rep.hazardType || '').replace('_', ' ')}
                        </span>
                        <StatusBadge variant={severityBadgeVariant(rep.severitySelfReported)} showDot={false}>
                          {rep.severitySelfReported}
                        </StatusBadge>
                      </div>
                      <StatusBadge variant="verified" showDot={false}>
                        Verified
                      </StatusBadge>
                    </div>
                    <p className="text-xs text-cool-muted leading-relaxed">{rep.description}</p>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-cool-faint pt-1">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-electric" aria-hidden="true" />
                        {rep.address || 'Location Recorded'}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" aria-hidden="true" />
                        {formatDateTime(rep.createdAt)}
                      </span>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
