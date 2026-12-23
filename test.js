const assert = require('assert');
const WebSocket = require('ws');

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const WS_URL = BASE_URL.replace('http', 'ws') + '/ws?matchId=demo&since=0';

async function runTests() {
  console.log('1. Testing GET /api/health...');
  const healthRes = await fetch(BASE_URL + '/api/health');
  assert.strictEqual(healthRes.status, 200);
  const health = await healthRes.json();
  assert.strictEqual(health.status, 'ok');
  console.log('   PASS: Health check OK');

  console.log('2. Testing Auth Signup & Login...');
  const email = 'fan_' + Date.now() + '@test.com';
  const signupRes = await fetch(BASE_URL + '/api/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Test Fan', email, password: 'Password123' })
  });
  assert.strictEqual(signupRes.status, 201);
  const signupData = await signupRes.json();
  assert.ok(signupData.token);
  const token = signupData.token;
  console.log('   PASS: Signup & JWT issued');

  console.log('3. Testing Role Guard (Fan cannot call /simulate)...');
  const simRes = await fetch(BASE_URL + '/api/matches/demo/simulate', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + token }
  });
  assert.strictEqual(simRes.status, 403);
  console.log('   PASS: Non-admin blocked with 403');

  console.log('4. Testing Chat Moderation (HTTP 422 on spam/abuse)...');
  const modRes = await fetch(BASE_URL + '/api/matches/demo/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + token
    },
    body: JSON.stringify({ text: 'Click http://spam-link.com for free money' })
  });
  assert.strictEqual(modRes.status, 422);
  console.log('   PASS: Moderation blocked spam with 422');

  console.log('5. Testing Grounded Ask the Match (Zero Hallucination)...');
  const askRes = await fetch(BASE_URL + '/api/matches/demo/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'Who won the 1992 World Cup?' })
  });
  assert.strictEqual(askRes.status, 200);
  const askData = await askRes.json();
  assert.strictEqual(askData.answer, 'I do not have enough match data to answer that.');
  console.log('   PASS: Out-of-context question safely refused');

  console.log('6. Testing 50 Concurrent WebSocket Clients...');
  const clients = [];
  await Promise.all(
    Array.from({ length: 50 }, () => new Promise((resolve, reject) => {
      const ws = new WebSocket(WS_URL);
      ws.on('open', () => {
        clients.push(ws);
        resolve();
      });
      ws.on('error', reject);
    }))
  );
  assert.strictEqual(clients.length, 50);
  clients.forEach((ws) => ws.close());
  console.log('   PASS: All 50 concurrent WebSocket clients connected cleanly');

  console.log('\nALL CONTRACT & LOAD TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
