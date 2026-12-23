import { memo } from 'react';
import type { ProcessInfo } from '../../shared/types';
import { sizeText } from '../lib/format';

/** İşlem satırı: liste değişmediğinde ilgisiz durum güncellemelerinde yeniden çizilmez. */
export const ProcessRow = memo(function ProcessRow({ proc }: { proc: ProcessInfo }) {
  return (
    <tr>
      <td className="mono">{proc.pid}</td>
      <td>{proc.name}</td>
      <td className="mono">{proc.cpu.toFixed(1)}%</td>
      <td className="mono">{sizeText(proc.memory)}</td>
      <td className="mono small" title={proc.commandLine}>
        {proc.commandLine.length > 60 ? proc.commandLine.slice(0, 60) + '…' : proc.commandLine}
      </td>
      <td className="mono small">{proc.userName}</td>
    </tr>
  );
});
