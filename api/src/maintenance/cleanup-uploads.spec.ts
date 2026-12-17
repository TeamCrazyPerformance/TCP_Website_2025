import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DataSource } from 'typeorm';
import { cleanupUploads } from './cleanup-uploads';

it('previews orphans, protects defaults and recent uploads, and rechecks DB references', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tcp-upload-'));
  try {
    const folder = join(root, 'profiles');
    await mkdir(folder);
    const orphan = 'a'.repeat(32);
    const used = 'b'.repeat(32);
    const restored = 'c'.repeat(32);
    const recent = 'd'.repeat(32);
    for (const file of [orphan, used, restored, 'default_profile_image.webp', recent]) {
      const path = join(folder, file);
      await writeFile(path, 'test');
      if (file !== recent) await utimes(path, new Date(1), new Date(1));
    }
    const rows = [{file: 'https://example.org/profiles/' + used + '?v=2'}];
    const query = jest.fn().mockResolvedValueOnce(rows).mockResolvedValueOnce(rows)
      .mockResolvedValueOnce([...rows, {file: restored}]);
    const db = {query} as unknown as DataSource;
    expect(await cleanupUploads(db, root)).toEqual({candidates: 2, bytes: 8, removed: 0});
    expect(await cleanupUploads(db, root, true)).toEqual({candidates: 2, bytes: 8, removed: 1});
    expect((await readdir(folder)).sort()).toEqual([used, restored, recent, 'default_profile_image.webp'].sort());
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});
