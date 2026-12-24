// A deck as a web page, so that a person or an agent can press its keys.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { WebSocketServer } = require('ws');

const FILES = {
  '/': ['page.html', 'text/html'],
  '/page.js': ['page.js', 'text/javascript'],
};

/** The page and its socket, on a private port of this computer. */
async function serve(connected, about) {
  const server = http.createServer((request, response) => {
    const [file, type] = FILES[request.url] ?? [];
    if (request.method !== 'GET' || !file) return response.writeHead(404).end();
    response.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'Content-Security-Policy':
        "default-src 'self'; img-src data:; style-src 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'",
    });
    const body = fs.readFileSync(
      path.join(__dirname, 'deck-page', file),
      'utf8',
    );
    return response.end(body.replace('{{about}}', about));
  });
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const host = '127.0.0.1:' + server.address().port;
  // Another website open in the same browser must not reach the keys.
  server.on('upgrade', (request, socket, head) => {
    const { origin, host: asked } = request.headers;
    if (
      request.url !== '/control' ||
      origin !== 'http://' + host ||
      asked !== host
    )
      return socket.destroy();
    return sockets.handleUpgrade(request, socket, head, connected);
  });
  return {
    origin: 'http://' + host,
    send(message) {
      for (const client of sockets.clients)
        if (client.readyState === 1) client.send(message);
    },
    async close() {
      for (const client of sockets.clients) client.terminate();
      sockets.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

module.exports = { serve };
