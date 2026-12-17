import { BadRequestException, CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { diskStorage } from 'multer';
import { catchError } from 'rxjs';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';

const imageTypes = new Map([
  ['image/jpeg', 'jpg'], ['image/jpg', 'jpg'], ['image/png', 'png'],
  ['image/gif', 'gif'], ['image/webp', 'webp'],
]);

export function imageUpload(folder: 'profiles' | 'teams', destination = './uploads/' + folder): MulterOptions {
  return {
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => {
      if (!imageTypes.has(file.mimetype)) {
        return cb(new BadRequestException('지원하지 않는 이미지 형식입니다.'), false);
      }
      cb(null, true);
    },
    storage: diskStorage({
      destination,
      filename: (_req, file, cb) => {
        const prefix = folder === 'teams' ? 'team-' : '';
        cb(null, prefix + randomUUID() + '.' + imageTypes.get(file.mimetype));
      },
    }),
  };
}

export async function removeUpload(filePath: string) {
  try {
    await unlink(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') Logger.warn('Upload cleanup failed: ' + error.code, 'Uploads');
  }
}

// Run inside FileInterceptor, covering parameter pipes and DB failures after Multer succeeds.
@Injectable()
export class CleanupFailedUpload implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const file = context.switchToHttp().getRequest().file as Express.Multer.File | undefined;
    return next.handle().pipe(catchError(async (error) => {
      if (file?.path) await removeUpload(file.path);
      throw error;
    }));
  }
}
