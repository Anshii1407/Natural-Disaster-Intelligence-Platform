import React, { useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  Send,
  Trash2,
  Loader2,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  MapPin,
  Clock,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import StatusBadge from '../../components/common/StatusBadge';
import GovSubNav from '../../components/layout/GovSubNav';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import { LGD_STATES, LGD_DISTRICTS } from '../../data/assessmentOverviewData';
import {
  fetchGovActiveAlertsApi,
  createGovAlertApi,
  cancelGovAlertApi,
} from '../../services/governmentApi';
import { getDistrictCentroidsMap, formatDateTime } from '../../utils/districtLookup';

function severityVariant(severity) {
  const s = String(severity || '').toLowerCase();
  if (s === 'emergency') return 'severe';
  if (s === 'warning') return 'high';
  if (s === 'watch') return 'moderate';
  return 'info';
}

function getDefaultExpiryValue() {
  const dt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

export default function GovAlertsPage() {
  const { token } = useAuth();

  const [alertsState, setAlertsState] = useState({ status: 'loading', items: [], error: null });
  const [centroidsMap, setCentroidsMap] = useState(null);

  // Create alert form
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [disasterType, setDisasterType] = useState('flood');
  const [severity, setSeverity] = useState('Warning');
  const [selectedStateCode, setSelectedStateCode] = useState('');
  const [selectedDistrictCode, setSelectedDistrictCode] = useState('');
  const [regionName, setRegionName] = useState('');
  const [longitude, setLongitude] = useState('');
  const [latitude, setLatitude] = useState('');
  const [radiusKm, setRadiusKm] = useState('25');
  const [directivesText, setDirectivesText] = useState('');
  const [expiresAt, setExpiresAt] = useState(getDefaultExpiryValue);

  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');
  const [isPublishing, setIsPublishing] = useState(false);

  // Cancel dialog
  const [cancelTarget, setCancelTarget] = useState(null);
  const [isCancelling, setIsCancelling] = useState(false);

  useEffect(() => {
    getDistrictCentroidsMap().then(setCentroidsMap);
  }, []);

  const filteredDistricts = useMemo(() => {
    if (!selectedStateCode) return [];
    return LGD_DISTRICTS.filter((d) => d.state_code === selectedStateCode);
  }, [selectedStateCode]);

  const [alertsNonce, setAlertsNonce] = useState(0);

  const handleRefreshAlerts = () => {
    setAlertsState((prev) => ({ ...prev, status: 'loading', error: null }));
    setAlertsNonce((n) => n + 1);
  };

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    fetchGovActiveAlertsApi(token, { signal: controller.signal })
      .then((res) => {
        if (!active) return;
        setAlertsState({
          status: 'ready',
          items: Array.isArray(res?.data) ? res.data : [],
          error: null,
        });
      })
      .catch((err) => {
        if (!active || err?.isCallerAbort) return;
        setAlertsState({
          status: 'error',
          items: [],
          error: err?.message || 'Unable to load active alerts.',
        });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [token, alertsNonce]);

  const handleDistrictSelect = (code) => {
    setSelectedDistrictCode(code);
    if (!code) return;
    const dist = LGD_DISTRICTS.find((d) => d.district_lgd_code === code);
    if (dist) {
      setRegionName(`${dist.district_name}, ${dist.state_name}`);
    }
    const center = centroidsMap?.get(String(code));
    if (center) {
      setLongitude(String(center[0]));
      setLatitude(String(center[1]));
    }
  };

  const handlePublishAlert = async (e) => {
    e.preventDefault();
    setFormError('');
    setFormSuccess('');

    if (!title.trim() || !description.trim() || !regionName.trim() || !expiresAt) {
      setFormError('Please fill in Title, Description, Target Region Name, and Expiration Date.');
      return;
    }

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
      setFormError('Please select a district or enter valid Longitude and Latitude coordinates.');
      return;
    }

    const expiryDate = new Date(expiresAt);
    if (Number.isNaN(expiryDate.getTime()) || expiryDate.getTime() <= Date.now()) {
      setFormError('Expiration time must be a valid future date and time.');
      return;
    }

    const actionDirectives = directivesText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    setIsPublishing(true);
    try {
      await createGovAlertApi(
        {
          title: title.trim(),
          description: description.trim(),
          disasterType,
          severity,
          affectedArea: {
            regionName: regionName.trim(),
            location: {
              type: 'Point',
              coordinates: [lon, lat],
            },
            radiusKm: Number(radiusKm) || 25,
          },
          actionDirectives,
          expiresAt: expiryDate.toISOString(),
        },
        token
      );

      setFormSuccess('Official alert broadcast published to public channels.');
      setTitle('');
      setDescription('');
      setDirectivesText('');
      setExpiresAt(getDefaultExpiryValue());
      handleRefreshAlerts();
    } catch (err) {
      setFormError(err?.message || 'Unable to publish alert.');
    } finally {
      setIsPublishing(false);
    }
  };

  const handleConfirmCancelAlert = async () => {
    if (!cancelTarget) return;
    setIsCancelling(true);
    try {
      await cancelGovAlertApi(cancelTarget._id, token);
      setCancelTarget(null);
      handleRefreshAlerts();
    } catch (err) {
      setFormError(err?.message || 'Failed to cancel alert.');
      setCancelTarget(null);
    } finally {
      setIsCancelling(false);
    }
  };

  return (
    <div className="space-y-6">
      <header className="border-b border-navy-border pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-amber-accent flex items-center gap-1.5">
            <BellRing className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Public Broadcast Control</span>
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-cool-white mt-1">
            Alert Management
          </h1>
          <p className="text-sm text-cool-muted mt-1 max-w-2xl">
            Draft, publish, and cancel official emergency alerts visible on the Citizen Panel and Disaster Map.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRefreshAlerts}
          disabled={alertsState.status === 'loading'}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-navy-surface hover:bg-navy-elevated border border-navy-border text-xs font-semibold text-cool-white cursor-pointer disabled:opacity-60 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-electric ${alertsState.status === 'loading' ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </header>

      <GovSubNav />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Broadcast Form */}
        <section className="lg:col-span-6 bg-navy-surface border border-navy-border rounded-2xl p-6 space-y-5">
          <div className="border-b border-navy-border pb-3">
            <h2 className="text-lg font-semibold text-cool-white">Broadcast New Alert</h2>
            <p className="text-xs text-cool-muted mt-0.5">
              Published alerts appear immediately in Citizen Alerts &amp; Notifications and Map Layers.
            </p>
          </div>

          {formSuccess && (
            <div role="status" className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center gap-2 text-xs sm:text-sm text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              <span>{formSuccess}</span>
            </div>
          )}

          {formError && (
            <div role="alert" className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-start gap-2 text-xs sm:text-sm text-rose-200">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{formError}</span>
            </div>
          )}

          <form onSubmit={handlePublishAlert} className="space-y-4">
            <div>
              <label htmlFor="alert-title" className="block text-xs font-medium text-cool-white mb-1.5">
                Alert Headline
              </label>
              <input
                id="alert-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., River Brahmaputra Flood Warning"
                className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white placeholder:text-cool-faint focus:outline-none focus:border-electric"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="alert-disaster" className="block text-xs font-medium text-cool-white mb-1.5">
                  Disaster Type
                </label>
                <select
                  id="alert-disaster"
                  value={disasterType}
                  onChange={(e) => setDisasterType(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white focus:outline-none focus:border-electric"
                >
                  <option value="flood">Flood</option>
                  <option value="heatwave">Heatwave</option>
                </select>
              </div>

              <div>
                <label htmlFor="alert-severity" className="block text-xs font-medium text-cool-white mb-1.5">
                  Severity Level
                </label>
                <select
                  id="alert-severity"
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white focus:outline-none focus:border-electric"
                >
                  <option value="Advisory">Advisory</option>
                  <option value="Watch">Watch</option>
                  <option value="Warning">Warning</option>
                  <option value="Emergency">Emergency</option>
                </select>
              </div>
            </div>

            {/* Region & Coordinates Helper */}
            <div className="p-4 rounded-xl bg-navy-base border border-navy-border space-y-3">
              <div className="text-xs font-semibold text-cool-white">Affected Region &amp; Coordinates</div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="alert-state" className="block text-[11px] text-cool-muted mb-1">
                    State / UT (Auto-fill)
                  </label>
                  <select
                    id="alert-state"
                    value={selectedStateCode}
                    onChange={(e) => {
                      setSelectedStateCode(e.target.value);
                      setSelectedDistrictCode('');
                    }}
                    className="w-full px-3 py-2 rounded-lg bg-navy-surface border border-navy-border text-xs text-cool-white"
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
                  <label htmlFor="alert-district" className="block text-[11px] text-cool-muted mb-1">
                    District
                  </label>
                  <select
                    id="alert-district"
                    value={selectedDistrictCode}
                    onChange={(e) => handleDistrictSelect(e.target.value)}
                    disabled={!selectedStateCode}
                    className="w-full px-3 py-2 rounded-lg bg-navy-surface border border-navy-border text-xs text-cool-white disabled:opacity-50"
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

              <div>
                <label htmlFor="alert-region" className="block text-[11px] text-cool-muted mb-1">
                  Region Name
                </label>
                <input
                  id="alert-region"
                  type="text"
                  value={regionName}
                  onChange={(e) => setRegionName(e.target.value)}
                  placeholder="e.g., Dibrugarh, Assam"
                  className="w-full px-3 py-2 rounded-lg bg-navy-surface border border-navy-border text-xs text-cool-white"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="alert-lat" className="block text-[11px] text-cool-muted mb-1">
                    Latitude
                  </label>
                  <input
                    id="alert-lat"
                    type="text"
                    inputMode="decimal"
                    value={latitude}
                    onChange={(e) => setLatitude(e.target.value)}
                    placeholder="27.47"
                    className="w-full px-3 py-2 rounded-lg bg-navy-surface border border-navy-border text-xs text-cool-white"
                  />
                </div>
                <div>
                  <label htmlFor="alert-lng" className="block text-[11px] text-cool-muted mb-1">
                    Longitude
                  </label>
                  <input
                    id="alert-lng"
                    type="text"
                    inputMode="decimal"
                    value={longitude}
                    onChange={(e) => setLongitude(e.target.value)}
                    placeholder="94.91"
                    className="w-full px-3 py-2 rounded-lg bg-navy-surface border border-navy-border text-xs text-cool-white"
                  />
                </div>
                <div>
                  <label htmlFor="alert-radius" className="block text-[11px] text-cool-muted mb-1">
                    Radius (km)
                  </label>
                  <input
                    id="alert-radius"
                    type="text"
                    inputMode="numeric"
                    value={radiusKm}
                    onChange={(e) => setRadiusKm(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-navy-surface border border-navy-border text-xs text-cool-white"
                  />
                </div>
              </div>
            </div>

            <div>
              <label htmlFor="alert-description" className="block text-xs font-medium text-cool-white mb-1.5">
                Public Alert Message
              </label>
              <textarea
                id="alert-description"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Clear description of the hazard and affected areas..."
                className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white placeholder:text-cool-faint focus:outline-none focus:border-electric"
              />
            </div>

            <div>
              <label htmlFor="alert-directives" className="block text-xs font-medium text-cool-white mb-1.5">
                Safety Directives (one instruction per line)
              </label>
              <textarea
                id="alert-directives"
                rows={3}
                value={directivesText}
                onChange={(e) => setDirectivesText(e.target.value)}
                placeholder={'Move livestock to elevated ground\nAvoid low-lying river embankments'}
                className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white placeholder:text-cool-faint focus:outline-none focus:border-electric"
              />
            </div>

            <div>
              <label htmlFor="alert-expires" className="block text-xs font-medium text-cool-white mb-1.5">
                Alert Expiration Time
              </label>
              <input
                id="alert-expires"
                type="datetime-local"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white focus:outline-none focus:border-electric"
              />
            </div>

            <button
              type="submit"
              disabled={isPublishing}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-electric hover:bg-electric-hover text-white text-sm font-semibold shadow-sm transition-colors cursor-pointer disabled:opacity-60"
            >
              {isPublishing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Publishing Alert...</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" aria-hidden="true" />
                  <span>Broadcast Official Alert</span>
                </>
              )}
            </button>
          </form>
        </section>

        {/* Active Alerts List */}
        <section className="lg:col-span-6 bg-navy-surface border border-navy-border rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-navy-border pb-3">
            <div>
              <h2 className="text-base font-semibold text-cool-white">Active Official Alerts</h2>
              <p className="text-xs text-cool-muted">Currently live broadcasts ({alertsState.items.length})</p>
            </div>
          </div>

          {alertsState.status === 'loading' ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-cool-muted">
              <Loader2 className="w-5 h-5 text-electric animate-spin" aria-hidden="true" />
              <span>Loading active alerts...</span>
            </div>
          ) : alertsState.status === 'error' ? (
            <div className="py-8 text-center space-y-2">
              <p className="text-xs text-rose-200">{alertsState.error}</p>
              <button
                type="button"
                onClick={handleRefreshAlerts}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-navy-base border border-navy-border text-xs text-cool-white cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
                <span>Retry</span>
              </button>
            </div>
          ) : alertsState.items.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <BellRing className="w-8 h-8 text-cool-faint mx-auto" aria-hidden="true" />
              <p className="text-sm font-medium text-cool-white">No Active Alerts</p>
              <p className="text-xs text-cool-muted">
                Use the broadcast form on the left to issue an official regional warning.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {alertsState.items.map((alert) => (
                <article key={alert._id} className="p-4 rounded-xl bg-navy-base border border-navy-border space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <StatusBadge variant={severityVariant(alert.severity)} showDot={false}>
                          {alert.severity}
                        </StatusBadge>
                        <span className="text-xs uppercase text-cool-muted">{alert.disasterType}</span>
                      </div>
                      <h3 className="text-sm font-semibold text-cool-white">{alert.title}</h3>
                    </div>

                    <button
                      type="button"
                      onClick={() => setCancelTarget(alert)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-xs font-medium text-rose-200 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Cancel Alert</span>
                    </button>
                  </div>

                  <p className="text-xs text-cool-muted leading-relaxed">{alert.description}</p>

                  <div className="flex flex-wrap items-center gap-4 text-[11px] text-cool-faint">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
                      {alert.affectedArea?.regionName} ({alert.affectedArea?.radiusKm || 10} km)
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                      Expires {formatDateTime(alert.expiresAt)}
                    </span>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>

      <ConfirmDialog
        isOpen={Boolean(cancelTarget)}
        title="Cancel Active Alert?"
        message={
          cancelTarget
            ? `This will immediately deactivate "${cancelTarget.title}" for ${cancelTarget.affectedArea?.regionName || 'this region'}.`
            : ''
        }
        confirmLabel="Yes, Cancel Alert"
        cancelLabel="Keep Active"
        variant="danger"
        isBusy={isCancelling}
        onConfirm={handleConfirmCancelAlert}
        onCancel={() => setCancelTarget(null)}
      />
    </div>
  );
}
