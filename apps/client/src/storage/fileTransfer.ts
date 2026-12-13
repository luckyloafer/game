import { CUSTOM_MAP_LIMITS } from '@lifesim/shared';

export class FileImportError extends Error {
  override readonly name = 'FileImportError';
}

/** "My Town!" → "my-town.json" (never trusts the name as a path). */
export function mapFileName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${slug || 'map'}.json`;
}

/** Saves JSON to the user's downloads folder. */
export function downloadJson(fileName: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  // Revoke after the browser has started the download.
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);
}

/**
 * Lets the user pick a map file. Resolves null if they cancel. The content is size-capped and
 * parsed as JSON only — callers must still validate it as a map.
 */
export function pickJsonFile(): Promise<{ name: string; json: unknown } | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,.tmj,application/json';
    input.addEventListener('cancel', () => {
      resolve(null);
    });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      if (file.size > CUSTOM_MAP_LIMITS.MAX_FILE_BYTES) {
        const mb = Math.round(CUSTOM_MAP_LIMITS.MAX_FILE_BYTES / 1024 / 1024);
        reject(new FileImportError(`That file is too large (max ${mb} MB).`));
        return;
      }
      file
        .text()
        .then((text) => {
          try {
            resolve({ name: file.name, json: JSON.parse(text) as unknown });
          } catch {
            reject(new FileImportError('That file is not valid JSON.'));
          }
        })
        .catch(() => {
          reject(new FileImportError('Could not read that file.'));
        });
    });
    input.click();
  });
}
