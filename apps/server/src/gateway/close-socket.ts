import WebSocket from 'ws';

const CLOSE_GRACE_MS = 2_000;

export function closeSocket(socket: WebSocket, code: number, reason?: string): void {
  if (socket.readyState === WebSocket.CLOSED) {
    return;
  }
  socket.close(code, reason);
  const timer = setTimeout(() => socket.terminate(), CLOSE_GRACE_MS);
  timer.unref();
  socket.once('close', () => clearTimeout(timer));
}
