import { useEffect, useRef, useState } from 'react';
import { Palette } from 'lucide-react';
import { cycles, FAMILY_LABEL, SCENE_LABEL, setEffects, setFamily, setScene, useLook, type Family, type SceneChoice } from '../lib/appearance';

/* The look on this device: the theme, the dashboard's scene (the time of day, or one chosen) and the animations (the
   weather, the sign-in's movement; On shows them even where the device asks for less motion).
   Kept on this device only, beside the light/dark switch. */
export function LookMenu() {
  const look = useLook();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const out = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('keydown', esc);
    window.addEventListener('pointerdown', out);
    return () => { window.removeEventListener('keydown', esc); window.removeEventListener('pointerdown', out); };
  }, [open]);
  const families: Family[] = [...(look.season ? ['christmas' as const] : []), 'classic', 'gradient', 'nature', ...(look.blackAllowed ? ['black' as const] : []), ...(look.technoAllowed ? ['techno' as const] : [])];
  return (
    <div className="look" ref={box}>
      <button className="icon-btn top__look" aria-haspopup="dialog" aria-expanded={open} aria-label="Look" title="Look" onClick={() => setOpen((o) => !o)}>
        <Palette size={19} />
      </button>
      {open && (
        <div className="look__pop" role="dialog" aria-label="Look">
          <p className="look__label">Theme</p>
          <div className="chips" role="radiogroup" aria-label="Theme">
            {families.map((f) => <button key={f} type="button" role="radio" aria-checked={look.shown === f} className="chip" onClick={() => setFamily(f)}>{FAMILY_LABEL[f]}</button>)}
          </div>
          {/* Only where the welcome has four pictures to choose from. */}
          {cycles(look.shown) && (
            <>
              <p className="look__label">Scene</p>
              <div className="chips" role="radiogroup" aria-label="Scene">
                {(Object.keys(SCENE_LABEL) as SceneChoice[]).map((s) => <button key={s} type="button" role="radio" aria-checked={look.scene === s} className="chip" onClick={() => setScene(s)}>{SCENE_LABEL[s]}</button>)}
              </div>
            </>
          )}
          <p className="look__label">Animations</p>
          <div className="chips" role="radiogroup" aria-label="Animations">
            <button type="button" role="radio" aria-checked={look.effects} className="chip" onClick={() => setEffects(true)}>On</button>
            <button type="button" role="radio" aria-checked={!look.effects} className="chip" onClick={() => setEffects(false)}>Off</button>
          </div>
        </div>
      )}
    </div>
  );
}
