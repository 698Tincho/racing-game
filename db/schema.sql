-- The leaderboard's database (Postgres: Neon when published, Postgres.app on your Mac).
-- The API runs this itself before its first query (api/_db.ts), so a new database needs no setup.
-- Safe to run more than once: it only creates what's missing.
--   npm run db:schema         (local, .env.local)
--   npm run db:schema:prod    (Neon, .env.production)

-- Each browser's best qualifying lap on each track. No accounts: a browser is a random id it
-- keeps in localStorage, so one person doesn't fill the board, and the nickname is just a label.
create table if not exists laps (
  id          bigint generated always as identity primary key,
  track_id    text not null,                       -- the track and its physics version, e.g. 'lider-7'
  device_id   uuid not null,                       -- the browser's random id, never shown
  nickname    text not null check (char_length(nickname) between 3 and 12),
  time_ms     integer not null check (time_ms > 0),
  sectors_ms  integer[] not null,                  -- S1, S2, S3: they add up to time_ms
  car_id      text not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),  -- when this browser last improved
  unique (track_id, device_id)                     -- one row per browser and track
);

-- The board: fastest first, per track.
create index if not exists laps_board_idx on laps (track_id, time_ms, updated_at);

-- Submissions, to slow down anyone hammering the API. Only a salted hash of the address is kept,
-- never the address itself, and rows go after a day.
create table if not exists lap_attempts (
  id      bigint generated always as identity primary key,
  ip_hash text not null,
  at      timestamptz not null default now()
);

create index if not exists lap_attempts_ip_idx on lap_attempts (ip_hash, at);

-- Qualifying runs: the game asks for one when a run starts, and a lap is only taken with an unused
-- one that's old enough for the whole run (the out-lap and every lap). So a lap can't be made up
-- and sent straight from the console: it takes as long as driving it. Rows go after a day.
create table if not exists runs (
  id          uuid primary key default gen_random_uuid(),
  track_id    text not null,
  device_id   uuid not null,
  ip_hash     text not null,                       -- to cap how many open runs one address holds
  started_at  timestamptz not null default now(),
  used_at     timestamptz                          -- set when a lap from this run is taken
);

create index if not exists runs_ip_idx on runs (ip_hash, started_at);

-- Laps driven again on the server from the run's recorded keys (api/_check.ts), to see whether they
-- come out the same. Only a note: it doesn't change the board. `npm run board -- checks` lists them.
-- Rows go after 90 days, except for laps that are still on the board.
create table if not exists lap_checks (
  id          bigint generated always as identity primary key,
  run_id      uuid not null,
  track_id    text not null,
  device_id   uuid not null,
  nickname    text not null,
  claimed_ms  integer not null,                    -- the lap time the browser sent
  status      text not null,                       -- checking, match, different, unfinished, no recording, bad recording, error
  replay_ms   integer,                             -- the best lap when driven again
  run_ms      integer,                             -- how long the recorded run is in game time...
  elapsed_ms  integer not null,                    -- ...and how long it took by the server's clock, results screen included
  browser     text not null,                       -- chrome, safari, firefox or other: they could round differently
  recording   text,
  created_at  timestamptz not null default now()
);

create index if not exists lap_checks_created_idx on lap_checks (created_at);
