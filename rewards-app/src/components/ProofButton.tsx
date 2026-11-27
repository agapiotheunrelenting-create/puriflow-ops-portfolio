import { useState } from 'react';
import { Paperclip } from 'lucide-react';
import { api, messageOf } from '../lib/api';
import { Modal, Spinner } from './ui';

/** A money row's receipt or bank notification, opened again (the owner, 22 Nov: "attach the receipt … for that proof"). */
export function ProofButton({ entry }: { entry: string }) {
  const [open, setOpen] = useState(false);
  const [proof, setProof] = useState<{ dataUrl: string; type: string; addedBy: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const show = async () => {
    setOpen(true); setError(null);
    try { setProof(await api<{ dataUrl: string; type: string; addedBy: string }>('GET', `/money/${entry}/proof`)); }
    catch (e) { setError(messageOf(e)); }
  };
  /* A PDF opens in the browser's own viewer: a data address is not allowed to open there, so it goes as a file. */
  const openPdf = () => {
    if (!proof) return;
    const bytes = Uint8Array.from(atob(proof.dataUrl.split(',')[1] ?? ''), (ch) => ch.charCodeAt(0));
    window.open(URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })), '_blank', 'noopener');
  };
  return (
    <>
      <button className="btn btn--link btn--small" onClick={() => void show()}><Paperclip size={14} aria-hidden="true" /> Receipt</button>
      {open && (
        <Modal title="Receipt" onClose={() => setOpen(false)} footer={<button className="btn btn--ghost" onClick={() => setOpen(false)}>Close</button>}>
          {error ? <p className="form-error" role="alert">{error}</p> : !proof ? <Spinner /> : proof.type === 'application/pdf'
            ? <button className="btn btn--soft" onClick={openPdf}>Open the PDF</button>
            : <img className="proof-image" src={proof.dataUrl} alt="The receipt" />}
          {proof && <p className="quiet">Attached by {proof.addedBy}</p>}
        </Modal>
      )}
    </>
  );
}
