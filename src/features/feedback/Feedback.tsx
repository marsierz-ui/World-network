import { Info } from '../../components/Info';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { APP_SLUG } from '../../lib/app';
import type { Feedback, FeedbackStatus } from '../../lib/database.types';
import { captureArea, captureFullPage, FEEDBACK_UI_ATTR, type Area, type Shot } from './captureScreenshot';

const STATUSES: FeedbackStatus[] = ['new', 'triaged', 'approved', 'dispatched', 'done', 'wontfix'];
const BUCKET = 'feedback';
const uiAttr = { [FEEDBACK_UI_ATTR]: '' };

type Phase = 'idle' | 'selecting' | 'capturing' | 'editing';

// Sidebar entry: a note to whoever runs the app, with the page and device it
// was written on, and a picture. The sender is filled in by the database, not
// by the client.
//
// A press first dims the page and the user drags a box (mouse or finger) over
// the part the note is about; a tap takes the visible screen, Whole page takes
// everything one can scroll to. The page is captured first and the dialog opens after, so the picture never
// has the dialog in it. Everything this button shows is portalled to <body>:
// the sidebar carries view-transition-name, which makes it a stacking context,
// and a dialog left inside it is painted under <main> however high its z-index
// (the list rows and their badges showed through the dialog).
export function FeedbackButton() {
  const { pathname } = useLocation();
  const [phase, setPhase] = useState<Phase>('idle');
  const [text, setText] = useState('');
  const [shot, setShot] = useState<(Shot & { url: string; whole: boolean }) | null>(null);
  const [shotError, setShotError] = useState(false);
  const [includeShot, setIncludeShot] = useState(true);

  function replaceShot(next: Shot | null, whole = false) {
    setShot((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return next ? { ...next, whole, url: URL.createObjectURL(next.blob) } : null;
    });
  }

  function choose() {
    replaceShot(null);
    setShotError(false);
    setPhase('selecting');
  }

  /** area: part of the screen, or null for the whole page. */
  async function capture(area: Area | null) {
    setPhase('capturing');
    // Two frames: one for React to drop the dialog, one for the browser to
    // paint the page without it.
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    try {
      replaceShot(area ? await captureArea(area) : await captureFullPage(), !area);
      setShotError(false);
    } catch {
      replaceShot(null);
      setShotError(true);
    }
    setPhase('editing');
  }

  const send = useMutation({
    mutationFn: async () => {
      let screenshotPath: string | null = null;
      if (includeShot && shot) {
        const { data: u } = await supabase.auth.getUser();
        if (!u.user) throw new Error('Not signed in');
        // The bucket policy only accepts uploads under the sender's own folder.
        const path = `${u.user.id}/${crypto.randomUUID()}.jpg`;
        const { error } = await supabase.storage
          .from(BUCKET)
          .upload(path, shot.blob, { contentType: 'image/jpeg', upsert: false });
        if (error) throw error;
        screenshotPath = path;
      }
      const { error } = await supabase.from('feedback').insert({
        app: APP_SLUG,
        text: text.trim(),
        page: pathname,
        screenshot_path: screenshotPath,
        user_agent: navigator.userAgent,
        viewport: `${window.innerWidth}x${window.innerHeight}`,
      });
      if (error) throw error;
    },
    onSuccess: () => setText(''),
  });

  function open() {
    send.reset();
    setIncludeShot(true);
    choose();
  }

  function close() {
    setPhase('idle');
    send.reset();
    replaceShot(null);
  }

  useEffect(() => {
    if (phase !== 'editing' && phase !== 'selecting') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // close only touches state setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  return (
    <>
      <button className="theme-btn xk-key xk-sm" onClick={open} disabled={phase === 'capturing'} {...uiAttr}>
        Feedback
      </button>
      {phase === 'selecting' &&
        createPortal(
          <AreaPicker
            onArea={(a) => void capture(a)}
            onWhole={() => void capture(null)}
            onNone={() => setPhase('editing')}
            onCancel={close}
          />,
          document.body,
        )}
      {phase === 'capturing' &&
        createPortal(
          <div className="fbk-toast" role="status" {...uiAttr}>
            Taking a picture of the page...
          </div>,
          document.body,
        )}
      {phase === 'editing' &&
        createPortal(
          <div className="picker-backdrop xk-auto" onClick={close} {...uiAttr}>
            <div
              className="merge-modal invite-modal fbk-box"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-label="Send feedback"
            >
              <strong>Send feedback</strong>
              {send.isSuccess ? (
                <>
                  <p className="muted">Thank you. It has been passed on.</p>
                  <div className="actions-row">
                    <button className="xk-key" onClick={close}>Close</button>
                  </div>
                </>
              ) : (
                <>
                  <Info>
                    Something broken, confusing or missing? The page you are on and your device
                    type are sent along{includeShot && shot ? ', with the picture below' : ''}.
                  </Info>
                  {shot && (
                    <>
                      <a
                        className="fbk-shot"
                        href={shot.url}
                        target="_blank"
                        rel="noreferrer"
                        title="Open the full picture"
                      >
                        <img src={shot.url} alt={shot.whole ? 'Screenshot of the whole page' : 'Screenshot of the chosen area'} />
                      </a>
                      <div className="fbk-row">
                        <label className="fbk-chk">
                          <input
                            type="checkbox"
                            checked={includeShot}
                            onChange={(e) => setIncludeShot(e.target.checked)}
                          />
                          {shot.whole ? 'Include this picture of the whole page' : 'Include this picture'}
                        </label>
                        <button className="xk-ghost xk-sm" onClick={choose}>
                          Choose again
                        </button>
                      </div>
                      {shot.cropped && (
                        <p className="muted fbk-note">The page is very long; the picture stops partway down.</p>
                      )}
                      {includeShot && (
                        <p className="muted fbk-note">
                          The picture can show names from your contacts. Untick it if that matters.
                        </p>
                      )}
                    </>
                  )}
                  {shotError && (
                    <p className="muted fbk-note">
                      The screenshot did not work on this page; you can still send a note.{' '}
                      <button className="link" onClick={choose}>
                        Try again
                      </button>
                    </p>
                  )}
                  {!shot && !shotError && (
                    <p className="muted fbk-note">
                      <button className="link" onClick={choose}>
                        Add a picture
                      </button>
                    </p>
                  )}
                  <textarea
                    rows={5}
                    maxLength={5000}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    autoFocus
                  />
                  <div className="actions-row">
                    <button className="xk-primary" onClick={() => send.mutate()} disabled={!text.trim() || send.isPending}>
                      {send.isPending ? 'Sending...' : 'Send'}
                    </button>
                    <button className="xk-key" onClick={close}>
                      Cancel
                    </button>
                  </div>
                  {send.isError && <div className="error">That did not go through. Try again.</div>}
                </>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

// The first step of a note: the page is dimmed and the user drags a box over
// the part they mean. touch-action none (in CSS) makes a finger drag draw the
// box instead of scrolling. A tap, or a box too small to read, takes the
// visible screen.
function AreaPicker(props: {
  onArea: (a: Area) => void;
  onWhole: () => void;
  onNone: () => void;
  onCancel: () => void;
}) {
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const [box, setBox] = useState<Area | null>(null);
  const boxRef = useRef<Area | null>(null);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  return (
    <div
      className={`fbk-sel${box ? ' drawing' : ''}`}
      {...uiAttr}
      onPointerDown={(e) => {
        if (e.button > 0) return;
        start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
        boxRef.current = null;
        setBox(null);
        e.currentTarget.setPointerCapture(e.pointerId);
        e.preventDefault();
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s || e.pointerId !== s.id) return;
        const w = Math.abs(e.clientX - s.x);
        const h = Math.abs(e.clientY - s.y);
        if (!boxRef.current && w < 6 && h < 6) return; // still a tap
        const next = { x: Math.min(s.x, e.clientX), y: Math.min(s.y, e.clientY), w, h };
        boxRef.current = next;
        setBox(next);
      }}
      onPointerUp={(e) => {
        const s = start.current;
        if (!s || e.pointerId !== s.id) return;
        start.current = null;
        const b = boxRef.current;
        const doc = document.documentElement;
        props.onArea(
          b && b.w >= 12 && b.h >= 12 ? b : { x: 0, y: 0, w: doc.clientWidth, h: doc.clientHeight || window.innerHeight },
        );
      }}
      onPointerCancel={() => {
        start.current = null;
        boxRef.current = null;
        setBox(null);
      }}
    >
      {box && (
        <div className="fbk-sel-rect" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />
      )}
      <div className="fbk-sel-hint" role="dialog" aria-label="Choose what the picture shows" onPointerDown={stop} onPointerUp={stop}>
        <span>Drag over the part you mean, or tap for the whole screen.</span>
        <button className="xk-primary" onClick={props.onWhole}>
          Whole page
        </button>
        <button className="xk-key" onClick={props.onNone}>No picture</button>
        <button className="xk-key" onClick={props.onCancel}>Cancel</button>
      </div>
    </div>
  );
}

// Admins only (RLS returns other people's rows to nobody else): feedback from
// every app in the project, newest first.
export function FeedbackInbox() {
  const qc = useQueryClient();
  const { data: rows = [] } = useQuery({
    queryKey: ['feedback'],
    queryFn: async (): Promise<Feedback[]> => {
      const { data, error } = await supabase
        .from('feedback')
        .select('id,app,sender_email,text,page,screenshot_path,status,created_at')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return data as Feedback[];
    },
  });
  const setStatus = useMutation({
    mutationFn: async ({ id, status }: { id: number; status: FeedbackStatus }) => {
      const { error } = await supabase.from('feedback').update({ status }).eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['feedback'] }),
  });

  if (rows.length === 0) return <div className="connection-card muted">No feedback yet.</div>;
  return (
    <div className="connection-card people-list" data-private>
      {rows.map((f) => (
        <div key={f.id} className="notice">
          <div className="muted">
            {f.app} · {f.page ?? '-'} · {f.sender_email ?? 'unknown'} ·{' '}
            {new Date(f.created_at).toLocaleDateString()}
          </div>
          <div className="notice-text">{f.text}</div>
          {f.screenshot_path && <ScreenshotLink path={f.screenshot_path} />}
          <select
            className="sort-select"
            value={f.status}
            onChange={(e) => setStatus.mutate({ id: f.id, status: e.target.value as FeedbackStatus })}
          >
            {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
      ))}
    </div>
  );
}

// Screenshots sit in a private bucket; an admin reads them through a link that
// stops working after an hour.
function ScreenshotLink({ path }: { path: string }) {
  const { data: url } = useQuery({
    queryKey: ['feedback-shot', path],
    queryFn: async () => {
      const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 60 * 60);
      if (error) throw error;
      return data.signedUrl;
    },
    staleTime: 50 * 60 * 1000,
  });
  if (!url) return null;
  return (
    <a className="fbk-shot fbk-shot-admin" href={url} target="_blank" rel="noreferrer" title="Open the full picture">
      <img src={url} alt="Screenshot sent with this feedback" loading="lazy" />
    </a>
  );
}
