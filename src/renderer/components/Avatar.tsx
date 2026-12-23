import { memo, useState } from 'react';

/** Uygulama ikonu; görsel yüklenemezse adın ilk harfine düşer. */
export const Avatar = memo(function Avatar({ name, src, color = '#2c2c31' }: { name: string; src?: string; color?: string }) {
  const [failed, setFailed] = useState(false);
  if (src && !failed) {
    return <img className="avatar" src={src} alt="" onError={() => setFailed(true)} />;
  }
  return (
    <div className="avatar avatar-letter" style={{ background: color }}>
      {name.trim().charAt(0).toLocaleUpperCase('tr-TR')}
    </div>
  );
});
