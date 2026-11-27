import { useLook } from '../lib/appearance';
import { loginPicture } from '../lib/loginPicture';

/* The Christmas sign-in's quiet movement (the owner, 16 November 2026: "smoke coming out of the chimney of the house, the
   lamp lighting shimmering and the stars glimmering … without making it too busy or the movements unnatural").
   A layer laid exactly over the picture (the same fit as its background, whatever the screen), so each effect stays on
   the feature it belongs to. Only soft fades and slow drifts: no flashing, nothing moves across the card. Decoration:
   it takes no clicks, stops with reduced motion and when the device's weather effects are off, costs nothing but
   opacity and position (the graphics card does them). The positions are in the picture's own pixels (1672 × 941). */
const W = 1672;
const H = 941;
const at = (x: number, y: number, i = 0, base = 4, spread = 4.2) =>
  ({ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%`, ['--d' as string]: `${(base + ((i * 37) % 41) / 41 * spread).toFixed(2)}s`, ['--s' as string]: `${(-(((i * 53) % 71) / 71) * (base + spread)).toFixed(2)}s` }) as React.CSSProperties;

/* The night picture: the stars that are painted in it, the chimney of the cabin, the lantern's candle, the windows. */
const STARS: [number, number][] = [[649, 133], [679, 15], [722, 107], [750, 39], [838, 8], [995, 153], [1094, 42], [1168, 41], [1251, 80], [1286, 138], [1241, 214], [222, 327], [294, 352], [1338, 301], [1518, 302], [1496, 376], [1604, 286]];
const WINDOWS: [number, number][] = [[1432, 603], [1413, 634], [1452, 632], [1487, 633], [1516, 631]];
const FAR_HOUSES: [number, number][] = [[940, 725], [1110, 702]];
const FAIRY_DARK: [number, number][] = [[100, 48], [153, 124], [1551, 76], [1540, 126]];
/* The day picture: the lights in the trees and the glints. */
const FAIRY_LIGHT: [number, number][] = [[250, 83], [378, 30], [545, 28], [637, 22], [1545, 352], [1500, 470], [1610, 590], [1412, 566], [1560, 215], [1445, 740], [1585, 758]];
const GLINTS: [number, number][] = [[520, 905], [178, 913], [850, 825], [1330, 790]];

/* The four pictures of the sign-in after Christmas (src/lib/loginPicture.ts): the same kind of quiet movement, each on what is
   in its own picture. */
const LAKE_GLINTS: [number, number][] = [[330, 540], [590, 600], [160, 650], [900, 545], [1250, 620], [1420, 545], [700, 705], [1000, 765], [380, 790], [1180, 725], [70, 505], [620, 525], [1560, 650], [820, 830], [1480, 790]];
const OFFICE_GLINTS: [number, number][] = [[720, 560], [1000, 600], [430, 625], [860, 645], [1290, 615]];
const LEAF_BOKEH: [number, number][] = [[400, 160], [150, 120], [760, 60], [800, 190], [215, 195], [450, 330], [770, 420], [1020, 460], [380, 520], [110, 330]];
const LEAF_GLINTS: [number, number][] = [[1505, 705], [1508, 800], [1500, 832], [800, 700], [330, 760]];
const SUN_GLINTS: [number, number][] = [[1148, 455], [1155, 500], [1143, 540], [1160, 590], [1150, 640], [1135, 700], [1170, 750], [1130, 805], [1190, 842], [1150, 882], [1205, 915], [1222, 830], [1100, 560], [1200, 680]];

export function LoginFx({ scene = 'xmas' }: { scene?: 'xmas' | 'lake' | 'office' | 'leaf' | 'water' }) {
  if (scene !== 'xmas') {
    return (
      <div className="fx" aria-hidden="true">
        <div className="fx__stage">
          {scene === 'lake' && LAKE_GLINTS.map(([x, y], i) => <i key={`a${i}`} className="fx__star fx__star--glint" style={at(x, y, i, 3.8, 4)} />)}
          {scene === 'office' && (
            <>
              <i className="fx__swoosh" style={at(300, 730)} />
              <i className="fx__win" style={at(125, 347, 1, 6, 4)} />
              {OFFICE_GLINTS.map(([x, y], i) => <i key={`o${i}`} className="fx__star fx__star--glint" style={at(x, y, i, 4.4, 4)} />)}
            </>
          )}
          {scene === 'leaf' && (
            <>
              {LEAF_BOKEH.map(([x, y], i) => <i key={`b${i}`} className="fx__bokeh" style={at(x, y, i + 2, 6, 6)} />)}
              {LEAF_GLINTS.map(([x, y], i) => <i key={`g${i}`} className="fx__star fx__star--glint" style={at(x, y, i + 4, 3.6, 3)} />)}
              <i className="fx__drop" style={at(1230, 592)} />
              <i className="fx__ring" style={{ ...at(1232, 776), ['--s' as string]: '0.96s' } as React.CSSProperties} />
              <i className="fx__ring" style={{ ...at(1232, 776), ['--s' as string]: '1.34s' } as React.CSSProperties} />
            </>
          )}
          {scene === 'water' && (
            <>
              <i className="fx__sun" style={at(1150, 362)} />
              <i className="fx__mist" style={{ ...at(560, 418), ['--s' as string]: '0s' } as React.CSSProperties} />
              <i className="fx__mist fx__mist--b" style={{ ...at(1000, 424), ['--s' as string]: '-26s' } as React.CSSProperties} />
              {SUN_GLINTS.map(([x, y], i) => <i key={`w${i}`} className="fx__star fx__star--glint" style={at(x, y, i, 3.2, 3.4)} />)}
            </>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="fx" aria-hidden="true">
      <div className="fx__stage">
        <div className="fx__night">
          {STARS.map(([x, y], i) => <i key={`s${i}`} className="fx__star" style={at(x, y, i, 3.4, 4)} />)}
          <i className="fx__star fx__star--big" style={at(1047, 116, 3, 4.6, 2)} />
          <i className="fx__smoke" style={{ ...at(1475, 562), ['--s' as string]: '0s' } as React.CSSProperties} />
          <i className="fx__smoke" style={{ ...at(1475, 562), ['--s' as string]: '-3.4s' } as React.CSSProperties} />
          <i className="fx__smoke" style={{ ...at(1475, 562), ['--s' as string]: '-6.8s' } as React.CSSProperties} />
          <i className="fx__glass" style={at(142, 738)} />
          <i className="fx__flame" style={at(141, 735)} />
          {WINDOWS.map(([x, y], i) => <i key={`w${i}`} className="fx__win" style={at(x, y, i + 2, 5, 5)} />)}
          {FAR_HOUSES.map(([x, y], i) => <i key={`h${i}`} className="fx__win fx__win--far" style={at(x, y, i + 9, 6, 5)} />)}
          {FAIRY_DARK.map(([x, y], i) => <i key={`f${i}`} className="fx__lamp" style={at(x, y, i + 4, 2.6, 2)} />)}
        </div>
        <div className="fx__day">
          {FAIRY_LIGHT.map(([x, y], i) => <i key={`l${i}`} className="fx__lamp" style={at(x, y, i + 1, 2.8, 2.6)} />)}
          {GLINTS.map(([x, y], i) => <i key={`g${i}`} className="fx__star fx__star--glint" style={at(x, y, i + 6, 3.8, 3)} />)}
          <i className="fx__star fx__star--big" style={at(263, 226, 5, 4.2, 2)} />
        </div>
      </div>
    </div>
  );
}

/** The sign-in's picture: the Christmas one while Christmas shows, otherwise (Classic Water) one of the owner's four; the
    other themes keep their own. Used by the sign-in and the screens that look like it. */
export function useLoginLook(christmas: boolean): { cls: string; fx: React.ReactNode } {
  const family = useLook().shown;
  const pic = !christmas && family === 'classic' ? loginPicture() : null;
  return {
    cls: christmas ? ' is-xmas' : pic ? ` login--pic login--${pic}` : '',
    fx: christmas ? <LoginFx /> : pic ? <LoginFx scene={pic} /> : null
  };
}
