import type { ProcessInfo } from '../../shared/types';
import { ProcessRow } from '../components/ProcessRow';
import { UiIcon } from '../uiIcons';

export interface ProcessSort {
  key: 'pid' | 'name' | 'cpu' | 'memory';
  dir: 'asc' | 'desc';
}

/** İşlem listesi sekmesi: arama, sıralama ve yenileme. */
export function ProcessesTab({
  processes,
  visible,
  query,
  onQueryChange,
  loading,
  onRefresh,
  sort,
  onToggleSort,
  t,
}: {
  processes: ProcessInfo[];
  visible: ProcessInfo[];
  query: string;
  onQueryChange: (value: string) => void;
  loading: boolean;
  onRefresh: () => void;
  sort: ProcessSort;
  onToggleSort: (key: ProcessSort['key']) => void;
  t: (text: string) => string;
}) {
  const sortMark = (key: ProcessSort['key']) => (sort.key === key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : '');
  const ariaSort = (key: ProcessSort['key']): 'ascending' | 'descending' | 'none' =>
    sort.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none';
  const columns: Array<[ProcessSort['key'], string]> = [
    ['pid', 'PID'],
    ['name', 'İşlem'],
    ['cpu', 'CPU'],
    ['memory', 'Bellek'],
  ];

  return (
    <section className="page">
      <div className="toolbar">
        <div>
          <h2>
            <UiIcon icon="Activity" />
            {t('İşlem Yöneticisi')}
          </h2>
          <p className="muted">{t('Çalışan işlemleri listeler. Yüksek CPU veya bellek kullanan işlemleri görebilirsiniz.')}</p>
        </div>
        <div className="toolbar-actions">
          <input
            className="search"
            placeholder={t('İşlem, komut satırı veya kullanıcı ara…')}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
          />
          <span className="badge">{visible.length === processes.length ? processes.length : `${visible.length}/${processes.length}`}</span>
          <button className="btn" disabled={loading} onClick={onRefresh}>
            <UiIcon label="Yenile" />
            {t('Yenile')}
          </button>
        </div>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {columns.map(([key, label]) => (
                <th key={key} aria-sort={ariaSort(key)}>
                  <button type="button" className={`th-sort ${sort.key === key ? 'active' : ''}`} onClick={() => onToggleSort(key)}>
                    {t(label)}
                    {sortMark(key)}
                  </button>
                </th>
              ))}
              <th>{t('Komut Satırı')}</th>
              <th>{t('Kullanıcı')}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((proc) => (
              <ProcessRow key={proc.pid} proc={proc} />
            ))}
            {!visible.length && !loading && (
              <tr>
                <td colSpan={6} className="empty">
                  {t(processes.length ? 'Filtreye uyan işlem yok.' : 'İşlem bulunamadı.')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {loading && <p className="muted">{t('İşlemler yükleniyor…')}</p>}
    </section>
  );
}
