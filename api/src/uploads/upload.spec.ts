import { BadRequestException, Controller, INestApplication, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor, MulterModule } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request = require('supertest');
import { CleanupFailedUpload, imageUpload } from './upload';

@Controller()
class FailingUpload {
  @Post()
  @UseInterceptors(FileInterceptor('file'), CleanupFailedUpload)
  upload(@UploadedFile() file: Express.Multer.File) {
    throw new BadRequestException('Failed after writing ' + file.size);
  }
}

describe('failed uploads', () => {
  let app: INestApplication;
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'tcp-multer-'));
    const options = imageUpload('profiles', dir);
    const module = await Test.createTestingModule({
      imports: [MulterModule.register(options)],
      controllers: [FailingUpload],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  it.each([
    ['text/plain', 12, 400],
    ['image/png', 5242881, 413],
    ['image/jpeg', 128, 400],
  ] as const)('removes rejected %s files', async (contentType, size, status) => {
    const res = await request(app.getHttpServer()).post('/')
      .attach('file', Buffer.alloc(size), { filename: 'test.jpg', contentType });
    expect(res.status).toBe(status);
    if (size === 128) expect(res.body.message).toContain('Failed after writing 128');
    expect(await readdir(dir)).toHaveLength(0);
  });
});
