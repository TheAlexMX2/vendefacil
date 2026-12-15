import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { generateRandomToken } from './crypto.js';
import type { AppEnv } from './env.js';

export const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export interface PresignResult {
  uploadUrl: string;
  tempKey: string;
  publicPreviewUrl: string;
  expiresIn: number;
  mock: boolean;
}

export class R2Storage {
  private readonly client: S3Client | null;
  private readonly bucket: string;
  private readonly publicCdnUrl: string;

  constructor(private readonly env: AppEnv) {
    this.bucket = env.R2_BUCKET_NAME;
    this.publicCdnUrl = env.R2_PUBLIC_CDN_URL.replace(/\/+$/, '');

    if (env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY) {
      this.client = new S3Client({
        region: 'auto',
        endpoint: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId: env.R2_ACCESS_KEY_ID,
          secretAccessKey: env.R2_SECRET_ACCESS_KEY,
        },
      });
    } else {
      this.client = null;
    }
  }

  isConfigured(): boolean {
    return this.client !== null;
  }

  resolvePublicUrl(key: string): string {
    return `${this.publicCdnUrl}/${key.replace(/^\/+/, '')}`;
  }

  async createPresignedUpload(params: {
    purpose: 'logo' | 'product';
    contentType: string;
    sizeBytes: number;
  }): Promise<PresignResult> {
    if (!ALLOWED_IMAGE_MIME_TYPES.has(params.contentType)) {
      throw new Error('Formato de imagen no permitido. Usa JPG, PNG o WebP.');
    }
    if (params.sizeBytes <= 0 || params.sizeBytes > MAX_UPLOAD_BYTES) {
      throw new Error('La imagen debe pesar máximo 5 MB.');
    }

    const ext =
      params.contentType === 'image/png'
        ? 'png'
        : params.contentType === 'image/webp'
          ? 'webp'
          : 'jpg';
    const tempKey = `raw/${params.purpose}/${generateRandomToken(16)}.${ext}`;
    const expiresIn = 300;

    if (!this.client) {
      return {
        uploadUrl: `mock://r2-upload/${tempKey}`,
        tempKey,
        publicPreviewUrl: this.resolvePublicUrl(tempKey),
        expiresIn,
        mock: true,
      };
    }

    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: tempKey,
      ContentType: params.contentType,
      ContentLength: params.sizeBytes,
    });
    const uploadUrl = await getSignedUrl(this.client, command, { expiresIn });

    return {
      uploadUrl,
      tempKey,
      publicPreviewUrl: this.resolvePublicUrl(tempKey),
      expiresIn,
      mock: false,
    };
  }

  async getObjectBuffer(key: string): Promise<Buffer> {
    if (!this.client) {
      throw new Error('R2 no configurado para descargar objetos');
    }
    const response = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key })
    );
    if (!response.Body) {
      throw new Error(`Objeto vacío en R2: ${key}`);
    }
    const bytes = await response.Body.transformToByteArray();
    return Buffer.from(bytes);
  }

  async putPublicObject(key: string, body: Buffer, contentType: string): Promise<string> {
    if (this.client) {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          CacheControl: 'public, max-age=31536000, immutable',
        })
      );
    }
    return this.resolvePublicUrl(key);
  }

  async deleteObject(key: string): Promise<void> {
    if (!this.client) return;
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}
