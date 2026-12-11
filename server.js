const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const crypto = require('crypto');

const PORT = 8090;
const AUTH_TOKEN = 'GANTI_TOKEN';

const app = express();
app.use(express.raw({ type: '*/*', limit: '25mb' }));

const server = http.createServer(app);
const wss = new WebSocket.Server({ noServer: true });

let activeSocket = null;
const pending = new Map();

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const token = url.searchParams.get('token');

  if (url.pathname !== '/ws' || token !== AUTH_TOKEN) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    activeSocket = ws;
    console.log('[Relay] Klien Firefox terhubung ke /ws');

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        const resolver = pending.get(msg.id);
        if (resolver) {
          pending.delete(msg.id);
          resolver(msg);
        }
      } catch (e) {
        console.error('[Relay] Gagal parse pesan:', e.message);
      }
    });

    ws.on('close', () => {
      if (activeSocket === ws) activeSocket = null;
      console.log('[Relay] Klien Firefox terputus');
    });
  });
});

function resolveTargetPath(req) {
  const parsedUrl = new URL(req.originalUrl, 'http://localhost');

  // 1. Jika akses /relay?path=/something
  if (parsedUrl.pathname === '/relay' && parsedUrl.searchParams.get('path')) {
    const p = parsedUrl.searchParams.get('path');
    return p.startsWith('/') ? p : `/${p}`;
  }

  // 2. Jika akses /relay/path/ke/file.css?v=1
  if (parsedUrl.pathname.startsWith('/relay/')) {
    const subPath = parsedUrl.pathname.slice('/relay'.length) || '/';
    return `${subPath}${parsedUrl.search}`;
  }

  // 3. Jika /relay tepat tanpa slash akhir
  if (parsedUrl.pathname === '/relay') {
    return `/${parsedUrl.search}`;
  }

  // 4. Fallback jika browser meminta aset root (/style.css) saat berada di halaman /relay
  const referer = req.headers.referer || '';
  if (referer.includes('/relay')) {
    return `${parsedUrl.pathname}${parsedUrl.search}`;
  }

  return null;
}

app.use((req, res) => {
  const targetPath = resolveTargetPath(req);
  if (!targetPath) {
    return res.status(404).send('Not Found');
  }

  if (!activeSocket || activeSocket.readyState !== WebSocket.OPEN) {
    return res.status(502).send('Klien Firefox /ws belum terhubung');
  }

  const id = crypto.randomUUID();
  const forwardHeaders = { ...req.headers };
  delete forwardHeaders.host;
  delete forwardHeaders['content-length'];
  delete forwardHeaders.referer;

  const payload = {
    id,
    method: req.method,
    path: targetPath,
    headers: forwardHeaders,
    body: Buffer.isBuffer(req.body) && req.body.length > 0
      ? req.body.toString('utf8')
      : undefined
  };

  const timer = setTimeout(() => {
    pending.delete(id);
    res.status(504).send('Timeout menunggu respons dari browser');
  }, 15000);

  pending.set(id, (resp) => {
    clearTimeout(timer);
    if (resp.headers) {
      for (const [k, v] of Object.entries(resp.headers)) {
        const lower = k.toLowerCase();
        if (!['transfer-encoding', 'content-encoding', 'content-length'].includes(lower)) {
          res.setHeader(k, v);
        }
      }
    }
    const buf = Buffer.from(resp.bodyBase64 || '', 'base64');
    res.status(resp.status || 200).send(buf);
  });

  activeSocket.send(JSON.stringify(payload));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[Relay] Berjalan di http://127.0.0.1:${PORT}`);
});
