const db = require('./db');

const BATTERS = ['R. Sharma', 'V. Kohli', 'S. Yadav', 'H. Pandya', 'R. Pant', 'R. Jadeja'];
const BOWLERS = ['P. Cummins', 'M. Starc', 'J. Hazlewood', 'A. Zampa', 'G. Maxwell'];

const OUTCOMES = [
  { runs: 0, extra: 0, extraType: null, wicket: 0, text: 'Good length delivery, defended solidly back to the bowler.' },
  { runs: 1, extra: 0, extraType: null, wicket: 0, text: 'Tapped into the gap at cover for a quick single.' },
  { runs: 2, extra: 0, extraType: null, wicket: 0, text: 'Driven through mid-wicket, good running between the wickets for two!' },
  { runs: 4, extra: 0, extraType: null, wicket: 0, text: 'FOUR! Cracked past point, races away to the boundary!' },
  { runs: 6, extra: 0, extraType: null, wicket: 0, text: 'SIX! High and handsome over long-on, into the stands!' },
  { runs: 0, extra: 1, extraType: 'WD', wicket: 0, text: 'Wide ball down the leg side, extra run added.' },
  { runs: 0, extra: 0, extraType: null, wicket: 1, text: 'OUT! Clean bowled! Timber disturbed and the crowd goes silent!' }
];

function formatOvers(legalBalls) {
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrent = legalBalls % 6;
  return `${completedOvers}.${ballsInCurrent}`;
}

function getBucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

function calculatePredictionPoints(predicted, actualBucket) {
  if (predicted === actualBucket) return 10;
  const order = ['0-5', '6-10', '11+'];
  const diff = Math.abs(order.indexOf(predicted) - order.indexOf(actualBucket));
  return diff === 1 ? 3 : 0;
}

function settleOverPredictions(matchId, innings, completedOverNum) {
  const overBalls = db.prepare(`
    SELECT runs, extra_runs FROM balls
    WHERE match_id = ? AND innings = ? AND over_num = ?
  `).all(matchId, innings, completedOverNum);

  const totalOverRuns = overBalls.reduce((sum, b) => sum + b.runs + b.extra_runs, 0);
  const actualBucket = getBucketForRuns(totalOverRuns);

  const pending = db.prepare(`
    SELECT * FROM predictions
    WHERE match_id = ? AND innings = ? AND over_num = ? AND settled = 0
  `).all(matchId, innings, completedOverNum);

  for (const pred of pending) {
    const pts = calculatePredictionPoints(pred.bucket, actualBucket);
    db.prepare('UPDATE predictions SET settled = 1, points_awarded = ? WHERE id = ?').run(pts, pred.id);
    if (pts > 0) {
      db.prepare('UPDATE users SET points = points + ? WHERE id = ?').run(pts, pred.user_id);
    }
  }
}

function stepMatch(matchId = 'demo', broadcastFn = null) {
  let match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
  if (!match) return null;

  // Reset match in a continuous loop after 5 overs (30 legal balls) or 10 wickets
  if (match.legal_balls >= 30 || match.wickets >= 10) {
    db.prepare('DELETE FROM balls WHERE match_id = ?').run(matchId);
    db.prepare('DELETE FROM predictions WHERE match_id = ?').run(matchId);
    db.prepare(`
      UPDATE matches SET innings = 1, runs = 0, wickets = 0, legal_balls = 0, status = 'LIVE'
      WHERE id = ?
    `).run(matchId);
    match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
  }

  const lastSeqRow = db.prepare('SELECT MAX(seq) as maxSeq FROM balls WHERE match_id = ?').get(matchId);
  const nextSeq = (lastSeqRow?.maxSeq || 0) + 1;

  const outcome = OUTCOMES[Math.floor(Math.random() * OUTCOMES.length)];
  const isLegal = outcome.extraType !== 'WD';
  const newLegalBalls = match.legal_balls + (isLegal ? 1 : 0);
  const newRuns = match.runs + outcome.runs + outcome.extra;
  const newWickets = match.wickets + outcome.wicket;

  const overNum = Math.floor(match.legal_balls / 6) + 1;
  const ballInOver = (match.legal_balls % 6) + (isLegal ? 1 : 0);
  const oversText = formatOvers(newLegalBalls);

  const batter = BATTERS[newWickets % BATTERS.length];
  const bowler = BOWLERS[(overNum - 1) % BOWLERS.length];
  const commentary = `${bowler} to ${batter}: ${outcome.text}`;

  db.prepare(`
    UPDATE matches SET runs = ?, wickets = ?, legal_balls = ? WHERE id = ?
  `).run(newRuns, newWickets, newLegalBalls, matchId);

  db.prepare(`
    INSERT INTO balls (
      match_id, seq, innings, over_num, ball_in_over, runs, extra_runs, extra_type,
      is_wicket, batter, bowler, commentary, total_runs, total_wickets, overs_text
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    matchId, nextSeq, match.innings, overNum, ballInOver, outcome.runs, outcome.extra, outcome.extraType,
    outcome.wicket, batter, bowler, commentary, newRuns, newWickets, oversText
  );

  // Settle predictions when an over finishes (every 6th legal ball)
  if (isLegal && newLegalBalls % 6 === 0) {
    settleOverPredictions(matchId, match.innings, overNum);
  }

  const ballEvent = {
    type: 'ball',
    matchId,
    seq: nextSeq,
    innings: match.innings,
    over: overNum,
    ballInOver,
    runs: outcome.runs,
    extraRuns: outcome.extra,
    extraType: outcome.extraType,
    isWicket: Boolean(outcome.wicket),
    batter,
    bowler,
    commentary,
    score: {
      runs: newRuns,
      wickets: newWickets,
      overs: oversText,
      runRate: newLegalBalls > 0 ? Number(((newRuns / newLegalBalls) * 6).toFixed(2)) : 0
    }
  };

  if (broadcastFn) broadcastFn(matchId, ballEvent);
  return ballEvent;
}

module.exports = { stepMatch };
