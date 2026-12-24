import { api, DEMO } from '../api/client'

type UploadGrant =
  | { direct: false }
  | { direct: true; pathname: string; content_type: string; token: string; ref: string }

/**
 * Большой файл (3D-модель, HTML-тур). На Vercel браузер загружает его прямо в хранилище
 * и возвращается ссылка ref для формы; на своём сервере возвращается сам файл — он уйдёт с формой.
 */
export async function uploadLarge(kind: 'model3d' | 'tour', file: File, onProgress: (percent: number) => void): Promise<File | string> {
  if (DEMO) return file
  const { data } = await api.post<UploadGrant>('/uploads/token/', { kind, filename: file.name, size: file.size })
  if (!data.direct) return file
  const { put } = await import('@vercel/blob/client')
  await put(data.pathname, file, {
    access: 'private',
    token: data.token,
    contentType: data.content_type,
    multipart: file.size > 8 * 1024 * 1024, // частями, с повтором при обрыве
    onUploadProgress: (e) => onProgress(Math.round(e.percentage)),
  })
  return data.ref
}
