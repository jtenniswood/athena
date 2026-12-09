import { type ThreadMessage, useAui, useAuiState } from '@assistant-ui/react'
import { useStore } from '@nanostores/react'
import { createContext, type PropsWithChildren, useContext, useId, useMemo, useState } from 'react'
import { useSessionView } from '@/app/chat/session-view'
import { formatElapsed, useElapsedSeconds } from '@/components/chat/activity-timer'
import { threadMessageIndex } from '@/components/assistant-ui/thread/thread-message-index'
import { compactPreview } from '@/components/assistant-ui/tool/fallback-model/format'
import { summarizeToolRun, type ToolCallLike } from '@/components/assistant-ui/tool/run-summary'
import { setThemeCall } from '@/components/assistant-ui/theme-picker/args'
import { connectorCalls, mcpTargets, toolLabels, toolLabelTitle } from '@/lib/connector-tools'
import { isCardTool, isSilentTool } from '@/lib/tool-render-class'
import { useStoreSelector } from '@/lib/use-session-slice'
import { $showReasoning } from '@/store/reasoning-disclosure'
import { sessionAwaitingInput } from '@/store/prompts'
import { $showToolActivity } from '@/store/tool-activity'
import { useShowAuxiliaryTranscriptContent } from '../experience/transcript-preferences'

const emptyCutoffs: Readonly<Record<string, number>> = {}
const Commentary = createContext(emptyCutoffs)

export function BrowserCommentaryPart({ children }: PropsWithChildren) {
  const cutoff = useContext(Commentary)
  const messageId = useAuiState(s => s.message.id)
  const { source, query } = useAui().part
  const isCommentary = source === 'message' && query.type === 'index' && query.index < cutoff[messageId]

  return isCommentary ? <div data-browser-commentary="">{children}</div> : children
}

type ActivityRow = ThreadMessage | undefined

function responseActivity(rows: readonly ActivityRow[], active: boolean, showReasoning: boolean, showTools: boolean) {
  const cutoffs: Record<string, number> = {}
  let hasActivity = false
  let duration: number | undefined
  let runningTool: ToolCallLike | undefined
  let commentary = ''
  let writing = false
  const lastReply = active ? undefined : rows.findLast(row =>
    row?.role === 'assistant' && row.content.some(part => part.type === 'text' && part.text.trim())
  )

  for (const row of rows) {
    if (row?.role !== 'assistant') continue
    const custom = row.metadata?.custom
    if (typeof custom?.durationS === 'number') duration = custom.durationS

    const lastTool = row.content.findLastIndex(part => part.type === 'tool-call')
    const lastText = row.content.findLastIndex(part => part.type === 'text' && part.text.trim())
    // A settled response can end on a tool. In that case keep its last
    // available text visible. A running turn can still produce a reply.
    const cutoff = row === lastReply ? lastText
      : custom?.interim === true ? row.content.length : Math.max(lastTool, lastText)

    if (cutoff > 0 && row.content.some((part, index) => index < cutoff && part.type === 'text' && part.text.trim())) {
      cutoffs[row.id] = cutoff
      hasActivity = true
    }

    if (active) {
      for (const [index, part] of row.content.entries()) {
        if (part.type === 'text' && part.text.trim()) {
          if (index < cutoff) commentary = part.text
          else if (row.status?.type === 'running') writing = true
        }
        if (showTools && part.type === 'tool-call' && !isSilentTool(part.toolName)) {
          commentary = ''
          if (part.result === undefined && !part.isError &&
            (!('completedAt' in part) || part.completedAt === undefined)) {
            runningTool = part
          }
        }
      }
    }

    hasActivity ||= row.content.some(part => {
      if (part.type === 'reasoning') return showReasoning && Boolean(part.text.trim())
      return showTools && part.type === 'tool-call' && !isCardTool(part.toolName) &&
        (!isSilentTool(part.toolName) || part.isError === true) &&
        !connectorCalls(part.toolName, part.args).length && !mcpTargets(part.toolName, part.args).length &&
        !setThemeCall(part.toolName, part.args)
    })
  }

  const toolLabel = runningTool && toolLabels(runningTool.args).at(-1)
  const liveAction = runningTool
    ? toolLabel ? toolLabelTitle(toolLabel) : summarizeToolRun([runningTool], true)
    : writing ? 'Writing a response' : commentary
  const liveLabel = compactPreview(liveAction, 100)
  return { cutoffs, hasActivity, duration, liveLabel }
}

