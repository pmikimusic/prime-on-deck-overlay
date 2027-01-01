import type { WsClientMessage, WsServerMessage } from '../../../shared/types';

export type WsHandler = (msg: WsServerMessage) => void;
export type StatusHandler = (connected: boolean) => void;

export class OverlayWsClient {
  private ws: WebSocket | null = null;
  private onMessage: WsHandler;
  private onStatus?: StatusHandler;
  private reconnectTimer: number | null = null;
  private closedManually = false;

  constructor(onMessage: WsHandler, onStatus?: StatusHandler) {
    this.onMessage = onMessage;
    this.onStatus = onStatus;
  }

  connect(): void {
    this.closedManually = false;
    this.openSocket();
  }

  disconnect(): void {
    this.closedManually = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.ws?.close();
    this.ws = null;
  }

  send(msg: WsClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private openSocket(): void {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.addEventListener('open', () => {
        this.onStatus?.(true);
      });

      ws.addEventListener('message', (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as WsServerMessage;
          this.onMessage(parsed);
        } catch {
          // ignore malformed messages
        }
      });

      ws.addEventListener('close', () => {
        this.onStatus?.(false);
        this.ws = null;
        if (!this.closedManually) {
          this.scheduleReconnect();
        }
      });

      ws.addEventListener('error', () => {
        ws.close();
      });
    } catch {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, 1500);
  }
}
