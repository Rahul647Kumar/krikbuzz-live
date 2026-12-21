const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: '/ws' });

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Required health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'info', message: 'Connected to Krikbuzz Live' }));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