// Every streamed chunk publishes a new thread array. Only inspect parts when
// this response's immutable rows change, including replacements with the same ID.
function createActivitySelector(ids: readonly string[], active: boolean, showReasoning: boolean, showTools: boolean) {
  let previous: ActivityRow[] = []
  let snapshot: ReturnType<typeof responseActivity> | undefined

  return (messages: readonly ThreadMessage[]) => {
    const rowAt = (id: string) => messages[threadMessageIndex(messages, id)]
    if (snapshot && ids.every((id, index) => rowAt(id) === previous[index])) return snapshot

    previous = ids.map(rowAt)
    const next = responseActivity(previous, active, showReasoning, showTools)
    // A growing reply often leaves its visible activity and commentary unchanged.
    const current = snapshot
    if (current && current.hasActivity === next.hasActivity && current.duration === next.duration &&
        current.liveLabel === next.liveLabel && ids.every(id => current.cutoffs[id] === next.cutoffs[id])) {
      return current
    }
    snapshot = next
    return next
  }
}

/** Project the mounted response's parts without changing the renderer's message runtimes. */
export function BrowserResponseActivity({ children, ids }: PropsWithChildren<{ ids: readonly string[] }>) {
  const showAuxiliary = useShowAuxiliaryTranscriptContent()
  const showReasoning = useStore($showReasoning)
  const showTools = useStore($showToolActivity)
  const view = useSessionView()
  const atTail = useAuiState(s => ids.at(-1) === s.thread.messages.at(-1)?.id)
  const active = useStoreSelector(view.$busy, busy => atTail && busy)
  const selectActivity = useMemo(() => createActivitySelector(ids, active, showReasoning, showTools),
    [ids, active, showReasoning, showTools])
  const activity = useAuiState(s => showAuxiliary ? selectActivity(s.thread.messages) : null)
  const { cutoffs, hasActivity, duration, liveLabel } = activity ?? {}
  const [expanded, setExpanded] = useState(false)
  const contentId = useId()

  return (
    <Commentary.Provider value={cutoffs ?? emptyCutoffs}>
      {hasActivity && (
        <button
          aria-controls={contentId}
          aria-labelledby={`${contentId}-label ${contentId}-time`}
          aria-expanded={expanded}
          className="browser-response-activity"
          onClick={() => setExpanded(open => !open)}
          type="button"
        >
          {active
            ? <LiveActivity id={contentId} label={liveLabel} />
            : <ActivityLabel id={contentId} label="Response activity" seconds={duration} />}
          <span aria-hidden="true" className="browser-response-activity-chevron" />
        </button>
      )}
      <div
        className="browser-response-content"
        data-activity-collapsed={hasActivity && !expanded ? '' : undefined}
        data-activity-summary={hasActivity ? '' : undefined}
        id={contentId}
      >
        {children}
      </div>
    </Commentary.Provider>
  )
}

function syncResponseSpinner(element: HTMLSpanElement | null) {
  // Keep the same phase when the live transcript recreates the spinner.
  // With reduced motion enabled, there is no CSS animation to synchronize.
  for (const animation of element?.getAnimations() ?? []) {
    animation.startTime = 0
  }
}

// Settled disclosures have no need to subscribe to the live turn's timer
// or its approval, clarification and secret prompts.
function LiveActivity({ id, label }: { id: string; label?: string }) {
  const view = useSessionView()
  const sessionId = useStore(view.$runtimeId)
  const startedAt = useStore(view.$turnStartedAt) ?? undefined
  const awaitingInput = useStore(useMemo(() => sessionAwaitingInput(sessionId), [sessionId]))
  const elapsed = useElapsedSeconds(!awaitingInput, undefined, startedAt)
  if (awaitingInput) return <ActivityLabel id={id} label="Waiting for your input" />
  return <ActivityLabel id={id} label={label || 'Thinking through the next step'} seconds={elapsed} working />
}

function ActivityLabel({ id, label, seconds, working }: { id: string; label: string; seconds?: number; working?: boolean }) {
  return (
    <>
      {working && <span aria-hidden="true" className="browser-response-activity-spinner" ref={syncResponseSpinner} />}
      <span id={`${id}-label`} className="browser-response-activity-label" data-shimmer={working ? '' : undefined} role="status">
        {label}
      </span>
      <span id={`${id}-time`} className="browser-response-activity-time" hidden={seconds === undefined}>
        {seconds !== undefined && formatElapsed(seconds)}
      </span>
    </>
  )
}
