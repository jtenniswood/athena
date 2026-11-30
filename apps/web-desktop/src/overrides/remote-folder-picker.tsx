import { useEffect, useMemo, useRef, useState } from 'react'

import { Codicon, Dialog, DialogContent, DialogDescription, DialogTitle, useI18n } from '../upstream/browser-api'
import {
  cn, createBrowserFolder, desktopFsProfile, displayPath, listBrowserFolders, pathLeaf, setDesktopFsRemotePicker,
  type BrowserFolderPickerOptions
} from '../upstream/remote-folder-picker-api'
import { Button, Input } from '../upstream/ui'

function clean(path: string) {
  return path.replace(/\/+$/, '') || '/'
}

function parentDir(path: string) {
  const value = clean(path)

  if (value === '/') {
    return '/'
  }

  const parent = value.slice(0, value.lastIndexOf('/'))

  return parent || '/'
}

function pathName(path: string) {
  return pathLeaf(path) || path
}

type FolderEntries = Awaited<ReturnType<typeof listBrowserFolders>>

interface PendingSelection {
  listings: Map<string, Promise<FolderEntries>>
  profile?: string
  resolve: (paths: string[]) => void
  title?: string
}

interface Listing {
  path: string
  entries: FolderEntries
  error?: string
}

export function RemoteFolderPicker() {
  const { t } = useI18n()
  const r = t.rightSidebar
  const selection = useRef<PendingSelection | null>(null)
  const [pending, setPending] = useState<PendingSelection | null>(null)
  const [currentPath, setCurrentPath] = useState<string | null>(null)
  const [listing, setListing] = useState<Listing | null>(null)
  const [creating, setCreating] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [createError, setCreateError] = useState<string | null>(null)
  const [creatingFolder, setCreatingFolder] = useState(false)

  useEffect(() => {
    setDesktopFsRemotePicker({
      selectPaths: (options?: BrowserFolderPickerOptions) =>
        new Promise(resolve => {
          selection.current?.resolve([])
          const next: PendingSelection = {
            listings: new Map(),
            profile: options?.profile ?? desktopFsProfile(),
            resolve,
            title: options?.title
          }
          selection.current = next
          setListing(null)
          setCreating(false)
          setFolderName('')
          setCreateError(null)
          setCreatingFolder(false)
          setPending(next)

          if (options?.resolveDefaultPath && !options.defaultPath) {
            setCurrentPath(null)
            void options.resolveDefaultPath().catch(() => undefined).then(path => {
              if (selection.current === next) {
                setCurrentPath(current => current ?? clean(path || '/'))
              }
            })
          } else {
            setCurrentPath(clean(options?.defaultPath || '/'))
          }
        })
    })

    return () => {
      setDesktopFsRemotePicker(null)
      selection.current?.resolve([])
      selection.current = null
    }
  }, [])

  useEffect(() => {
    if (!pending || !currentPath) {
      return
    }

    let active = true
    let request = pending.listings.get(currentPath)
    if (!request) {
      request = listBrowserFolders(currentPath, pending.profile)
      pending.listings.set(currentPath, request)
    }

    void request.then(entries => {
      if (active && selection.current === pending) setListing({ path: currentPath, entries })
    }, err => {
      if (pending.listings.get(currentPath) === request) {
        pending.listings.delete(currentPath)
      }
      if (active && selection.current === pending) {
        setListing({ path: currentPath, entries: [], error: err instanceof Error ? err.message : String(err) })
      }
    })

    return () => {
      active = false
    }
  }, [currentPath, pending])

  const visibleListing = currentPath === listing?.path ? listing : null
  const loading = !visibleListing
  const crumbs = useMemo(() => {
    const parts = clean(currentPath || '/').split('/').filter(Boolean)
    const out = [{ label: '/', path: '/' }]
    let acc = ''

    for (const part of parts) {
      acc += `/${part}`
      out.push({ label: part, path: acc })
    }

    return out
  }, [currentPath])

  const close = (paths: string[] = []) => {
    selection.current?.resolve(paths)
    selection.current = null
    setPending(null)
    setListing(null)
  }

  const createFolder = async () => {
    if (!pending || !currentPath || creatingFolder) {
      return
    }

    const name = folderName.trim()
    if (!name || name === '.' || name === '..' || /[\\/\u0000-\u001f]/.test(name)) {
      setCreateError('Enter one folder name without slashes.')
      return
    }

    const path = `${clean(currentPath)}/${name}`.replace(/^\/\//, '/')
    setCreatingFolder(true)
    setCreateError(null)

    try {
      await createBrowserFolder(path, pending.profile)
      if (selection.current !== pending) return

      pending.listings.delete(currentPath)
      pending.listings.delete(path)
      setCreating(false)
      setFolderName('')
      setCurrentPath(path)
    } catch (err) {
      if (selection.current === pending) {
        setCreateError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      if (selection.current === pending) setCreatingFolder(false)
    }
  }

  return (
    <Dialog onOpenChange={open => !open && close()} open={Boolean(pending)}>
      <DialogContent
        bodyClassName="flex min-h-0 flex-col gap-0 overflow-hidden p-0"
        className="h-[min(36rem,calc(100vh-4rem))] max-w-lg"
      >
        <div className="shrink-0 border-b border-border/70 px-4 py-3">
          <DialogTitle className="text-sm">{pending?.title || r.remotePickerTitle}</DialogTitle>
          <DialogDescription className="mt-1 text-xs">{r.remotePickerDescription}</DialogDescription>
        </div>

        <div className="flex min-h-0 flex-1 flex-col">
          <div className="shrink-0 flex flex-wrap items-center gap-1 border-b border-border/50 px-3 py-2 text-xs text-muted-foreground">
            {crumbs.map((crumb, index) => (
              <button
                className={cn(
                  'rounded px-1.5 py-0.5 hover:bg-muted hover:text-foreground',
                  currentPath && index === crumbs.length - 1 && 'text-foreground'
                )}
                key={crumb.path}
                onClick={() => setCurrentPath(crumb.path)}
                type="button"
              >
                {crumb.label}
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            <FolderRow
              disabled={!currentPath || currentPath === '/'}
              name=".."
              onClick={() => currentPath && setCurrentPath(parentDir(currentPath))}
            />
            {loading ? (
              <div className="flex items-center gap-2 px-2 py-3 text-xs text-muted-foreground" role="status">
                <Codicon name="loading" size="0.8rem" spinning />
                {r.loadingFiles}
              </div>
            ) : visibleListing.error ? (
              <div className="px-2 py-3 text-xs text-destructive">{r.unreadableBody(visibleListing.error)}</div>
            ) : visibleListing.entries.length === 0 ? (
              <div className="px-2 py-3 text-xs text-muted-foreground">{r.emptyBody}</div>
            ) : (
              visibleListing.entries.map(entry => (
                <FolderRow key={entry.path} name={pathName(entry.path)} onClick={() => setCurrentPath(entry.path)} />
              ))
            )}
          </div>
        </div>

        {creating && (
          <form
            className="shrink-0 border-t border-border/50 px-4 py-3"
            onSubmit={event => {
              event.preventDefault()
              void createFolder()
            }}
          >
            <div className="flex items-center gap-2">
              <Input
                aria-label="Folder name"
                autoFocus
                autoComplete="off"
                disabled={creatingFolder}
                onChange={event => setFolderName(event.target.value)}
                placeholder="Folder name"
                value={folderName}
              />
              <Button disabled={creatingFolder || !folderName.trim()} size="sm" type="submit">
                {creatingFolder ? 'Creating…' : 'Create'}
              </Button>
              <Button
                disabled={creatingFolder}
                onClick={() => { setCreating(false); setCreateError(null) }}
                size="sm"
                type="button"
                variant="ghost"
              >
                Cancel
              </Button>
            </div>
            {createError && <div className="mt-2 text-xs text-destructive">{createError}</div>}
          </form>
        )}

        <div className="shrink-0 flex items-center justify-between gap-2 border-t border-border/70 px-4 py-3">
          <div className="min-w-0 truncate text-xs text-muted-foreground">{currentPath && displayPath(currentPath)}</div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              disabled={loading || creatingFolder}
              onClick={() => { setCreating(true); setCreateError(null) }}
              size="sm"
              variant="ghost"
            >
              New folder
            </Button>
            <Button onClick={() => close()} size="sm" variant="ghost">
              {t.common.cancel}
            </Button>
            <Button disabled={!currentPath} onClick={() => currentPath && close([currentPath])} size="sm">
              {r.remotePickerSelect}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function FolderRow({ disabled = false, name, onClick }: { disabled?: boolean; name: string; onClick: () => void }) {
  return (
    <button
      className="row-hover flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-(--ui-text-secondary) hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      <Codicon name="folder" size="0.875rem" />
      <span className="min-w-0 truncate">{name}</span>
    </button>
  )
}
