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

function stepMatch(matchId = 'demo', broadcastFn = null) {
  let match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
  if (!match) return null;

  // Reset match in a continuous loop after 5 overs (30 legal balls) or 10 wickets
  if (match.legal_balls >= 30 || match.wickets >= 10) {
    db.prepare('DELETE FROM balls WHERE match_id = ?').run(matchId);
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
