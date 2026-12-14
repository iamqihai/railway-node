'use strict';
/**
 * VLESS over WebSocket node + subscription endpoint.
 *
 * Endpoints:
 *   GET /     -> "ok"
 *   GET /sub  -> base64 subscription (two vless:// links)
 *   WS  /ws   -> VLESS over WebSocket (TCP command only)
 *
 * Environment variables:
 *   PORT       listen port (Railway injects this; default 8080)
 *   UUID       VLESS user UUID (default: fixed value below)
 *   DOMAIN_US  public domain of the US West service (for /sub)
 *   DOMAIN_SG  public domain of the Southeast Asia service (for /sub)
 */
const http = require('http');
const net = require('net');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const UUID = (process.env.UUID || 'e85045a9-0ee7-4467-b441-e9d4b674a19d').toLowerCase();
const DOMAIN_US = process.env.DOMAIN_US || 'us-placeholder.up.railway.app';
const DOMAIN_SG = process.env.DOMAIN_SG || 'sg-placeholder.up.railway.app';

function uuidToBytes(uuid) {
  const hex = uuid.replace(/-/g, '');
  if (!/^[0-9a-f]{32}$/i.test(hex)) throw new Error('invalid UUID: ' + uuid);
  return Buffer.from(hex, 'hex');
}
const UUID_BYTES = uuidToBytes(UUID);

function buildSub() {
  const link = (domain, remark) =>
    `vless://${UUID}@${domain}:443?encryption=none&security=tls&type=ws&host=${domain}&path=%2Fws#${encodeURIComponent(remark)}`;
  const text = [link(DOMAIN_US, '美国加利福尼亚机房'), link(DOMAIN_SG, '新加坡机房')].join('\n');
  return Buffer.from(text, 'utf8').toString('base64');
}

const server = http.createServer((req, res) => {
  const path = (req.url || '/').split('?')[0];
  if (path === '/') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('ok');
  } else if (path === '/sub') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(buildSub());
  } else if (path === '/whoami') {
    // Server-side exit check: reports this service's public IP / city.
    http.get('http://ip-api.com/json/', (r) => {
      let d = '';
      r.on('data', (c) => { d += c; });
      r.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(d);
      });
    }).on('error', (e) => {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('whoami failed: ' + e.message);
    });
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('not found');
  }
});

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  let tcp = null;
  let headerBuf = Buffer.alloc(0);
  let headerDone = false;

  const cleanup = () => {
    if (tcp) { tcp.destroy(); tcp = null; }
    if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) ws.close();
  };

  ws.on('message', (data) => {
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (headerDone) {
      if (tcp && tcp.writable) tcp.write(chunk);
      return;
    }
    headerBuf = Buffer.concat([headerBuf, chunk]);
    // Minimum header: 1 version + 16 uuid + 1 addons-len
    if (headerBuf.length < 18) return;
    const version = headerBuf[0];
    const uuidBytes = headerBuf.subarray(1, 17);
    if (!uuidBytes.equals(UUID_BYTES)) { cleanup(); return; }
    const addonsLen = headerBuf[17];
    const cmdOffset = 18 + addonsLen;
    // Need: 1 command + 2 port + 1 addr-type (+ address)
    if (headerBuf.length < cmdOffset + 4) return;
    const command = headerBuf[cmdOffset];
    if (command !== 0x01) { cleanup(); return; } // TCP only; UDP (0x02) unsupported
    const port = headerBuf.readUInt16BE(cmdOffset + 1);
    const addrType = headerBuf[cmdOffset + 3];
    let addrOffset = cmdOffset + 4;
    let host;
    if (addrType === 0x01) { // IPv4
      if (headerBuf.length < addrOffset + 4) return;
      host = Array.from(headerBuf.subarray(addrOffset, addrOffset + 4)).join('.');
      addrOffset += 4;
    } else if (addrType === 0x02) { // domain
      if (headerBuf.length < addrOffset + 1) return;
      const len = headerBuf[addrOffset];
      if (headerBuf.length < addrOffset + 1 + len) return;
      host = headerBuf.subarray(addrOffset + 1, addrOffset + 1 + len).toString('utf8');
      addrOffset += 1 + len;
    } else if (addrType === 0x03) { // IPv6
      if (headerBuf.length < addrOffset + 16) return;
      const parts = [];
      for (let i = 0; i < 16; i += 2) parts.push(headerBuf.readUInt16BE(addrOffset + i).toString(16));
      host = parts.join(':');
      addrOffset += 16;
    } else {
      cleanup();
      return;
    }
    const payload = headerBuf.subarray(addrOffset);
    headerDone = true;
    headerBuf = Buffer.alloc(0);

    tcp = net.connect({ host, port }, () => {
      // VLESS response header: [version, 0]
      if (ws.readyState === ws.OPEN) ws.send(Buffer.from([version, 0]));
      if (payload.length && tcp.writable) tcp.write(payload);
    });
    tcp.on('data', (d) => {
      if (ws.readyState === ws.OPEN) ws.send(d);
    });
    tcp.on('error', cleanup);
    tcp.on('close', cleanup);
    tcp.setTimeout(0);
  });

  ws.on('close', () => { if (tcp) tcp.destroy(); });
  ws.on('error', () => { if (tcp) tcp.destroy(); });
});

server.listen(PORT, () => {
  console.log(`listening on ${PORT}`);
});
