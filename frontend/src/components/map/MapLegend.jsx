import React from 'react';
import { Info } from 'lucide-react';

export default function MapLegend({ boundaryMetadata, layerMetadata }) {
  const activeOverlayCount = layerMetadata?.totalFeatures || 0;

  return (
    <section
      aria-labelledby="map-legend-heading"
      className="bg-navy-surface border border-navy-border rounded-xl p-4 shadow-sm space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="map-legend-heading"
          className="text-xs font-semibold uppercase tracking-wider text-cool-white"
        >
          Map Legend &amp; Layer Key
        </h2>
        <span className="text-[11px] text-cool-faint">
          {boundaryMetadata
            ? `${boundaryMetadata.mappedPolygonCount} LGD-mapped polygons · ${boundaryMetadata.unmappedPolygonCount} unmapped polygons`
            : 'Neutral boundary layer'}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="flex items-center gap-2.5">
          <span
            className="w-4 h-4 rounded border border-[#2A4A7C] bg-[#152A4A] shrink-0"
            aria-hidden="true"
          />
          <span className="text-cool-muted">District Boundary (2011 Census)</span>
        </div>

        <div className="flex items-center gap-2.5">
          <span
            className="w-4 h-0.5 bg-[#638CC7] shrink-0"
            aria-hidden="true"
          />
          <span className="text-cool-muted">State &amp; Coastline Border</span>
        </div>

        <div className="flex items-center gap-2.5">
          <span
            className="w-4 h-4 rounded border border-cool-white bg-[#2786E8] shrink-0"
            aria-hidden="true"
          />
          <span className="text-cool-white font-medium">Selected District</span>
        </div>

        <div className="flex items-center gap-2.5">
          <span
            className="w-4 h-4 rounded border border-[#2A4A7C] bg-[#101F36] shrink-0"
            aria-hidden="true"
          />
          <span className="text-cool-faint">Unmapped Polygon (No LGD Code)</span>
        </div>
      </div>

      <div className="pt-2 border-t border-navy-border/70 flex items-start gap-2 text-[11px] text-cool-muted">
        <Info className="w-3.5 h-3.5 text-electric shrink-0 mt-0.5" aria-hidden="true" />
        <span>
          Displayed boundaries use neutral slate/blue styling — no synthetic flood risk colors or
          fabricated severity tiers are rendered. Verified live field markers/alerts loaded:{' '}
          <strong className="text-cool-white">{activeOverlayCount}</strong>.
        </span>
      </div>
    </section>
  );
}
