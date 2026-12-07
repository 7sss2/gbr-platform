import type { Db } from "./clients.ts";

export class StorageListError extends Error {}

// Every object of an application in bucket `evidence`: evidence/{application_id}/{evidence_file_id}/{object}
export async function applicationObjectPaths(svc: Db, appId: string): Promise<string[]> {
  const bucket = svc.storage.from("evidence");
  const { data: folders, error } = await bucket.list(appId, { limit: 1000 });
  if (error) throw new StorageListError(error.message);
  const paths: string[] = [];
  for (const folder of folders ?? []) {
    const { data: files, error: listError } = await bucket.list(`${appId}/${folder.name}`, { limit: 1000 });
    if (listError) throw new StorageListError(listError.message);
    for (const f of files ?? []) paths.push(`${appId}/${folder.name}/${f.name}`);
  }
  return paths;
}
