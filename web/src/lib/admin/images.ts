import { supabase } from '../supabase';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
export const IMAGE_ACCEPT = Object.keys(EXTENSIONS).join(',');

/** The error code (an `errors.*` key) when the file cannot be uploaded, else null. */
export function checkImage(file: File): 'IMAGE_TOO_LARGE' | 'IMAGE_TYPE' | null {
  if (!(file.type in EXTENSIONS)) return 'IMAGE_TYPE';
  return file.size > MAX_IMAGE_BYTES ? 'IMAGE_TOO_LARGE' : null;
}

/** Uploads to a public bucket under a fresh name and returns the path kept in the table. */
export async function uploadImage(bucket: 'news-images' | 'record-photos', file: File): Promise<string> {
  const problem = checkImage(file);
  if (problem) throw new Error(problem);
  const path = `${crypto.randomUUID()}.${EXTENSIONS[file.type]}`;
  const { error } = await supabase.storage.from(bucket).upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw error;
  return path;
}

export function imageUrl(bucket: 'news-images' | 'record-photos', path: string): string {
  return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}
