import { SamityState } from '../domain/types';
import { pad2, todayIso } from '../domain/samityMath';
import { clearDriveAccessToken } from './config';

export interface DriveBackupFile {
  id: string;
  name: string;
  createdTime?: string;
  size?: string;
}

export class DriveAuthExpiredError extends Error {
  constructor() {
    super('Google Drive সেশনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে পুনরায় সংযুক্ত করুন।');
    this.name = 'DriveAuthExpiredError';
  }
}

const BACKUP_FOLDER_NAME = 'Chorki Sanchoy Samity Backups';

async function driveFetch(url: string, token: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init.headers || {}),
      Authorization: `Bearer ${token}`,
    },
  });
  if (res.status === 401) {
    clearDriveAccessToken();
    throw new DriveAuthExpiredError();
  }
  return res;
}

async function findOrCreateBackupFolder(token: string): Promise<string> {
  const q = encodeURIComponent(
    `name = '${BACKUP_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const searchRes = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=5`,
    token
  );
  if (!searchRes.ok) {
    throw new Error('Google Drive ফোল্ডার যাচাই করা যায়নি।');
  }
  const searchData = (await searchRes.json()) as { files?: { id: string }[] };
  if (searchData.files && searchData.files.length > 0) {
    return searchData.files[0].id;
  }

  const createRes = await driveFetch('https://www.googleapis.com/drive/v3/files', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: BACKUP_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  if (!createRes.ok) {
    throw new Error('Google Drive ব্যাকআপ ফোল্ডার তৈরি করা যায়নি।');
  }
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

export async function uploadBackupToDrive(token: string, state: SamityState): Promise<DriveBackupFile> {
  const folderId = await findOrCreateBackupFolder(token);
  const now = new Date();
  const stamp = `${todayIso(now)}-${pad2(now.getHours())}${pad2(now.getMinutes())}`;
  const fileName = `chorki-backup-${stamp}.json`;

  const payload = {
    format: 'chorki-web-v1',
    exportedAt: now.toISOString(),
    data: state,
  };
  const jsonText = JSON.stringify(payload, null, 2);

  const boundary = 'chorki_drive_boundary_' + Date.now();
  const metadata = {
    name: fileName,
    mimeType: 'application/json',
    parents: [folderId],
  };

  const multipartBody =
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    'Content-Type: application/json\r\n\r\n' +
    `${jsonText}\r\n` +
    `--${boundary}--`;

  const res = await driveFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,createdTime,size',
    token,
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );
  if (!res.ok) {
    throw new Error('Google Drive-এ ব্যাকআপ আপলোড ব্যর্থ হয়েছে।');
  }
  return (await res.json()) as DriveBackupFile;
}

export async function listDriveBackups(token: string): Promise<DriveBackupFile[]> {
  const q = encodeURIComponent(
    "name contains 'chorki-backup-' and mimeType = 'application/json' and trashed = false"
  );
  const all: DriveBackupFile[] = [];
  let pageToken = '';
  for (let page = 0; page < 10; page++) {
    const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const res = await driveFetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=createdTime%20desc&fields=nextPageToken,files(id,name,createdTime,size)&pageSize=100${tokenParam}`,
      token
    );
    if (!res.ok) {
      throw new Error('Google Drive ব্যাকআপ তালিকা লোড করা যায়নি।');
    }
    const data = (await res.json()) as { files?: DriveBackupFile[]; nextPageToken?: string };
    if (data.files && data.files.length > 0) {
      all.push(...data.files);
    }
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }
  return all;
}

export async function downloadDriveBackup(token: string, fileId: string): Promise<string> {
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    token
  );
  if (!res.ok) {
    throw new Error('Google Drive থেকে ব্যাকআপ ফাইল পড়া যায়নি।');
  }
  return res.text();
}

export async function deleteDriveBackup(token: string, fileId: string): Promise<void> {
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    token,
    { method: 'DELETE' }
  );
  if (!res.ok && res.status !== 204) {
    throw new Error('Google Drive ব্যাকআপ ফাইলটি মুছে ফেলা যায়নি।');
  }
}

export function formatDriveBytes(sizeStr?: string): string {
  const bytes = Number(sizeStr);
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
