/**
 * Triggers a browser file download from an in-memory Blob and releases the object URL.
 */
export function downloadBlob(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = objectUrl
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
}

/**
 * Serializes a value as pretty-printed JSON and triggers a browser file download.
 */
export function downloadJson(data: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  downloadBlob(blob, filename)
}

/**
 * Builds the canonical authenticated download/inline preview URL for a stored file.
 */
export function fileUrl(id: string, opts?: { inline?: boolean }): string {
  const base = `/api/files/${encodeURIComponent(id)}`
  return opts?.inline ? `${base}?inline=1` : base
}
