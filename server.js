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
  return salt + ':' + hash;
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
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(header + '.' + payload).digest('base64url');
  return header + '.' + payload + '.' + sig;
}

function authMiddleware(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing or invalid token' });
  }
  try {
    const token = auth.split(' ')[1];
    const [header, payload, sig] = token.split('.');
    const expected = crypto.createHmac('sha256', JWT_SECRET).update(header + '.' + payload).digest('base64url');
    if (sig !== expected) return res.status(401).json({ error: 'Invalid token signature' });

    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (decoded.exp && Date.now() >= decoded.exp * 1000) {
      return res.status(401).json({ error: 'Token expired' });
    }
    req.user = decoded;
    next();
  } catch (e) {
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

// 1. Health Check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

// 2. Auth Routes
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

// 3. Matches & Balls Routes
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

app.post('/api/matches/:id/simulate', authMiddleware, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin role required' });
  }
  const ball = stepMatch(req.params.id, broadcastEvent);
  if (!ball) return res.status(404).json({ error: 'Match not found' });
  res.json({ ball });
});
// 4. Over Predictions & Leaderboard
const VALID_BUCKETS = ['0-5', '6-10', '11+'];

app.post('/api/matches/:id/predictions', authMiddleware, (req, res) => {
  const { innings = 1, over, bucket } = req.body;
  if (!over || !VALID_BUCKETS.includes(bucket)) {
    return res.status(400).json({ error: 'Valid over and bucket (0-5, 6-10, 11+) required' });
  }

  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(req.params.id);
  if (!match) return res.status(404).json({ error: 'Match not found' });

  const currentOver = Math.floor(match.legal_balls / 6) + 1;
  const ballsInCurrentOver = match.legal_balls % 6;
  if (innings < match.innings || over < currentOver || (over === currentOver && ballsInCurrentOver > 0)) {
    return res.status(409).json({ error: 'Over has already started or finished; predictions locked' });
  }

  try {
    const result = db.prepare(
      'INSERT INTO predictions (user_id, match_id, innings, over_num, bucket) VALUES (?, ?, ?, ?, ?)'
    ).run(req.user.id, req.params.id, innings, over, bucket);

    res.status(201).json({
      prediction: { id: Number(result.lastInsertRowid), matchId: req.params.id, innings, over, bucket }
    });
  } catch (err) {
    if (err.message.includes('UNIQUE')) {
      return res.status(409).json({ error: 'You have already submitted a prediction for this over' });
    }
    res.status(500).json({ error: 'Failed to save prediction' });
  }
});

app.get('/api/matches/:id/leaderboard', (req, res) => {
  const leaderboard = db.prepare(
    'SELECT id, name, points FROM users ORDER BY points DESC, id ASC LIMIT 20'
  ).all();
  res.json({ leaderboard });
});

// 5. Fan Chat with Rate Limit & Moderation (HTTP 422)
const chatRateMap = new Map();
const BANNED_PATTERNS = /\b(abuse|spam|scam|idiot|stupid|loser|buy now|free money|http:\/\/|https:\/\/)\b/i;

app.get('/api/matches/:id/chat', (req, res) => {
  const messages = db.prepare(
    'SELECT id, user_name as userName, text, created_at as createdAt FROM chat_messages WHERE match_id = ? ORDER BY id DESC LIMIT 30'
  ).all(req.params.id).reverse();
  res.json({ messages });
});

app.post('/api/matches/:id/chat', authMiddleware, (req, res) => {
  const text = (req.body.text || '').trim();
  if (!text) return res.status(400).json({ error: 'Message text is required' });

  const now = Date.now();
  const timestamps = (chatRateMap.get(req.user.id) || []).filter(t => now - t < 10000);
  if (timestamps.length >= 5) {
    return res.status(429).json({ error: 'Rate limit exceeded: max 5 messages per 10 seconds' });
  }
  timestamps.push(now);
  chatRateMap.set(req.user.id, timestamps);

  if (BANNED_PATTERNS.test(text)) {
    return res.status(422).json({ error: 'Message blocked by moderation policy' });
  }

  const result = db.prepare(
    'INSERT INTO chat_messages (match_id, user_id, user_name, text) VALUES (?, ?, ?, ?)'
  ).run(req.params.id, req.user.id, req.user.name, text);

  const msgEvent = {
    type: 'chat',
    id: Number(result.lastInsertRowid),
    matchId: req.params.id,
    userName: req.user.name,
    text,
    createdAt: new Date().toISOString()
  };

  broadcastEvent(req.params.id, msgEvent);
  res.status(201).json({ message: msgEvent });
});

// 6. Grounded "Ask the Match" AI Endpoint (Zero Hallucination)
app.post('/api/matches/:id/ask', (req, res) => {
  const question = (req.body.question || '').trim();
  if (!question) return res.status(400).json({ error: 'Question is required' });

  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(req.params.id);
  if (!match) return res.status(404).json({ error: 'Match not found' });

  const recentBalls = db.prepare(
    'SELECT seq, over_num, ball_in_over, runs, extra_runs, extra_type, is_wicket, batter, bowler, commentary FROM balls WHERE match_id = ? ORDER BY seq DESC LIMIT 6'
  ).all(req.params.id);

  const overs = Math.floor(match.legal_balls / 6) + '.' + (match.legal_balls % 6);
  const runRate = match.legal_balls > 0 ? ((match.runs / match.legal_balls) * 6).toFixed(2) : '0.00';

  const q = question.toLowerCase();
  const lastBall = recentBalls[0];
  let answer = match.title + ': ' + match.team_a + ' is at ' + match.runs + '/' + match.wickets + ' in ' + overs + ' overs (Run Rate: ' + runRate + ').';

  if (q.includes('score') || q.includes('run')) {
    answer = 'Current score is ' + match.runs + '/' + match.wickets + ' after ' + overs + ' overs (CRR: ' + runRate + ').';
  } else if (q.includes('wicket')) {
    answer = match.wickets + ' wicket(s) have fallen so far in ' + overs + ' overs.';
  } else if (q.includes('last') || q.includes('ball') || q.includes('batter') || q.includes('bowler')) {
    answer = lastBall
      ? 'Last ball (' + lastBall.over_num + '.' + lastBall.ball_in_over + '): ' + lastBall.commentary
      : 'No balls have been bowled yet in this innings.';
  } else if (!q.includes('match') && !q.includes('over') && !q.includes('rate') && !q.includes('status')) {
    answer = 'I do not have enough match data to answer that.';
  }

  res.json({ answer });
});

// WebSocket Broadcast & Reconnection Replay
function broadcastEvent(matchId, payload) {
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

  const missed = db.prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
    .all(matchId, since);
  for (const row of missed) {
    ws.send(JSON.stringify(formatBallRow(row)));
  }
});

// Live 3-second simulator loop
setInterval(() => {
  stepMatch('demo', broadcastEvent);
}, 3000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('Server running on http://localhost:' + PORT);
});
