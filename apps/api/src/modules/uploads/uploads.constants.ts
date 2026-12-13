import { isAbsolute, join, resolve } from 'node:path';

/**
 * Absolute uploads directory.
 *
 * Relative `UPLOADS_DIR` values are resolved against the repository root, not
 * the process cwd, so `npm run dev -w @kadamedu/api` and the compiled app in
 * `apps/api/dist` use the same directory.
 */
export function resolveUploadsDir(configured?: string): string {
  const value = (configured ?? '').trim() || './uploads';
  if (isAbsolute(value)) return value;
  const repoRoot = join(__dirname, '../../../..');
  return resolve(repoRoot, value);
}

export interface AllowedUploadType {
  /** Canonical MIME type stored in the database. */
  mimeType: string;
  /** File extensions accepted for this MIME type. */
  extensions: string[];
  /** How the file is validated after the upload. */
  kind: 'image' | 'pdf' | 'zip' | 'ole' | 'audio' | 'video';
  /** Extension used when the file is written to disk. */
  outputExtension: string;
}

export const ALLOWED_UPLOAD_TYPES: AllowedUploadType[] = [
  { mimeType: 'image/jpeg', extensions: ['.jpg', '.jpeg'], kind: 'image', outputExtension: '.jpg' },
  { mimeType: 'image/png', extensions: ['.png'], kind: 'image', outputExtension: '.png' },
  { mimeType: 'image/webp', extensions: ['.webp'], kind: 'image', outputExtension: '.webp' },
  { mimeType: 'image/gif', extensions: ['.gif'], kind: 'image', outputExtension: '.gif' },
  { mimeType: 'application/pdf', extensions: ['.pdf'], kind: 'pdf', outputExtension: '.pdf' },
  {
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    extensions: ['.docx'],
    kind: 'zip',
    outputExtension: '.docx',
  },
  {
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    extensions: ['.xlsx'],
    kind: 'zip',
    outputExtension: '.xlsx',
  },
  {
    mimeType: 'application/msword',
    extensions: ['.doc'],
    kind: 'ole',
    outputExtension: '.doc',
  },
  {
    mimeType: 'application/vnd.ms-excel',
    extensions: ['.xls'],
    kind: 'ole',
    outputExtension: '.xls',
  },
  { mimeType: 'audio/mpeg', extensions: ['.mp3'], kind: 'audio', outputExtension: '.mp3' },
  { mimeType: 'audio/ogg', extensions: ['.ogg', '.oga'], kind: 'audio', outputExtension: '.ogg' },
  { mimeType: 'audio/mp4', extensions: ['.m4a'], kind: 'audio', outputExtension: '.m4a' },
  { mimeType: 'audio/wav', extensions: ['.wav'], kind: 'audio', outputExtension: '.wav' },
  { mimeType: 'audio/webm', extensions: ['.webm'], kind: 'audio', outputExtension: '.webm' },
  { mimeType: 'video/mp4', extensions: ['.mp4'], kind: 'video', outputExtension: '.mp4' },
  { mimeType: 'video/webm', extensions: ['.webm'], kind: 'video', outputExtension: '.webm' },
];

export const MAX_IMAGE_DIMENSION = 2400;
export const IMAGE_QUALITY = 88;
