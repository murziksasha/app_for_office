/// <reference lib="webworker" />
import { extractDocumentText } from './textExtract';

// Extracts text for one file at a time so parsing Office/PDF files never blocks the UI.
self.onmessage = async (event: MessageEvent<{ id: number; name: string; bytes: ArrayBuffer }>) => {
  const { id, name, bytes } = event.data;
  try {
    const result = await extractDocumentText(name, new Uint8Array(bytes));
    (self as unknown as Worker).postMessage({ id, ok: true, result });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
