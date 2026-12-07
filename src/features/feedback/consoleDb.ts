// The xTrails console database (Supabase project ifrdhajmkcwucbclqvxd): every
// app's feedback goes there, and the console (console.xtrails.net) turns each
// note into a request. The key is the public (publishable) client key: it may
// only call submit_public_feedback and add pictures under feedback/anon/
// (feedback-loop console-db/migrations/20261207090000_feedback.sql).

const URL_ = 'https://ifrdhajmkcwucbclqvxd.supabase.co';
const KEY = 'sb_publishable_qpVsAcs0vYHKAI4lkv_58w_zP1SfxuC';
const ACCOUNT = 'dioviawozcypzzowgoyk'; // CrowdTrails sign-in project

function headers(extra: Record<string, string>): Record<string, string> {
  const h: Record<string, string> = { apikey: KEY, ...extra };
  // A legacy anon key is a JWT and also goes as the bearer; an sb_publishable_ key must not.
  if (KEY.startsWith('eyJ')) h.Authorization = `Bearer ${KEY}`;
  return h;
}

async function failText(res: Response): Promise<never> {
  const t = await res.text();
  let msg = t;
  try {
    const j = JSON.parse(t);
    msg = j.message || j.error || t;
  } catch {
    /* plain text */
  }
  throw new Error(msg || `HTTP ${res.status}`);
}

export async function sendToConsole(note: {
  app: string;
  text: string;
  page: string;
  email: string | null;
  pictures: Blob[];
}): Promise<void> {
  const paths = await Promise.all(
    note.pictures.map(async (picture) => {
      const path = `anon/${crypto.randomUUID()}.jpg`;
      const up = await fetch(`${URL_}/storage/v1/object/feedback/${path}`, {
        method: 'POST',
        headers: headers({ 'Content-Type': 'image/jpeg', 'x-upsert': 'false' }),
        body: picture,
      });
      if (!up.ok) await failText(up);
      return path;
    }),
  );
  const res = await fetch(`${URL_}/rest/v1/rpc/submit_public_feedback`, {
    method: 'POST',
    headers: headers({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      p_app: note.app,
      p_text: note.text,
      p_page: note.page.slice(0, 500),
      p_user_agent: navigator.userAgent.slice(0, 400),
      p_viewport: `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio || 1}`,
      p_screenshot_path: paths[0] ?? null,
      p_more_paths: paths.length > 1 ? paths.slice(1) : null,
      p_contact: note.email,
      p_account: note.email ? ACCOUNT : null,
    }),
  });
  if (!res.ok) await failText(res);
}

const MAX_SIDE = 2400;
const MAX_BYTES = 4.5 * 1024 * 1024;

/** A picture file the user already has, redrawn (which drops its metadata) as a JPEG under the limit. */
export async function fileToPicture(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/') || file.size > 40 * 1024 * 1024) throw new Error('not a picture');
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / bitmap.width, 14000 / bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const toBlob = (q: number) =>
    new Promise<Blob>((ok, bad) => canvas.toBlob((b) => (b ? ok(b) : bad(new Error('encode'))), 'image/jpeg', q));
  let blob = await toBlob(0.85);
  if (blob.size > MAX_BYTES) blob = await toBlob(0.6);
  if (blob.size > MAX_BYTES) throw new Error('the picture is too large');
  return blob;
}
