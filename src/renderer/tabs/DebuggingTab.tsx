import type { ManagedPolicyFile } from '../../shared/types';
import { UiIcon } from '../uiIcons';

/** “Kuruluşunuz tarafından yönetiliyor” bildirimini düzelten .reg paketleri. */
export function DebuggingTab({
  fixes,
  onSave,
  onApply,
  t,
}: {
  fixes: ManagedPolicyFile[];
  onSave: (id: ManagedPolicyFile['id']) => void;
  onApply: (id: ManagedPolicyFile['id']) => void;
  t: (text: string) => string;
}) {
  return (
    <section className="page">
      <div className="card">
        <h2>
          <UiIcon label="Hata Ayıklama" />
          {t('Hata Ayıklama')}
        </h2>
        <p className="muted small">
          {t(
            '"Kuruluşunuz tarafından yönetiliyor" bildirimini düzelten .reg dosyaları. Dosyayı kaydedip elle içe aktarabilir veya uygulayabilirsiniz. Uygulama öncesi ilgili anahtarların .reg yedeği alınır; yedek başarısız olursa değişiklik yapılmaz.',
          )}
        </p>
      </div>
      <div className="reg-grid">
        {fixes.map((fix) => (
          <div className="card settings-card" key={fix.id}>
            <div className="card-top">
              <h2 style={{ margin: 0 }}>
                <UiIcon icon="🐛" />
                {t(fix.title)}
              </h2>
              <span className="badge">{fix.bundled ? t('Paket dosyası') : t('Üretilen içerik')}</span>
            </div>
            <p className="muted small">{t(fix.description)}</p>
            <p className="muted small reg-warning">{t(fix.warning)}</p>
            <div className="setting-row">
              <div>
                <strong>{t('Dosya')}</strong>
                <small className="mono">{fix.fileName}</small>
              </div>
              <span className="muted small">
                {fix.keys.length} {t('ilke anahtarı')}
              </span>
            </div>
            <details>
              <summary>{t('.reg içeriğini göster')}</summary>
              <pre className="reg-preview">
                <code>{fix.content}</code>
              </pre>
            </details>
            <div className="row-actions">
              <button className="btn" onClick={() => onSave(fix.id)}>
                <UiIcon label="Dosyayı kaydet" />
                {t('Dosyayı kaydet')}
              </button>
              <button className="btn btn-primary" onClick={() => onApply(fix.id)}>
                <UiIcon label="Uygula" />
                {t('Uygula')}
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
