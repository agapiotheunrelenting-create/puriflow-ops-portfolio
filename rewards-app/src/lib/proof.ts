/* A receipt or bank notification as proof of a payment (the owner, 22 Nov 2026: "attach the receipt … for that proof").
   A photo is made small on the device first (as Ops does with a proof of payment): its longer side at most 1600 px, as a
   JPEG, so a phone's 4–8 MB picture travels as a few hundred KB. A PDF goes as it is, up to about 2 MB. */
const MAX_DATAURL = 2_800_000;

const asDataUrl = (f: Blob) => new Promise<string>((ok, bad) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result));
  r.onerror = () => bad(new Error('That file could not be read.'));
  r.readAsDataURL(f);
});

export async function readProof(file: File): Promise<string> {
  if (file.type === 'application/pdf') {
    const d = await asDataUrl(file);
    if (d.length > MAX_DATAURL) throw new Error('That PDF is too large: up to about 2 MB.');
    return d;
  }
  if (!/^image\//.test(file.type)) throw new Error('Attach a photo or a PDF.');
  /* Read as a data: address, which the site's security policy allows for pictures (a blob: one is refused). */
  const src = await asDataUrl(file);
  const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('That photo could not be read.')); i.src = src; });
  const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  for (const q of [0.82, 0.7, 0.55]) {
    const d = canvas.toDataURL('image/jpeg', q);
    if (d.length <= MAX_DATAURL) return d;
  }
  throw new Error('That photo is too large.');
}
