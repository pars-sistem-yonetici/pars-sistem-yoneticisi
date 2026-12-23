export type MeterIconKind = 'cpu' | 'ram' | 'disk';

function MeterIcon({ kind }: { kind: MeterIconKind }) {
  if (kind === 'cpu') {
    return (
      <>
        <rect x="7" y="7" width="10" height="10" rx="2" />
        <rect x="10" y="10" width="4" height="4" rx="1" />
        <path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" />
      </>
    );
  }
  if (kind === 'ram') {
    return (
      <>
        <rect x="3" y="6" width="18" height="12" rx="2" />
        <path d="M7 10v4M11 10v4M15 10v4M19 10v4M7 18v2M17 18v2" />
      </>
    );
  }
  return (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="12" cy="12" r="1" />
      <path d="M16 8h.01" />
    </>
  );
}

/** Ölçüm kartı: ikon, değer ve segmentli doluluk çubuğu. */
export function Meter({
  label,
  value,
  text,
  tone,
  icon,
}: {
  label: string;
  value: number;
  text: string;
  tone: string;
  icon: MeterIconKind;
}) {
  return (
    <div className="card meter-card">
      <div className="card-top meter-top">
        <span className="meter-label-wrap">
          <span className="meter-icon-box" style={{ color: tone }}>
            <svg
              className="meter-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <MeterIcon kind={icon} />
            </svg>
          </span>
          <span className="card-label">{label}</span>
        </span>
        <span className="card-value">{text}</span>
      </div>
      <div className="meter-track">
        <div className="meter-fill" style={{ width: `${Math.min(100, Math.max(0, value))}%`, background: tone }} />
      </div>
    </div>
  );
}
