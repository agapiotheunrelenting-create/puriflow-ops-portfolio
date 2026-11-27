/* A passkey answer for the server (the owner, 16 Nov 2026: a Senior Manager confirms with their Ops passkey). The options
   come from Ops as JSON; the browser asks the device (on a till, "use a phone": the QR code the phone scans); the answer
   goes back as JSON. The passkey's home is the Ops site: the browser allows its use here because Ops names this site in
   /.well-known/webauthn (related origins). Nothing of the passkey is kept here. */

const fromB64u = (s: string) => {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const toB64u = (buf: ArrayBuffer) => {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export const canUsePasskey = () => typeof window !== 'undefined' && !!window.PublicKeyCredential && !!navigator.credentials?.get;

interface Options { challenge: string; rpId?: string; timeout?: number; userVerification?: UserVerificationRequirement; allowCredentials?: { id: string; type?: string; transports?: AuthenticatorTransport[] }[] }

export async function askPasskey(options: Options) {
  const publicKey: PublicKeyCredentialRequestOptions = {
    challenge: fromB64u(options.challenge),
    rpId: options.rpId,
    timeout: options.timeout,
    userVerification: options.userVerification ?? 'required',
    allowCredentials: (options.allowCredentials ?? []).map((c) => ({ type: 'public-key' as const, id: fromB64u(c.id), transports: c.transports }))
  };
  const cred = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential | null;
  if (!cred) throw new DOMException('Not confirmed.', 'NotAllowedError');
  const r = cred.response as AuthenticatorAssertionResponse;
  return {
    id: cred.id,
    rawId: toB64u(cred.rawId),
    type: cred.type,
    clientExtensionResults: cred.getClientExtensionResults?.() ?? {},
    authenticatorAttachment: (cred as PublicKeyCredential & { authenticatorAttachment?: string | null }).authenticatorAttachment ?? undefined,
    response: {
      clientDataJSON: toB64u(r.clientDataJSON),
      authenticatorData: toB64u(r.authenticatorData),
      signature: toB64u(r.signature),
      ...(r.userHandle ? { userHandle: toB64u(r.userHandle) } : {})
    }
  };
}
