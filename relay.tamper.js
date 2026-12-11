// ==UserScript==
// @name         Localhost 8081 WS Bridge
// @namespace    http://tampermonkey.net/
// @version      0.1
// @match        http://localhost:8081/*
// @grant        GM_xmlhttpRequest
// @connect      localhost
// @connect      127.0.0.1
// ==/UserScript==

(function () {
  'use strict';

  const WS_URL = 'ws://127.0.0.1:8090/ws?token=TOKENS';
  let ws;

  function connect() {
    ws = new WebSocket(WS_URL);

    ws.onopen = () => {
      console.log('[WS Bridge] Terhubung ke VPS');
    };

    ws.onmessage = async (event) => {
      const req = JSON.parse(event.data);
      const targetUrl = `http://localhost:8081${req.path || '/'}`;

      try {
        const res = await fetch(targetUrl, {
          method: req.method || 'GET',
          headers: req.headers || {},
          body: ['GET', 'HEAD'].includes((req.method || 'GET').toUpperCase())
            ? undefined
            : req.body
        });

        const buf = await res.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        for (let i = 0; i < bytes.length; i++) {
          binary += String.fromCharCode(bytes[i]);
        }

        const respHeaders = {};
        res.headers.forEach((v, k) => {
          respHeaders[k] = v;
        });

        ws.send(JSON.stringify({
          id: req.id,
          status: res.status,
          statusText: res.statusText,
          headers: respHeaders,
          bodyBase64: btoa(binary)
        }));
      } catch (err) {
        ws.send(JSON.stringify({
          id: req.id,
          status: 502,
          statusText: 'Bad Gateway',
          headers: { 'content-type': 'text/plain' },
          bodyBase64: btoa(String(err))
        }));
      }
    };

    ws.onclose = () => {
      setTimeout(connect, 2000);
    };
  }

  connect();
})();
