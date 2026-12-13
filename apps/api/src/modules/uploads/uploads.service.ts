import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';
import sharp, { type Metadata } from 'sharp';
import type { RequestMeta } from '../../common/auth/auth-user.interface';
import { AuditService } from '../audit/audit.service';
import {
  ALLOWED_UPLOAD_TYPES,
  IMAGE_QUALITY,
  MAX_IMAGE_DIMENSION,
  resolveUploadsDir,
  type AllowedUploadType,
} from './uploads.constants';

export interface StoredUpload {
  id: string;
  url: string;
  path: string;
  name: string;
  mimeType: string;
  size: number;
  width?: number;
  height?: number;
  createdAt: string;
}

interface ProcessedFile {
  buffer: Buffer;
  mimeType: string;
  extension: string;
  width?: number;
  height?: number;
}

@Injectable()
export class UploadsService {
  private readonly logger = new Logger(UploadsService.name);
  private readonly rootDir: string;
  private readonly maxBytes: number;
  private readonly publicBaseUrl: string;

  constructor(
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {
    this.rootDir = resolveUploadsDir(this.config.get<string>('UPLOADS_DIR'));
    const maxMb = Number(this.config.get<string>('MAX_UPLOAD_MB', '15'));
    this.maxBytes = Math.max(1, Number.isFinite(maxMb) ? maxMb : 15) * 1024 * 1024;
    const apiUrl = (this.config.get<string>('API_PUBLIC_URL', '') || '').replace(/\/+$/, '');
    const port = this.config.get<string>('API_PORT', '4000');
    this.publicBaseUrl = apiUrl || `http://localhost:${port}`;
  }

  get directory(): string {
    return this.rootDir;
  }

  get maxFileBytes(): number {
    return this.maxBytes;
  }

  async save(
    file: Express.Multer.File | undefined,
    actorId: string,
    meta: RequestMeta,
  ): Promise<StoredUpload> {
    if (!file || !file.buffer?.length) {
      throw new BadRequestException('Файл не выбран');
    }
    if (file.size > this.maxBytes) {
      throw new BadRequestException(
        `Файл слишком большой. Максимальный размер — ${Math.round(this.maxBytes / 1024 / 1024)} МБ.`,
      );
    }

    const originalName = this.safeOriginalName(file.originalname);
    const extension = extname(originalName).toLowerCase();
    const mime = (file.mimetype || '').toLowerCase().split(';')[0]?.trim() || '';
    const allowed = ALLOWED_UPLOAD_TYPES.find(
      (type) => type.mimeType === mime && type.extensions.includes(extension),
    );

    if (!allowed) {
      throw new BadRequestException(
        'Неподдерживаемый тип файла. Разрешены изображения (JPG, PNG, WEBP, GIF), документы (PDF, DOC, DOCX, XLS, XLSX), аудио (MP3, OGG, M4A, WAV) и видео MP4.',
      );
    }

    const processed = await this.process(file.buffer, allowed, originalName);

    const now = new Date();
    const subDir = join(String(now.getUTCFullYear()), String(now.getUTCMonth() + 1).padStart(2, '0'));
    const baseName = randomUUID();
    const fileName = `${baseName}${processed.extension}`;
    const absoluteDir = join(this.rootDir, subDir);
    const absolutePath = join(absoluteDir, fileName);
    const relativePath = `${subDir.split(sep).join('/')}/${fileName}`;

    await mkdir(absoluteDir, { recursive: true });
    await writeFile(absolutePath, processed.buffer, { flag: 'wx', mode: 0o640 });

    const result: StoredUpload = {
      id: baseName,
      url: `${this.publicBaseUrl}/uploads/${relativePath}`,
      path: `/uploads/${relativePath}`,
      name: originalName,
      mimeType: processed.mimeType,
      size: processed.buffer.length,
      width: processed.width,
      height: processed.height,
      createdAt: now.toISOString(),
    };

    await this.audit.log({
      type: 'UPLOAD_CREATED',
      entity: 'Upload',
      entityId: result.id,
      actorId,
      message: `Загружен файл ${originalName}`,
      meta: {
        mimeType: result.mimeType,
        size: result.size,
        path: result.path,
      },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return result;
  }

  /** Best-effort deletion, used by callers that need to roll back a failed operation. */
  async removeByPath(publicPath: string): Promise<void> {
    const normalized = publicPath.replace(/^\/uploads\//, '');
    if (!normalized || normalized.includes('..')) return;
    const absolute = join(this.rootDir, normalized);
    const relativeToRoot = relative(this.rootDir, absolute);
    if (relativeToRoot.startsWith('..') || relativeToRoot.includes(`..${sep}`)) return;
    try {
      await unlink(absolute);
    } catch (error) {
      this.logger.warn(`Не удалось удалить файл ${absolute}: ${String(error)}`);
    }
  }

  private async process(
    buffer: Buffer,
    allowed: AllowedUploadType,
    originalName: string,
  ): Promise<ProcessedFile> {
    if (allowed.kind === 'image') {
      return this.processImage(buffer, allowed, originalName);
    }

    if (!this.matchesSignature(buffer, allowed.kind)) {
      throw new BadRequestException('Содержимое файла не соответствует его расширению');
    }

    return {
      buffer,
      mimeType: allowed.mimeType,
      extension: allowed.outputExtension,
    };
  }

  private async processImage(
    buffer: Buffer,
    allowed: AllowedUploadType,
    originalName: string,
  ): Promise<ProcessedFile> {
    let metadata: Metadata;
    try {
      metadata = await sharp(buffer, { animated: false }).metadata();
    } catch {
      throw new BadRequestException('Не удалось прочитать изображение');
    }

    const expectedFormat = allowed.mimeType.replace('image/', '');
    const actualFormat = metadata.format === 'jpeg' ? 'jpeg' : metadata.format;
    if (actualFormat !== expectedFormat) {
      throw new BadRequestException('Содержимое изображения не соответствует его расширению');
    }

    if ((metadata.width ?? 0) < 1 || (metadata.height ?? 0) < 1) {
      throw new BadRequestException('Изображение повреждено');
    }
    if ((metadata.width ?? 0) > 12000 || (metadata.height ?? 0) > 12000) {
      throw new BadRequestException('Слишком большое разрешение изображения');
    }

    // Animated GIFs are kept as-is: re-encoding would drop frames.
    if (metadata.format === 'gif' && (metadata.pages ?? 1) > 1) {
      return {
        buffer,
        mimeType: allowed.mimeType,
        extension: '.gif',
        width: metadata.width,
        height: metadata.height,
      };
    }

    let pipeline = sharp(buffer, { animated: false })
      .rotate()
      .resize({
        width: MAX_IMAGE_DIMENSION,
        height: MAX_IMAGE_DIMENSION,
        fit: 'inside',
        withoutEnlargement: true,
      });

    switch (expectedFormat) {
      case 'jpeg':
        pipeline = pipeline.jpeg({ quality: IMAGE_QUALITY, mozjpeg: true });
        break;
      case 'png':
        pipeline = pipeline.png({ compressionLevel: 9 });
        break;
      case 'webp':
        pipeline = pipeline.webp({ quality: IMAGE_QUALITY });
        break;
      case 'gif':
        pipeline = pipeline.gif();
        break;
      default:
        throw new BadRequestException('Формат изображения не поддерживается');
    }

    const output = await pipeline.toBuffer({ resolveWithObject: true });

    return {
      buffer: output.data,
      mimeType: allowed.mimeType,
      extension: allowed.outputExtension,
      width: output.info.width,
      height: output.info.height,
    };
  }

  private matchesSignature(buffer: Buffer, kind: AllowedUploadType['kind']): boolean {
    switch (kind) {
      case 'pdf':
        return buffer.subarray(0, 5).toString('latin1') === '%PDF-';
      case 'zip':
        return buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
      case 'ole':
        return (
          buffer[0] === 0xd0 &&
          buffer[1] === 0xcf &&
          buffer[2] === 0x11 &&
          buffer[3] === 0xe0 &&
          buffer[4] === 0xa1 &&
          buffer[5] === 0xb1 &&
          buffer[6] === 0x1a &&
          buffer[7] === 0xe1
        );
      case 'audio':
        return (
          buffer.subarray(0, 3).toString('latin1') === 'ID3' ||
          (buffer[0] === 0xff && (buffer[1] ?? 0) >= 0xe0) ||
          buffer.subarray(0, 4).toString('latin1') === 'OggS' ||
          buffer.subarray(0, 4).toString('latin1') === 'RIFF' ||
          buffer.subarray(4, 8).toString('latin1') === 'ftyp' ||
          // EBML / WebM
          (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3)
        );
      case 'video':
        return (
          buffer.subarray(4, 8).toString('latin1') === 'ftyp' ||
          (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3)
        );
      default:
        return false;
    }
  }

  private safeOriginalName(value: string | undefined): string {
    const fallback = 'file';
    const name = (value ?? '').replace(/\\/g, '/').split('/').pop() ?? fallback;
    const cleaned = name.replace(/[\u0000-\u001f<>:"/\\|?*]/g, '').trim();
    return (cleaned || fallback).slice(0, 180);
  }
}
