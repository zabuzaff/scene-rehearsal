export async function api<T>(url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  if (body !== undefined) await api('session')
  const response = await fetch('/api/' + url, body !== undefined ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal,
  } : { signal })
  const data = await response.json()
  if (!response.ok) throw Error(data.error)
  return data
}

export const message = (error: unknown) => error instanceof Error ? error.message : String(error)
