# Krikbuzz Live — Real-Time AI Cricket Match Centre

A mobile-first, real-time cricket match centre featuring live ball-by-ball WebSocket streaming with reconnection replay, over-by-over fan predictions with transactional lock guarantees, moderated fan chat, and grounded match Q&A.

## Tech Stack
- **Frontend:** HTML5, CSS3 (Mobile-First Dark Theme), Vanilla JavaScript (`WebSocket` client with automatic sequence tracking)
- **Backend:** Node.js (v22+), Express, Native WebSockets (`ws`)
- **Database:** Built-in SQLite (`node:sqlite`) with `UNIQUE` constraints for idempotent over predictions
- **Security & Auth:** Custom HMAC-SHA256 JWT tokens & `crypto.scryptSync` password hashing with Role-Based Access Control (`fan` vs `admin`)

## Key Engineering Decisions
1. **Reconnection Replay (`since=<seq>`):** Every ball is persisted with a monotonically increasing sequence number (`seq`) per match. When a client reconnects via `/ws?matchId=demo&since=14`, the server queries `seq > 14 ORDER BY seq ASC` and replays missed events before streaming live deliveries.
2. **Prediction Locking & Auto-Settlement:** Predictions are rejected once the target over starts (`HTTP 409`). A database `UNIQUE(user_id, match_id, innings, over_num)` constraint prevents duplicate submissions. Points (`10` exact, `3` adjacent) are automatically settled on the 6th legal delivery of each over.
3. **Chat Safety & Rate Limiting:** Enforces a sliding window of 5 messages per 10 seconds (`HTTP 429`) and blocks abusive/spam payloads (`HTTP 422`).
4. **Grounded Q&A (Zero Hallucination):** Queries only live database match state and recent deliveries, refusing out-of-scope queries when data is unavailable.

## Running Locally
```bash
npm install
npm start
# In a second terminal, run contract & 50-client load tests:
npm test
```

## AI Usage & Engineering Judgment
- **Where AI helped:** Scaffolding Express route boilerplate, CSS dark-theme layout variables, and load-test harnesses.
- **Manual debugging & refinements:** Fixed template-literal escaping issues, enforced strict over-lock boundary checks (`ballsInCurrentOver > 0`), and designed deterministic fallback grounding so Q&A never fabricates stats without external LLM keys.

## Scaling to 100,000 Concurrent Fans
- **First bottleneck:** Single-process Node.js event loop memory/CPU for WebSocket fan-out and single-file SQLite write locking.
- **Production upgrade:** Replace SQLite with PostgreSQL (read replicas for `/balls` and `/leaderboard`), introduce Redis Pub/Sub to broadcast ball events across horizontally scaled stateless Node.js WebSocket nodes behind a load balancer, and offload AI commentary to an asynchronous worker queue.
