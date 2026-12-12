// SPDX-License-Identifier: AGPL-3.0-or-later
// Entrega em tempo real (WebSocket) dentro de um único processo.
// Para rodar mais de um processo, trocar por LISTEN/NOTIFY do Postgres.
export class Hub {
  constructor() { this.sockets = new Map(); }
  add(userId, socket) {
    if (!this.sockets.has(userId)) this.sockets.set(userId, new Set());
    this.sockets.get(userId).add(socket);
    socket.on('close', () => {
      const set = this.sockets.get(userId);
      set?.delete(socket);
      if (set && set.size === 0) this.sockets.delete(userId);
    });
  }
  send(userId, event) {
    const data = JSON.stringify(event);
    for (const s of this.sockets.get(userId) || []) {
      if (s.readyState === 1) s.send(data);
    }
  }
  closeUser(userId) {
    for (const s of this.sockets.get(userId) || []) s.close();
  }
}
