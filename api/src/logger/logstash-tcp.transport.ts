import { createConnection, Socket } from 'node:net';
import Transport = require('winston-transport');

// Console and rotating files still receive each event during an outage.
export class LogstashTcpTransport extends Transport {
  private socket?: Socket;
  private retry?: NodeJS.Timeout;
  private deadline?: NodeJS.Timeout;
  private stopped = false;
  private delay = 5000;

  constructor(private readonly destination: { host: string; port: number }) {
    super();
    this.connect();
  }

  private connect() {
    if (this.stopped || this.socket) return;
    const socket = createConnection(this.destination);
    this.socket = socket;
    socket.setKeepAlive(true, 10000);
    // A quiet service is healthy. Only apply a deadline to the handshake.
    this.deadline = setTimeout(() => socket.destroy(), 5000);
    socket.once('connect', () => clearTimeout(this.deadline));
    socket.on('error', () => socket.destroy());
    socket.once('close', () => {
      clearTimeout(this.deadline);
      this.socket = undefined;
      if (this.stopped) return;
      if (this.delay === 5000) console.warn('[Logger] Logstash disconnected, retrying');
      this.retry = setTimeout(() => this.connect(), this.delay);
      this.delay = Math.min(this.delay * 2, 60000);
    });
  }

  log(info: unknown, callback: () => void) {
    const socket = this.socket;
    if (socket?.writable && !socket.pending && !socket.writableNeedDrain) {
      try {
        socket.write(JSON.stringify(info) + '\n');
        this.delay = 5000;
      } catch {
        // A serialization failure must not take down the request handler.
      }
    }
    callback();
  }

  close() {
    this.stopped = true;
    clearTimeout(this.retry);
    clearTimeout(this.deadline);
    this.socket?.destroy();
  }
}
