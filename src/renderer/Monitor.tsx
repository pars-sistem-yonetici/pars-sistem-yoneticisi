import { useEffect, useState } from 'react';
import { translate } from '../shared/i18n';
import type { Language, SystemSnapshot } from '../shared/types';

const api = window.api;
const HISTORY = 48;
const SAMPLE_MS = 5000;

function Bars({ values, tone }: { values: number[]; tone: string }) {
  return (
    <span className="monitor-bars" aria-hidden="true">
      {values.map((value, index) => (
        <i key={index} style={{ height: `${Math.max(4, Math.min(100, value))}%`, background: tone }} />
      ))}
    </span>
  );
}

/** Ayrı, her zaman üstte kalan küçük pencerede canlı sistem ölçümleri. */
export default function Monitor() {
  const [lang, setLang] = useState<Language>('tr');
  const [snapshot, setSnapshot] = useState<SystemSnapshot | null>(null);
  const [cpu, setCpu] = useState<number[]>([]);
  const [ram, setRam] = useState<number[]>([]);
  const [disk, setDisk] = useState<number[]>([]);
  const t = (text: string) => translate(text, lang);

  useEffect(() => {
    void api
      .getSettings()
      .then((settings) => setLang(settings.language))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    let alive = true;
    let busy = false;
    const sample = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const next = await api.systemSnapshot();
        if (!alive) return;
        setSnapshot(next);
        setCpu((prev) => [...prev, next.cpuPercent].slice(-HISTORY));
        setRam((prev) => [...prev, next.memoryPercent].slice(-HISTORY));
        setDisk((prev) => [...prev, next.diskPercent].slice(-HISTORY));
      } catch {
        // Ölçüm alınamazsa son değerler korunur.
      } finally {
        busy = false;
      }
    };
    void sample();
    const timer = window.setInterval(sample, SAMPLE_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  const rows = [
    { label: t('CPU'), values: cpu, value: snapshot?.cpuPercent, tone: 'var(--meter-cpu)' },
    { label: t('RAM'), values: ram, value: snapshot?.memoryPercent, tone: 'var(--meter-ram)' },
    { label: t('Disk'), values: disk, value: snapshot?.diskPercent, tone: 'var(--meter-disk)' },
  ];

  return (
    <div className="monitor-app">
      <header className="monitor-head">
        <span className="monitor-title">{t('Sistem izleyici')}</span>
        <button className="monitor-close" aria-label={t('Kapat')} onClick={() => window.close()}>
          ×
        </button>
      </header>
      <div className="monitor-grid">
        {rows.map((row) => (
          <div className="monitor-row" key={row.label}>
            <span className="monitor-label">{row.label}</span>
            <Bars values={row.values} tone={row.tone} />
            <b className="monitor-value">{row.value === undefined ? '—' : `${row.value.toFixed(0)}%`}</b>
          </div>
        ))}
      </div>
      <footer className="monitor-foot">
        <span>{snapshot ? `${(snapshot.memoryAvailable / 1024 ** 3).toFixed(1)} GB ${t('boş RAM')}` : t('Veri bekleniyor…')}</span>
        <span>{snapshot?.diskPath || ''}</span>
      </footer>
    </div>
  );
}
