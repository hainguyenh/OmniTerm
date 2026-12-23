/** Sends a file picked in the browser to the desktop, which keeps it with the chat attachments. */
import { invoke } from "@tauri-apps/api/core";

import { tx } from "@/platform/i18n";

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

const base64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error ?? new Error(tx("The file could not be read.")));
    reader.readAsDataURL(file);
  });

/** The path the file has on the desktop. */
export async function uploadFile(file: File): Promise<string> {
  if (file.size > MAX_UPLOAD_BYTES) throw new Error(tx("This file is over 20 MiB, the most a browser can attach."));
  // Base64: an array of numbers for 20 MiB would be larger than one message may be.
  return invoke<string>("web_upload", { name: file.name, data: await base64(file) });
}

const SENDABLE_IMAGE = /^image\/(png|jpeg|gif|webp)$/;

export interface BrowserAttachments {
  /** An image small enough to be shown to the agent as one. */
  image: (file: File) => void;
  /** Any other file, by where the desktop now keeps it. */
  paths: (paths: string[]) => void;
  failed: (name: string, reason: string) => void;
}

export async function attachBrowserFiles(files: readonly File[], maxImageBytes: number, to: BrowserAttachments) {
  const paths: string[] = [];
  for (const file of files) {
    if (SENDABLE_IMAGE.test(file.type) && file.size <= maxImageBytes) to.image(file);
    else
      try {
        paths.push(await uploadFile(file));
      } catch (error) {
        to.failed(file.name, error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error));
      }
  }
  if (paths.length) to.paths(paths);
}
