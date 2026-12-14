import { shareImage } from './share';

/**
 * Photo mode result: the snapshot with a caption strip (area, date and the game's name), shown
 * full screen with Share / Save and Close. Built on a canvas, so nothing typed by players
 * becomes markup.
 */
export async function showPhoto(shot: HTMLCanvasElement, caption: string): Promise<void> {
  const strip = Math.round(Math.max(36, shot.height * 0.07));
  const canvas = document.createElement('canvas');
  canvas.width = shot.width;
  canvas.height = shot.height + strip;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.drawImage(shot, 0, 0);
  ctx.fillStyle = '#1b2a44';
  ctx.fillRect(0, shot.height, canvas.width, strip);
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold ${String(Math.round(strip * 0.42))}px 'Segoe UI', system-ui, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.fillText(caption, strip * 0.4, shot.height + strip / 2);
  ctx.fillStyle = '#f5c33b';
  ctx.textAlign = 'right';
  ctx.fillText('LifeSim', canvas.width - strip * 0.4, shot.height + strip / 2);
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/png');
  });
  if (!blob) return;

  const url = URL.createObjectURL(blob);
  const overlay = document.createElement('div');
  overlay.className = 'ls-photo';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', 'Photo');
  const img = document.createElement('img');
  img.className = 'ls-photo__img';
  img.src = url;
  img.alt = caption;
  const actions = document.createElement('div');
  actions.className = 'ls-photo__actions';
  const share = document.createElement('button');
  share.type = 'button';
  share.className = 'ls-btn';
  share.textContent = 'Share / Save';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'ls-btn ls-btn--grey';
  close.textContent = 'Close';
  actions.append(share, close);
  overlay.append(img, actions);
  document.body.append(overlay);

  const done = () => {
    overlay.remove();
    URL.revokeObjectURL(url);
    window.removeEventListener('keydown', onKey, true);
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      done();
    }
  };
  window.addEventListener('keydown', onKey, true);
  share.addEventListener('click', () => {
    const name = `lifesim-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
    void shareImage(blob, name, `${caption} — come play with me!`);
  });
  close.addEventListener('click', done);
  close.focus();
}
