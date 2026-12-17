import { basename } from 'node:path';

const uuid = '[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}';
export const generated = {
  profiles: new RegExp('^(?:[a-f0-9]{32}|' + uuid + '\\.(?:jpe?g|png|gif|webp))$', 'i'),
  teams: new RegExp('^team-(?:\\d{13}-\\d+|' + uuid + ')\\.(?:jpe?g|png|gif|webp)$', 'i'),
  resources: /^\d{13}-\d+\.[a-z0-9]{1,10}$/i,
};

export function referencedNames(rows: { file: string | null }[]) {
  const files = new Set<string>();
  for (const row of rows) {
    if (!row.file) continue;
    const path = row.file.split(/[?#]/)[0].replace(/\\/g, '/');
    files.add(basename(path));
    try { files.add(basename(decodeURIComponent(path))); } catch { /* literal path */ }
  }
  return files;
}
