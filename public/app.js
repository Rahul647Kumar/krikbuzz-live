let lastSeq = 0;
let currentOver = 1;
let recentBalls = [];
let token = localStorage.getItem('kb_token') || '';
let currentUser = JSON.parse(localStorage.getItem('kb_user') || 'null');

function updateAuthUI() {
  const loggedOut = document.getElementById('logged-out-view');
  const loggedIn = document.getElementById('logged-in-view');
  if (token && currentUser) {
    loggedOut.classList.add('hidden');
    loggedIn.classList.remove('hidden');
    document.getElementById('user-display').textContent = currentUser.name + ' (' + currentUser.role + ')';
  } else {
    loggedOut.classList.remove('hidden');
    loggedIn.classList.add('hidden');
  }
}

async function handleAuth(type) {
  const name = document.getElementById('auth-name').value;
  const email = document.getElementById('auth-email').value;
  const password = document.getElementById('auth-password').value;
  const msgEl = document.getElementById('auth-msg');

  const endpoint = type === 'signup' ? '/api/auth/signup' : '/api/auth/login';
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password })
  });
  const data = await res.json();
  if (!res.ok) {
    msgEl.textContent = data.error || 'Authentication failed';
    return;
  }
  token = data.token;
  currentUser = data.user;
  localStorage.setItem('kb_token', token);
  localStorage.setItem('kb_user', JSON.stringify(currentUser));
  msgEl.textContent = '';
  updateAuthUI();
}

function logout() {
  token = '';
  currentUser = null;
  localStorage.removeItem('kb_token');
  localStorage.removeItem('kb_user');
  updateAuthUI();
}

function renderBall(ball) {
  if (ball.seq <= lastSeq) return;
  lastSeq = ball.seq;
  currentOver = ball.over;

  document.getElementById('score-runs').textContent = ball.score.runs;
  document.getElementById('score-wickets').textContent = ball.score.wickets;
  document.getElementById('score-overs').textContent = ball.score.overs;
  if (ball.score.runRate !== undefined) {
    document.getElementById('score-crr').textContent = ball.score.runRate;
  }
  document.getElementById('curr-batter').textContent = ball.batter;
  document.getElementById('curr-bowler').textContent = ball.bowler;
  document.getElementById('target-over').textContent = 'Over ' + (currentOver + 1);

  // Update recent 6 balls chips
  const label = ball.isWicket ? 'W' : (ball.extraType ? ball.extraType : String(ball.runs));
  recentBalls.push({ label, runs: ball.runs, isWicket: ball.isWicket });
  if (recentBalls.length > 6) recentBalls.shift();

  const chipsContainer = document.getElementById('recent-balls');
  chipsContainer.innerHTML = recentBalls.map(b => {
    let cls = 'ball-chip';
    if (b.isWicket) cls += ' wicket';
    else if (b.runs === 4) cls += ' four';
    else if (b.runs === 6) cls += ' six';
    return '<div class="' + cls + '">' + b.label + '</div>';
  }).join('');

  // Prepend commentary
  const feed = document.getElementById('commentary-feed');
  const item = document.createElement('div');
  item.className = 'feed-item';
  item.innerHTML = '<strong>[' + ball.over + '.' + ball.ballInOver + ']</strong> ' + ball.commentary;
  feed.prepend(item);
}

function appendChat(msg) {
  const box = document.getElementById('chat-box');
  const div = document.createElement('div');
  div.className = 'feed-item';
  div.innerHTML = '<strong>' + msg.userName + ':</strong> ' + msg.text;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

function connectWebSocket() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(proto + '//' + location.host + '/ws?matchId=demo&since=' + lastSeq);
  const badge = document.getElementById('ws-status');

  ws.onopen = () => {
    badge.textContent = '● Live Connected';
    badge.classList.add('connected');
  };

  ws.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (data.type === 'ball') renderBall(data);
    else if (data.type === 'chat') appendChat(data);
  };

  ws.onclose = () => {
    badge.textContent = 'Reconnecting...';
    badge.classList.remove('connected');
    setTimeout(connectWebSocket, 2000);
  };
}

async function submitPrediction(bucket) {
  const msgEl = document.getElementById('pred-msg');
  if (!token) {
    msgEl.textContent = 'Please login first to predict!';
    return;
  }
  const targetOver = currentOver + 1;
  const res = await fetch('/api/matches/demo/predictions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + token
    },
    body: JSON.stringify({ innings: 1, over: targetOver, bucket })
  });
  const data = await res.json();
  msgEl.textContent = res.ok
    ? 'Locked in "' + bucket + '" for Over ' + targetOver + '!'
    : (data.error || 'Prediction failed');
}

async function loadLeaderboard() {
  const res = await fetch('/api/matches/demo/leaderboard');
  const data = await res.json();
  const list = document.getElementById('leaderboard-list');
  if (!data.leaderboard || data.leaderboard.length === 0) return;
  list.innerHTML = data.leaderboard.map((u, idx) =>
    '<li><span>#' + (idx + 1) + ' ' + u.name + '</span><strong>' + u.points + ' pts</strong></li>'
  ).join('');
}

async function sendChat() {
  const input = document.getElementById('chat-input');
  const msgEl = document.getElementById('chat-msg');
  const text = input.value.trim();
  if (!text) return;
  if (!token) {
    msgEl.textContent = 'Please login to chat.';
    return;
  }
  const res = await fetch('/api/matches/demo/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + token
    },
    body: JSON.stringify({ text })
  });
  const data = await res.json();
  if (!res.ok) {
    msgEl.textContent = data.error || 'Message blocked';
    return;
  }
  msgEl.textContent = '';
  input.value = '';
}

async function askMatch() {
  const input = document.getElementById('ask-input');
  const ansBox = document.getElementById('ai-answer');
  const question = input.value.trim();
  if (!question) return;
  ansBox.textContent = 'Checking live match data...';
  const res = await fetch('/api/matches/demo/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question })
  });
  const data = await res.json();
  ansBox.textContent = data.answer || data.error;
}

// Initialize app
updateAuthUI();
connectWebSocket();
loadLeaderboard();
setInterval(loadLeaderboard, 10000);
