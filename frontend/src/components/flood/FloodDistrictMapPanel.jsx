import React from 'react';
import { Map, MapPin, Info } from 'lucide-react';
import StatusBadge from '../common/StatusBadge';

/**
 * FloodDistrictMapPanel
 *
 * Plain-language district overview card explaining interactive map availability
 * without technical GIS jargon or fabricated shapes.
 */
export default function FloodDistrictMapPanel({
  selectedDistrict,
  resultData,
}) {
  const hasOlderBoundaryNote =
    selectedDistrict &&
    (!selectedDistrict.census_2011_code || selectedDistrict.census_2011_code === '000');

  return (
    <section
      aria-labelledby="flood-map-heading"
      className="bg-navy-surface border border-navy-border rounded-xl p-6 shadow-lg flex flex-col justify-between gap-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-navy-border pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-electric uppercase tracking-wider">
            <Map className="w-4 h-4" />
            <span>District Overview</span>
          </div>
          <h2 id="flood-map-heading" className="text-base font-semibold text-cool-white mt-1">
            Area &amp; Map Availability
          </h2>
        </div>

        <StatusBadge variant="offline" showDot={false}>
          Map View Unavailable
        </StatusBadge>
      </div>

      <div className="rounded-xl border border-dashed border-navy-border bg-navy-base/90 p-5 flex flex-col justify-between gap-4 min-h-[220px]">
        {selectedDistrict ? (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-electric/15 border border-electric/30 text-electric">
                  <MapPin className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-cool-white">
                    {selectedDistrict.district_name}
                  </h3>
                  <p className="text-xs text-cool-muted">
                    {selectedDistrict.state_name}
                  </p>
                </div>
              </div>

              {resultData && (
                <StatusBadge
                  variant={Number(resultData.prediction) === 1 ? 'alert' : 'verified'}
                >
                  {Number(resultData.prediction) === 1 ? 'Severe Flood' : 'Flood'}
                </StatusBadge>
              )}
            </div>

            {hasOlderBoundaryNote && (
              <div className="p-3 rounded-lg bg-amber-accent/10 border border-amber-accent/30 text-xs text-amber-100/90 flex items-start gap-2">
                <Info className="w-4 h-4 text-amber-accent shrink-0 mt-0.5" />
                <span>
                  This district was created after 2011 and does not have a matching boundary in the
                  2011 district map dataset, so automated gridded rainfall extraction cannot run for it.
                </span>
              </div>
            )}

            <p className="text-xs text-cool-muted leading-relaxed">
              Gridded rainfall observations are spatially averaged across this district&apos;s
              verified boundary area whenever polygon coverage is available.
            </p>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center text-center my-auto py-4">
            <MapPin className="w-6 h-6 text-cool-faint mb-2" />
            <p className="text-sm font-medium text-cool-white">No District Selected</p>
            <p className="text-xs text-cool-muted mt-1 max-w-sm">
              Select a State and District above to review location details alongside your assessment.
            </p>
          </div>
        )}

        <p className="text-xs text-cool-muted border-t border-navy-border pt-3 leading-relaxed">
          Interactive district map outlines are not enabled in this version. Automated rainfall
          retrieval and severity classification still run for districts with verified boundaries.
        </p>
      </div>
    </section>
  );
}
