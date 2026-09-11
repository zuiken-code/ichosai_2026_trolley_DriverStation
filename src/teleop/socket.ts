/**
 * WebSocket client for the robot's teleop endpoint.
 *
 * Speaks the same protocol as the phone controller, so the arbitration on
 * the robot needs no changes: the station is just another client that can
 * hold the driver role.
 *
 *   send    {t:'cmd', lx, az} | {t:'stop'} | {t:'claim'} | {t:'release'}
 *           {t:'ping', ts}
 *   receive {t:'hello'} | {t:'state', ...} | {t:'pong', ts} | {t:'notice'}
 *
 * Only the client holding the driver role has its commands acted on, and
 * the robot zeroes the velocity if commands stop arriving for
 * `command_timeout` (0.3s by default). That server side watchdog is the
 * real guarantee that the trolley stops - everything on this side is about
 * stopping faster than that.
 */

export const TELEOP_PATH = '/ws/teleop'
export const TELEOP_PORT = 8000

const RECONNECT_MIN_MS = 500
const RECONNECT_MAX_MS = 5000
const PING_INTERVAL_MS = 1000

export interface TeleopState {
  clients: number
  driver: boolean
  muxAvailable: boolean
  source: string | null
  joyAlive: boolean
  returnPending: boolean
}

export const IDLE_TELEOP_STATE: TeleopState = {
  clients: 0,
  driver: false,
  muxAvailable: false,
  source: null,
  joyAlive: false,
  returnPending: false,
}

export interface TeleopSocketCallbacks {
  onOpen: () => void
  onClose: () => void
  onState: (state: TeleopState) => void
  onNotice: (level: string, message: string) => void
  onLatency: (milliseconds: number) => void
}

export function buildTeleopUrl(host: string): string {
  const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws'

  return `${scheme}://${host}:${TELEOP_PORT}${TELEOP_PATH}`
}

function readState(message: Record<string, unknown>): TeleopState {
  return {
    clients: typeof message.clients === 'number' ? message.clients : 0,
    driver: message.driver === true,
    muxAvailable: message.mux_available === true,
    source: typeof message.source === 'string' ? message.source : null,
    joyAlive: message.joy_alive === true,
    returnPending: message.return_pending === true,
  }
}

export class TeleopSocket {
  private readonly host: string
  private readonly callbacks: TeleopSocketCallbacks
  private socket: WebSocket | null = null
  private reconnectDelay = RECONNECT_MIN_MS
  private reconnectTimer: number | null = null
  private pingTimer: number | null = null
  private disposed = false

  constructor(host: string, callbacks: TeleopSocketCallbacks) {
    this.host = host
    this.callbacks = callbacks
  }

  get connected(): boolean {
    return this.socket !== null && this.socket.readyState === WebSocket.OPEN
  }

  connect(): void {
    if (this.disposed || this.socket !== null) {
      return
    }

    let socket: WebSocket

    try {
      socket = new WebSocket(buildTeleopUrl(this.host))
    } catch {
      // A blocked URL (mixed content, for one) throws right here.
      this.scheduleReconnect()
      return
    }

    this.socket = socket

    socket.onopen = () => {
      this.reconnectDelay = RECONNECT_MIN_MS
      this.startPing()
      this.callbacks.onOpen()
    }

    socket.onmessage = (event) => {
      this.handleMessage(event.data)
    }

    socket.onclose = () => {
      this.teardownSocket()
      this.callbacks.onClose()
      this.scheduleReconnect()
    }

    socket.onerror = () => {
      // onclose always follows, so the reconnect is handled there.
    }
  }

  /** Stop for good. Used when the target host changes or on unmount. */
  dispose(): void {
    this.disposed = true

    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }

    const socket = this.socket
    this.teardownSocket()

    if (socket) {
      socket.onclose = null
      socket.close()
    }
  }

  send(payload: Record<string, unknown>): void {
    if (!this.connected) {
      return
    }

    try {
      this.socket?.send(JSON.stringify(payload))
    } catch {
      // The close handler will pick this up.
    }
  }

  sendCommand(lx: number, az: number): void {
    this.send({ t: 'cmd', lx, az })
  }

  /**
   * Ask the robot to stop now.
   *
   * This is about stopping *quickly*, not about guaranteeing a stop. The
   * guarantee is that we stop sending commands and the robot's watchdog
   * fires. A stop that never reaches the robot must not be able to leave
   * the trolley moving.
   */
  sendStop(): void {
    this.send({ t: 'stop' })
  }

  claim(): void {
    this.send({ t: 'claim' })
  }

  release(): void {
    this.send({ t: 'release' })
  }

  private startPing() {
    this.stopPing()

    this.pingTimer = window.setInterval(() => {
      this.send({ t: 'ping', ts: performance.now() })
    }, PING_INTERVAL_MS)
  }

  private stopPing() {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer)
      this.pingTimer = null
    }
  }

  private teardownSocket() {
    this.stopPing()

    if (this.socket) {
      this.socket.onopen = null
      this.socket.onmessage = null
      this.socket.onerror = null
      this.socket = null
    }
  }

  private scheduleReconnect() {
    if (this.disposed || this.reconnectTimer !== null) {
      return
    }

    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null
      this.connect()
    }, this.reconnectDelay)

    this.reconnectDelay = Math.min(RECONNECT_MAX_MS, this.reconnectDelay * 2)
  }

  private handleMessage(raw: unknown) {
    if (typeof raw !== 'string') {
      return
    }

    let message: Record<string, unknown>

    try {
      const parsed: unknown = JSON.parse(raw)

      if (typeof parsed !== 'object' || parsed === null) {
        return
      }

      message = parsed as Record<string, unknown>
    } catch {
      return
    }

    const kind = message.t

    if (kind === 'state' || kind === 'hello') {
      this.callbacks.onState(readState(message))
      return
    }

    if (kind === 'pong' && typeof message.ts === 'number') {
      this.callbacks.onLatency(Math.round(performance.now() - message.ts))
      return
    }

    if (kind === 'notice') {
      this.callbacks.onNotice(
        typeof message.level === 'string' ? message.level : 'info',
        typeof message.message === 'string' ? message.message : '',
      )
    }
  }
}
