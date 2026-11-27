import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { reloadApp } from '../lib/device';
import { unsaved } from '../lib/draft';

/* A new release, made prominent (the owner, 23 November 2026: "when new changes release make it prominent for the
   admin to reload"): a strong bar under the top bar that stays on screen, one button. A refill on screen and not yet
   recorded is never thrown away by it: the person records or closes it first. */
export function safeReload(): string | null {
  if (unsaved()) return 'Record or close the refill on screen first.';
  void reloadApp();
  return null;
}

export function UpdateBar() {
  const [held, setHeld] = useState<string | null>(null);
  return (
    <div className="update" role="status">
      <RefreshCw size={20} aria-hidden="true" className="update__icon" />
      <strong className="update__text">New version ready</strong>
      {held && <span className="update__held" role="alert">{held}</span>}
      <button className="btn update__btn" onClick={() => setHeld(safeReload())}>Reload now</button>
    </div>
  );
}
