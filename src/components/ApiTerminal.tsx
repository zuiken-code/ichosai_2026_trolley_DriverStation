import { useEffect, useRef } from 'react'
import type { TerminalEntry } from '../types/api'

type ApiTerminalProps = {
  entries: TerminalEntry[]
  onClear: () => void
}

function ApiTerminal({ entries, onClear }: ApiTerminalProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const element = scrollerRef.current
    if (!element) {
      return
    }

    element.scrollTop = element.scrollHeight
  }, [entries])

  return (
    <section className="panel panel--terminal" aria-labelledby="terminal-title">
      <div className="panel__header panel__header--terminal">
        <div>
          <p className="panel__eyebrow">API TERMINAL</p>
          <h2 id="terminal-title">Request / response log</h2>
        </div>

        <button type="button" className="ghostButton" onClick={onClear} disabled={entries.length === 0}>
          Clear
        </button>
      </div>

      <div className="terminalShell" ref={scrollerRef}>
        {entries.length === 0 ? (
          <div className="terminalEmpty">
            <p>No requests yet.</p>
            <p>IP settings, enable/disable, and mode changes will appear here.</p>
          </div>
        ) : (
          entries.map((entry) => (
            <article className="terminalEntry" key={entry.id}>
              <div className="terminalEntry__stamp">{entry.timestamp}</div>
              <div className="terminalEntry__body">
                {entry.lines.map((line, index) => (
                  <div key={`${entry.id}-${index}`} className={`terminalLine terminalLine--${line.kind}`}>
                    {line.text}
                  </div>
                ))}
              </div>
            </article>
          ))
        )}
      </div>
    </section>
  )
}

export default ApiTerminal
