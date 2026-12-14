/**
 * Sharing: invite links and photos go out through the phone's share sheet when there is one
 * (WhatsApp, Instagram…), or a WhatsApp / clipboard fallback on desktops.
 */

/** A link that opens the game in this area (and private room), next to `near`. */
export function inviteLink(areaId: string, room: string | null, near: string): string {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('area', areaId);
  if (room) url.searchParams.set('room', room);
  url.searchParams.set('near', near);
  return url.toString();
}

/** Reads and forgets the invite parts of the page URL (`near` is used once, on joining). */
export function takeInviteParams(): { room: string | null; near: string | null } {
  const params = new URLSearchParams(window.location.search);
  const room = params.get('room');
  const near = params.get('near');
  if (near !== null) {
    params.delete('near');
    const query = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }
  return { room, near };
}

/** Puts the current private room (or none) in the address bar, so a reload stays in it. */
export function showRoomInUrl(areaId: string, room: string | null): void {
  const params = new URLSearchParams(window.location.search);
  params.set('area', areaId);
  if (room) params.set('room', room);
  else params.delete('room');
  window.history.replaceState(null, '', `${window.location.pathname}?${params.toString()}`);
}

export type ShareOutcome = 'shared' | 'copied' | 'opened' | 'cancelled' | 'failed';

/** Shares a text and link: share sheet, else WhatsApp in a new tab and the clipboard. */
export async function shareText(title: string, text: string, url: string): Promise<ShareOutcome> {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text, url });
      return 'shared';
    } catch (error: unknown) {
      // Closing the share sheet isn't an error worth a fallback.
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
    }
  }
  let copied: boolean;
  try {
    await navigator.clipboard.writeText(`${text} ${url}`);
    copied = true;
  } catch {
    copied = false;
  }
  const whatsapp = `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`;
  const opened = window.open(whatsapp, '_blank', 'noopener,noreferrer') !== null;
  if (copied) return 'copied';
  return opened ? 'opened' : 'failed';
}

/** Shares an image (share sheet with files), or downloads it. */
export async function shareImage(
  blob: Blob,
  fileName: string,
  text: string,
): Promise<ShareOutcome> {
  const file = new File([blob], fileName, { type: blob.type });
  if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text });
      return 'shared';
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);
  return 'opened';
}
