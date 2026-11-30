import { hermesApi } from '@/api/client'
import type { HermesReadDirResult, HermesSelectPathsOptions } from '@/global'
import { desktopFsProfile, selectDesktopPaths } from '@/lib/desktop-fs'

export { desktopFsProfile, setDesktopFsRemotePicker } from '@/lib/desktop-fs'
export { displayPath, pathLeaf } from '@/lib/display-path'
export { cn } from '@/lib/utils'

export interface BrowserFolderPickerOptions extends HermesSelectPathsOptions {
  resolveDefaultPath?: () => Promise<string | undefined>
}

export function pickBrowserProjectFolders(profile = desktopFsProfile()): Promise<string[]> {
  const options: BrowserFolderPickerOptions = {
    directories: true,
    profile,
    resolveDefaultPath: async () => (await hermesApi<{ cwd: string }>({ path: '/api/fs/default-cwd', profile }))?.cwd
  }
  return selectDesktopPaths(options)
}

export async function listBrowserFolders(path: string, profile?: string) {
  const result = await hermesApi<HermesReadDirResult>({ path: `/api/fs/list?path=${encodeURIComponent(path)}`, profile })
  if (result.error) throw new Error(result.error)
  return result.entries.filter(entry => entry.isDirectory)
}

export async function createBrowserFolder(path: string, profile?: string): Promise<void> {
  await hermesApi({ path: '/api/files/mkdir', method: 'POST', body: { path }, profile })
}
