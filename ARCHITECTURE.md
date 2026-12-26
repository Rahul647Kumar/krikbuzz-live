# System Architecture — Krikbuzz Live

## 1. High-Level Flow
[Browser (HTML/CSS/JS)] <---> [Node.js + Express + WebSocket Server] <---> [SQLite (krikbuzz.db)]
                                          ^
                                          |
                              [3s Live Ball Simulator]

## 2. Data Model
- **users**: `id`, `name`, `email` (UNIQUE), `password_hash`, `role` (`fan`/`admin`), `points`
- **matches**: `id` (`demo`), `title`, `team_a`, `team_b`, `status`, `innings`, `runs`, `wickets`, `legal_balls`
- **balls**: `id`, `match_id`, `seq` (UNIQUE per match), `innings`, `over_num`, `ball_in_over`, `runs`, `extra_runs`, `is_wicket`, `batter`, `bowler`, `commentary`
- **predictions**: `id`, `user_id`, `match_id`, `innings`, `over_num`, `bucket` — `UNIQUE(user_id, match_id, innings, over_num)` prevents duplicate entries
- **chat_messages**: `id`, `match_id`, `user_id`, `user_name`, `text`, `created_at`

## 3. Key Trade-offs
- **Native `ws` over Socket.IO:** Chosen to strictly honor the `/ws?matchId=<id>&since=<seq>` contract with minimal framing overhead.
- **Built-in `node:sqlite`:** Zero external database setup while supporting ACID transactions and `UNIQUE` constraints for prediction locking.
- **Deterministic Grounded Fallback for `/ask`:** Ensures zero hallucination even when external LLM API keys are absent.
