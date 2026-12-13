/* eslint-disable no-control-regex -- these patterns exist to match control characters */
// Control chars and bidi overrides (can visually spoof text) are stripped from untrusted text.
const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
// Same, but keeps line feeds for multi-line text such as signs.
const UNSAFE_CHARS_MULTILINE =
  /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
/* eslint-enable no-control-regex */

/** Makes untrusted single-line text (OSM names, map names) safe and bounded for display. */
export function sanitizeLabel(value: string, maxLength = 80): string {
  return value.replace(UNSAFE_CHARS, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength).trim();
}

/** Like sanitizeLabel, but keeps line breaks (collapsing runs of blank lines). */
export function sanitizeMultiline(value: string, maxLength: number): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(UNSAFE_CHARS_MULTILINE, ' ')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxLength)
    .trim();
}
