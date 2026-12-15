/** Собирает FormData: файлы добавляются только если выбраны, пустые строки — как есть. */
export function toFormData(values: Record<string, unknown>) {
  const fd = new FormData()
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) continue
    if (v instanceof File) fd.append(k, v)
    else if (v === null) fd.append(k, '')
    else if (typeof v === 'boolean') fd.append(k, v ? 'true' : 'false')
    else fd.append(k, String(v))
  }
  return fd
}
