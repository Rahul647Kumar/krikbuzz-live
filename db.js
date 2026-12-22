const { DatabaseSync } = require('node:sqlite');
const path = require('path');

const db = new DatabaseSync(path.join(__dirname, 'krikbuzz.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'fan',
    points INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    team_a TEXT NOT NULL,
    team_b TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'LIVE',
    innings INTEGER NOT NULL DEFAULT 1,
    runs INTEGER NOT NULL DEFAULT 0,
    wickets INTEGER NOT NULL DEFAULT 0,
    legal_balls INTEGER NOT NULL DEFAULT 0,
    target INTEGER DEFAULT NULL
  );

  CREATE TABLE IF NOT EXISTS balls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    innings INTEGER NOT NULL,
    over_num INTEGER NOT NULL,
    ball_in_over INTEGER NOT NULL,
    runs INTEGER NOT NULL,
    extra_runs INTEGER NOT NULL DEFAULT 0,
    extra_type TEXT DEFAULT NULL,
    is_wicket INTEGER NOT NULL DEFAULT 0,
    batter TEXT NOT NULL,
    bowler TEXT NOT NULL,
    commentary TEXT NOT NULL,
    total_runs INTEGER NOT NULL,
    total_wickets INTEGER NOT NULL,
    overs_text TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(match_id, seq)
  );

  CREATE TABLE IF NOT EXISTS predictions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    match_id TEXT NOT NULL,
    innings INTEGER NOT NULL,
    over_num INTEGER NOT NULL,
    bucket TEXT NOT NULL,
    settled INTEGER NOT NULL DEFAULT 0,
    points_awarded INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, match_id, innings, over_num)
  );

  CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    user_name TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
`);

const demoMatch = db.prepare('SELECT id FROM matches WHERE id = ?').get('demo');
if (!demoMatch) {
  db.prepare(`
    INSERT INTO matches (id, title, team_a, team_b, status, innings, runs, wickets, legal_balls)
    VALUES ('demo', 'IND vs AUS - T20 Live Clash', 'IND', 'AUS', 'LIVE', 1, 0, 0, 0)
  `).run();
}

module.exports = db;
