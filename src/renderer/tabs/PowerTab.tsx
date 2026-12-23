import type { PowerPlan } from '../../shared/types';
import { UiIcon } from '../uiIcons';

/** Güç planları sekmesi: listeleme, yenileme ve aktif planı değiştirme. */
export function PowerTab({
  plans,
  loading,
  onRefresh,
  onActivate,
  t,
}: {
  plans: PowerPlan[];
  loading: boolean;
  onRefresh: () => void;
  onActivate: (guid: string) => void;
  t: (text: string) => string;
}) {
  return (
    <section className="page">
      <div className="toolbar">
        <div>
          <h2>
            <UiIcon icon="Battery" />
            {t('Güç Planı')}
          </h2>
          <p className="muted">{t('Windows güç planlarını listeler ve aktif güç planını değiştirebilirsiniz.')}</p>
        </div>
        <div className="toolbar-actions">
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
              <th>{t('Güç Planı')}</th>
              <th>{t('GUID')}</th>
              <th>{t('Durum')}</th>
              <th>{t('İşlem')}</th>
            </tr>
          </thead>
          <tbody>
            {plans.map((plan) => (
              <tr key={plan.guid}>
                <td>{plan.name}</td>
                <td className="mono small">{plan.guid}</td>
                <td>
                  {plan.active ? (
                    <span className="badge badge-green">{t('Aktif')}</span>
                  ) : (
                    <button className="btn btn-small" onClick={() => onActivate(plan.guid)}>
                      {t('Etkinleştir')}
                    </button>
                  )}
                </td>
                <td></td>
              </tr>
            ))}
            {!plans.length && !loading && (
              <tr>
                <td colSpan={4} className="empty">
                  {t('Güç planı bulunamadı.')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {loading && <p className="muted">{t('Güç planları yükleniyor…')}</p>}
    </section>
  );
}
