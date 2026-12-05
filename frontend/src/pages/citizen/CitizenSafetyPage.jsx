import React, { useEffect, useState } from 'react';
import {
  LifeBuoy,
  Droplets,
  ThermometerSun,
  Wind,
  Mountain,
  CheckSquare,
  Square,
  HelpCircle,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import BackToCitizenReportingLink from '../../components/common/BackToCitizenReportingLink';
import StatusBadge from '../../components/common/StatusBadge';

const PREPAREDNESS_GUIDES = {
  flood: {
    label: 'Floods',
    icon: Droplets,
    before: [
      'Keep emergency drinking water, dry food, flashlight, and important documents in a waterproof pouch.',
      'Know the nearest elevated shelter or safe evacuation route in your locality.',
      'Check local rainfall updates and official alerts before travelling across low-lying roads.',
    ],
    during: [
      'Move immediately to higher ground if water enters your home or street.',
      'Never walk, swim, or drive through moving floodwater — 15 cm of fast water can knock you down.',
      'Turn off main electricity and gas valves if instructed or if water approaches sockets.',
    ],
    after: [
      'Avoid downed power lines and report damaged infrastructure through Report an Incident.',
      'Boil or purify tap water before drinking until local authorities confirm supply safety.',
      'Photograph property damage for insurance or official relief records.',
    ],
  },
  heatwave: {
    label: 'Heatwaves',
    icon: ThermometerSun,
    before: [
      'Stock Oral Rehydration Salts (ORS), clean drinking water, and light cotton clothing.',
      'Identify cool community spaces or shaded shelters nearby.',
    ],
    during: [
      'Avoid outdoor physical exertion between 12:00 PM and 4:00 PM.',
      'Drink water regularly even if not thirsty; check on elderly neighbors and children.',
      'Seek immediate medical help (108 / 112) for dizziness, confusion, or high body temperature.',
    ],
    after: [
      'Continue hydration and rest in cool rooms until ambient temperatures normalize.',
    ],
  },
  cyclone: {
    label: 'Cyclones',
    icon: Wind,
    before: [
      'Secure loose roof sheets, outdoor furniture, and trim overhanging tree branches.',
      'Charge mobile phones and power banks ahead of expected landfall.',
    ],
    during: [
      'Stay indoors away from glass windows and doors; do not step out during the calm "eye" of the storm.',
      'Follow official evacuation orders immediately for coastal and low-lying zones.',
    ],
    after: [
      'Wait for official all-clear notices before returning home.',
      'Stay away from flooded coastal roads and snapped utility cables.',
    ],
  },
  landslide: {
    label: 'Landslides',
    icon: Mountain,
    before: [
      'Watch for cracks in hillsides, tilting trees, or sudden muddy water in mountain streams during heavy rain.',
    ],
    during: [
      'Evacuate uphill or away from the predicted slide path immediately — do not stop to collect belongings.',
      'Alert neighbors and report road blockages or slope failures.',
    ],
    after: [
      'Stay away from the slide area as secondary slides often occur hours later.',
    ],
  },
};

const KIT_ITEMS = [
  { id: 'water', label: 'Drinking water (3-day supply, 3L per person/day)' },
  { id: 'food', label: 'Non-perishable ready-to-eat food packets' },
  { id: 'firstaid', label: 'First-aid kit & essential prescription medicines' },
  { id: 'torch', label: 'Flashlight / torch with spare batteries' },
  { id: 'powerbank', label: 'Charged power bank & phone charging cable' },
  { id: 'documents', label: 'ID, bank, & medical papers in waterproof bag' },
  { id: 'whistle', label: 'Whistle & emergency contact list written on paper' },
];

const KIT_STORAGE_KEY = 'ndip_citizen_kit_checklist';

export default function CitizenSafetyPage() {
  const [selectedHazard, setSelectedHazard] = useState('flood');
  const [checkedItems, setCheckedItems] = useState(() => {
    try {
      const saved = localStorage.getItem(KIT_STORAGE_KEY);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(KIT_STORAGE_KEY, JSON.stringify(checkedItems));
    } catch {
      // Ignore storage error
    }
  }, [checkedItems]);

  const toggleItem = (id) => {
    setCheckedItems((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const completedCount = KIT_ITEMS.filter((item) => checkedItems[item.id]).length;
  const activeGuide = PREPAREDNESS_GUIDES[selectedHazard];

  return (
    <div className="space-y-6">
      <BackToCitizenReportingLink />
      <header className="border-b border-navy-border pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-electric flex items-center gap-1.5">
            <LifeBuoy className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Preparedness &amp; Platform Guide</span>
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold text-cool-white tracking-tight mt-1">
            Safety &amp; Help
          </h1>
          <p className="text-sm text-cool-muted mt-1 max-w-2xl">
            Simple step-by-step safety instructions, an interactive emergency kit checklist, and answers on how N-DIP works.
          </p>
        </div>

        <StatusBadge variant="info" showDot={false}>
          Reference Preparedness Guide
        </StatusBadge>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Disaster Safety Guides */}
        <section className="lg:col-span-7 bg-navy-surface border border-navy-border rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center gap-2 border-b border-navy-border pb-4">
            {Object.entries(PREPAREDNESS_GUIDES).map(([key, item]) => {
              const Icon = item.icon;
              const isSelected = selectedHazard === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSelectedHazard(key)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-electric text-white'
                      : 'bg-navy-base text-cool-muted hover:text-cool-white border border-navy-border'
                  }`}
                >
                  <Icon className="w-4 h-4" aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-navy-base border border-navy-border space-y-2">
              <h2 className="text-sm font-semibold text-cool-white flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-electric" aria-hidden="true" />
                <span>Before an Emergency</span>
              </h2>
              <ul className="space-y-1.5 text-xs text-cool-muted list-disc list-inside">
                {activeGuide.before.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ul>
            </div>

            <div className="p-4 rounded-xl bg-navy-base border border-amber-accent/30 space-y-2">
              <h2 className="text-sm font-semibold text-amber-accent flex items-center gap-2">
                <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                <span>During the Event</span>
              </h2>
              <ul className="space-y-1.5 text-xs text-cool-muted list-disc list-inside">
                {activeGuide.during.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ul>
            </div>

            <div className="p-4 rounded-xl bg-navy-base border border-navy-border space-y-2">
              <h2 className="text-sm font-semibold text-teal-300 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-teal-400" aria-hidden="true" />
                <span>After It Is Safe</span>
              </h2>
              <ul className="space-y-1.5 text-xs text-cool-muted list-disc list-inside">
                {activeGuide.after.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* Interactive Emergency Kit Checklist */}
        <aside className="lg:col-span-5 bg-navy-surface border border-navy-border rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-navy-border pb-3">
            <div>
              <h2 className="text-base font-semibold text-cool-white">Family Emergency Kit</h2>
              <p className="text-xs text-cool-muted">Saved locally on your device</p>
            </div>
            <StatusBadge variant={completedCount === KIT_ITEMS.length ? 'verified' : 'info'} showDot={false}>
              {completedCount}/{KIT_ITEMS.length} Ready
            </StatusBadge>
          </div>

          <div className="space-y-2">
            {KIT_ITEMS.map((item) => {
              const checked = Boolean(checkedItems[item.id]);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => toggleItem(item.id)}
                  className={`w-full flex items-start gap-3 p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    checked
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-cool-white'
                      : 'bg-navy-base border-navy-border text-cool-muted hover:text-cool-white'
                  }`}
                >
                  {checked ? (
                    <CheckSquare className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                  ) : (
                    <Square className="w-4 h-4 text-cool-faint shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                  <span className="text-xs leading-relaxed">{item.label}</span>
                </button>
              );
            })}
          </div>
        </aside>
      </div>

      {/* Platform Help & FAQ */}
      <section className="bg-navy-surface border border-navy-border rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-2 border-b border-navy-border pb-3">
          <HelpCircle className="w-4 h-4 text-electric" aria-hidden="true" />
          <h2 className="text-base font-semibold text-cool-white">How N-DIP Helps Citizens</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs text-cool-muted">
          <div className="p-4 rounded-xl bg-navy-base border border-navy-border space-y-1.5">
            <h3 className="text-sm font-semibold text-cool-white">What happens when I report an incident?</h3>
            <p className="leading-relaxed">
              Your submission enters the authority verification queue as &ldquo;pending&rdquo;. Once checked by a
              Government Official, verified incidents appear publicly to warn nearby residents.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-navy-base border border-navy-border space-y-1.5">
            <h3 className="text-sm font-semibold text-cool-white">What does &ldquo;Estimated Weather Data&rdquo; mean?</h3>
            <p className="leading-relaxed">
              District rainfall summaries come from gridded weather model analysis rather than a physical rain
              gauge in every street. Always follow local authority advisories first.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-navy-base border border-navy-border space-y-1.5">
            <h3 className="text-sm font-semibold text-cool-white">Why are some features restricted?</h3>
            <p className="leading-relaxed">
              Broadcasting official alerts, approving incident reports, and running authority AI severity models are
              strictly limited to verified Government Admin accounts for public safety.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
