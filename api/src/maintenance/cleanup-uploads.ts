import { lstat, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { AppDataSource } from '../data-source';
import { generated, referencedNames } from '../uploads/references';

const gracePeriod = 7 * 24 * 60 * 60 * 1000;
// Include soft-deleted rows during their restore window. Keep URL references too.
async function references(db: DataSource) {
  const rows: {file: string | null}[] = await db.query(
    'SELECT profile_image AS file FROM "user" UNION ALL ' +
    'SELECT project_image FROM team UNION ALL SELECT dir_path FROM "Resource"',
  );
  return referencedNames(rows);
}

export async function cleanupUploads(db: DataSource, root: string, apply = false) {
  const summary = { candidates: 0, bytes: 0, removed: 0 };
  const cutoff = Date.now() - gracePeriod;
  const used = await references(db);
  for (const [folder, pattern] of Object.entries(generated)) {
    const dir = join(root, folder);
    const info = await lstat(dir).catch((e) => {
      if (e.code !== 'ENOENT') throw e;
    });
    if (!info?.isDirectory()) continue;
    const batch: {name: string; ino: number; mtimeMs: number}[] = [];
    for (const name of await readdir(dir)) {
      if (!pattern.test(name) || used.has(name)) continue;
      const file = await lstat(join(dir, name));
      if (!file.isFile() || file.mtimeMs >= cutoff) continue;
      summary.candidates++;
      summary.bytes += file.size;
      if (apply) batch.push({name, ino: file.ino, mtimeMs: file.mtimeMs});
    }
    if (!batch.length) continue;
    const current = await references(db);
    for (const item of batch) {
      if (current.has(item.name)) continue;
      const path = join(dir, item.name);
      const file = await lstat(path);
      if (!file.isFile() || file.ino !== item.ino || file.mtimeMs !== item.mtimeMs) continue;
      await unlink(path);
      summary.removed++;
    }
  }
  return summary;
}

async function main() {
  const db = await AppDataSource.initialize();
  try {
    console.log(await cleanupUploads(db, join(process.cwd(), 'uploads'), process.argv[2] === '--apply'));
  } finally {
    await db.destroy();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error('Upload cleanup failed', e.code ?? e.name);
    process.exitCode = 1;
  });
}
