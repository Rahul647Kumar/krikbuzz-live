const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const crypto = require('crypto');
const url = require('url');
const db = require('./db');
const { stepMatch } = require('./simulator');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: '/ws' });

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const JWT_SECRET = process.env.JWT_SECRET || 'krikbuzz-super-secret-key';

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, key] = stored.split(':');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(key, 'hex'), Buffer.from(hash, 'hex'));
}

function createToken(user) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    exp: Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

function authMiddleware(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing or invalid token' });
  }
  try {
    const token = auth.split(' ')[1];
    const [header, payload, sig] = token.split('.');
    const expected = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${payload}`).digest('base64url');
    if (sig !== expected) return res.status(401).json({ error: 'Invalid token signature' });

    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (decoded.exp && Date.now() >= decoded.exp * 1000) {
      return res.status(401).json({ error: 'Token expired' });
    }
    req.user = decoded;
    next();
  } catch {
    return res.status(401).json({ error: 'Malformed token' });
  }
}

function formatBallRow(row) {
  return {
    type: 'ball',
    matchId: row.match_id,
    seq: row.seq,
    innings: row.innings,
    over: row.over_num,
    ballInOver: row.ball_in_over,
    runs: row.runs,
    extraRuns: row.extra_runs,
    extraType: row.extra_type,
    isWicket: Boolean(row.is_wicket),
    batter: row.batter,
    bowler: row.bowler,
    commentary: row.commentary,
    score: {
      runs: row.total_runs,
      wickets: row.total_wickets,
      overs: row.overs_text
    }
  };
}

// Health Check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Auth Routes
app.post('/api/auth/signup', (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'Name, email, and password are required' });
  }
  try {
    const passwordHash = hashPassword(password);
    const result = db.prepare('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)')
      .run(name.trim(), email.toLowerCase().trim(), passwordHash, 'fan');
    const user = { id: Number(result.lastInsertRowid), name: name.trim(), email: email.toLowerCase().trim(), role: 'fan' };
    res.status(201).json({ token: createToken(user), user });
  } catch (err) {
    if (err.message.includes('UNIQUE')) return res.status(409).json({ error: 'Email already registered' });
    res.status(500).json({ error: 'Signup failed' });
  }
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Email and password are required' });

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase().trim());
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }
  const safeUser = { id: user.id, name: user.name, email: user.email, role: user.role };
  res.json({ token: createToken(safeUser), user: safeUser });
});

// Matches & Balls REST Routes
app.get('/api/matches', (req, res) => {
  const matches = db.prepare('SELECT * FROM matches').all();
  res.json({ matches });
});

app.get('/api/matches/:id/balls', (req, res) => {
  const since = parseInt(req.query.since || '0', 10) || 0;
  const rows = db.prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
    .all(req.params.id, since);
  res.json({ balls: rows.map(formatBallRow) });
});

// Admin-only manual ball trigger
app.post('/api/matches/:id/simulate', authMiddleware, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin role required' });
  }
  const ball = stepMatch(req.params.id, broadcastBall);
  if (!ball) return res.status(404).json({ error: 'Match not found' });
  res.json({ ball });
});

// WebSocket Hub with Reconnection Replay (?matchId=demo&since=0)
function broadcastBall(matchId, payload) {
  const message = JSON.stringify(payload);
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN && client.matchId === matchId) {
      client.send(message);
    }
  });
}

wss.on('connection', (ws, req) => {
  const parsed = url.parse(req.url, true);
  const matchId = parsed.query.matchId || 'demo';
  const since = parseInt(parsed.query.since || '0', 10) || 0;

  ws.matchId = matchId;

  // Replay missed balls in order
  const missed = db.prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
    .all(matchId, since);
  for (const row of missed) {
    ws.send(JSON.stringify(formatBallRow(row)));
  }
});

// Run live demo match simulator every 3 seconds
setInterval(() => {
  stepMatch('demo', broadcastBall);
}, 3000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
