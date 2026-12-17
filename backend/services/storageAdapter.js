const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');

function createR2Client() {
  if (!process.env.R2_ACCOUNT_ID || !process.env.R2_ACCESS_KEY_ID || !process.env.R2_SECRET_ACCESS_KEY) {
    return null;
  }
  return new S3Client({
    region: 'auto',
    endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
    },
  });
}

function getStorageDriver() {
  if (process.env.STORAGE_DRIVER === 'r2_private') return 'r2_private';
  if (process.env.STORAGE_DRIVER === 'local_private') return 'local_private';
  return process.env.NODE_ENV === 'production' && process.env.R2_PRIVATE_BUCKET
    ? 'r2_private'
    : 'local_private';
}

function resolveLocalPrivateRoot() {
  const configured = process.env.PRIVATE_STORAGE_DIR || './private_storage';
  return path.isAbsolute(configured)
    ? configured
    : path.resolve(__dirname, '..', configured);
}

function safeJoin(root, relKey) {
  const normalized = path.normalize(relKey).replace(/^(\.\.(\/|\\|$))+/, '');
  const full = path.resolve(root, normalized);
  if (!full.startsWith(path.resolve(root) + path.sep) && full !== path.resolve(root)) {
    throw new Error('Invalid storage path traversal attempt');
  }
  return full;
}

class LocalPrivateStorageAdapter {
  constructor(rootDir = resolveLocalPrivateRoot()) {
    this.driver = 'local_private';
    this.rootDir = rootDir;
  }

  async putObject({ key, buffer }) {
    const dest = safeJoin(this.rootDir, key);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, buffer, { mode: 0o600 });
    return { driver: this.driver, key };
  }

  async getObjectStream({ key }) {
    const src = safeJoin(this.rootDir, key);
    await fsp.access(src, fs.constants.R_OK);
    return fs.createReadStream(src);
  }

  async deleteObject({ key }) {
    const target = safeJoin(this.rootDir, key);
    await fsp.unlink(target).catch(() => {});
  }
}

class R2PrivateStorageAdapter {
  constructor() {
    this.driver = 'r2_private';
    this.client = createR2Client();
    this.bucket = process.env.R2_PRIVATE_BUCKET || process.env.R2_BUCKET;
    this.prefix = (process.env.R2_PRIVATE_PREFIX || 'private-erp').replace(/^\/+|\/+$/g, '');
  }

  _fullKey(key) {
    return `${this.prefix}/${key.replace(/^\/+/, '')}`;
  }

  async putObject({ key, buffer, mimetype }) {
    if (!this.client || !this.bucket) {
      throw new Error('Private R2 storage is not configured');
    }
    const fullKey = this._fullKey(key);
    await this.client.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: fullKey,
      Body: buffer,
      ContentType: mimetype || 'application/octet-stream',
    }));
    return { driver: this.driver, key: fullKey };
  }

  async getObjectStream({ key }) {
    if (!this.client || !this.bucket) {
      throw new Error('Private R2 storage is not configured');
    }
    const obj = await this.client.send(new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
    }));
    return obj.Body;
  }

  async deleteObject({ key }) {
    if (!this.client || !this.bucket) return;
    await this.client.send(new DeleteObjectCommand({
      Bucket: this.bucket,
      Key: key,
    })).catch(() => {});
  }
}

function getPrivateStorageAdapter(driverOverride = null) {
  const driver = driverOverride || getStorageDriver();
  if (driver === 'r2_private') return new R2PrivateStorageAdapter();
  return new LocalPrivateStorageAdapter();
}

function generatePrivateStorageKey(moduleCode, originalname) {
  const ext = path.extname(originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '') || '.bin';
  const safeMod = String(moduleCode || 'erp').replace(/[^a-z0-9_-]/gi, '_');
  const datePrefix = new Date().toISOString().slice(0, 7);
  return `${safeMod}/${datePrefix}/${crypto.randomUUID()}${ext}`;
}

module.exports = {
  createR2Client,
  getStorageDriver,
  getPrivateStorageAdapter,
  LocalPrivateStorageAdapter,
  R2PrivateStorageAdapter,
  generatePrivateStorageKey,
};
