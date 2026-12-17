# AI Testing Harness

A containerized evaluation platform with a Next.js dashboard, a Node.js API,
scheduled hydration and evaluation workers, and PostgreSQL.

The original AWS Lambda handlers remain available, but the same application
logic can now run as ordinary containers on an Amazon Lightsail instance.

## Runtime layout

The production Compose deployment contains:

- `gateway`: Caddy reverse proxy and automatic HTTPS.
- `dashboard`: Next.js standalone server.
- `api`: evaluation-results API on the private Compose network.
- `worker`: one-shot runner and judge pipeline.
- `hydrate`: one-shot golden-task hydration process.

PostgreSQL should use a Lightsail managed database in production. The optional
`postgres` Compose profile is intended only for local development.

The browser uses `/api/v1/evaluations`, which is proxied internally to the API.
The dashboard and API therefore share one origin and do not require browser
CORS configuration.

### Prisma Composer service connection

The Composer dashboard keeps the same browser-facing
`GET /api/v1/evaluations?category=...` route. Its server calls the harness
through the typed `evaluationContract` RPC dependency; Composer provisions a
service key for that binding. The harness still serves `/health` and the
direct `/api/v1/evaluations` HTTP route, including CORS and OPTIONS handling.
Service keys protect the RPC endpoint, not those direct HTTP routes; restrict
access to the harness separately if needed. The dashboard's public URL
continues to use its raw HTTP exposure.

RPC rows use the direct API's JSON representation: timestamps are strings,
PostgreSQL numeric costs may be strings, and nullable columns remain null.
Database and RPC failures produce a 500 JSON error at the dashboard route.
Run the local RPC and proxy integration tests with:

```bash
node --import tsx --test apps/harness/src/test/rpc.test.ts
```

### Prisma Composer daily pipeline

The Composer graph includes one always-on cron scheduler and a separate runner.
Only their Composer-wired RPC binding can trigger it in a deployment; no public
HTTP trigger is added, and the dashboard's service key cannot trigger the
runner. Composer's local RPC mode does not enforce keys.

The installed cron module supports intervals, not calendar expressions. It
ticks every 60 seconds; the runner starts at the first tick at or after 02:00
UTC (normally within a minute). It accepts catch-up ticks only until 03:00 UTC,
so a deployment later in the day does not unexpectedly run the pipeline.
An outage or a busy worker throughout that window skips that day. Cron is
enabled only in Composer's `production` environment, not `dev` or previews.
The scheduler still runs in those environments: each deployment adds an
always-awake Compute service and periodic runner wakes, potentially increasing
charges. Successful pipelines also incur external model API costs.

Before the daily claim, the runner checks for hydrated tasks and runs hydration
once when none exist. The runner also performs this check on startup, so deploying
now may hydrate immediately instead of waiting for 02:00 UTC. If hydration fails,
no pipeline work is claimed and the same window's next tick may retry it.

The runner uses the existing pipeline advisory lock (shared with manual
workers) and a `scheduled_pipeline_runs` PostgreSQL table, keyed by UTC date.
`DB_URL` must provide session-affine PostgreSQL connections: transaction-mode
poolers do not safely preserve session advisory locks. Each date is claimed
before any paid work, so concurrent ticks, instances,
restarts and RPC retries do not launch another scheduled run. A failure or
interruption after claiming is **not retried automatically**; it may leave
partial results or a `started` row. Investigate logs and database state before
any manual recovery; deleting a claim can duplicate paid work. A database or
lock failure before claiming can be retried on another tick within the window.
The runner acknowledges the RPC before the pipeline finishes and keeps itself
awake for up to two hours; that guard's expiry does not cancel the pipeline.
Check runner logs and the table for completion, rather than treating an RPC
acknowledgement as success. A forced process termination can interrupt work.
The row is marked `failed` if any model inference fails, even if other
inferences succeed; error outputs may already have been judged and stored.

To update the **existing** Composer app, from the repository root:

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm --filter harness build
corepack pnpm --filter dashboard build
corepack pnpm exec prisma deploy list --name llm-evaluation
corepack pnpm exec prisma deploy --name llm-evaluation
corepack pnpm exec prisma deploy list --name llm-evaluation
corepack pnpm exec prisma service logs llm-evaluation.cron.runner --project llm-evaluation --tail 100
corepack pnpm exec prisma service logs llm-evaluation.cron.scheduler --project llm-evaluation --tail 100
```

`llm-evaluation` is the name reflected in the existing local Composer
artifacts; verify the first list identifies the intended production app before
deploying. Using a different name creates a separate app. Existing platform
secrets (`DB_URL`, `ALLOWED_ORIGIN`, `TAVILY_API_KEY`, `OPENROUTER_API_KEY`)
must be present. Deploy outside the 02:00–03:00 UTC window and disable any
external/legacy schedulers using the same database before deploying: the old
in-process scheduler does not record daily claims. After deployment verify
`scheduler_enabled: false` in the harness logs and observe the next scheduled
run; no manual RPC invocation is needed. A log saying the old scheduler
started at 20:32 UTC with `0 2 * * *` does not imply it has already missed
that day's 02:00 tick.

Run the isolated tests without executing a pipeline:

```bash
node --import tsx --test apps/harness/src/test/schedule.test.ts apps/harness/src/test/scheduled-input.test.ts apps/harness/src/test/scheduled-status.test.ts apps/harness/src/test/scheduler-config.test.ts
```

## Local container development

Copy the environment template and replace the placeholder API keys:

```bash
cp .env.example .env
```

Keep these local database values:

```dotenv
DB_HOST=postgres
DB_SSL_MODE=disable
SITE_ADDRESS=http://localhost
```

Build and start the web application, API, and local PostgreSQL database:

```bash
docker compose -f docker/compose.yaml --profile local up --build
```

Open `http://localhost`. The API health endpoint is available through the
gateway at `http://localhost/api/v1/evaluations?category=All`.

Hydrate the golden tasks in a separate terminal:

```bash
docker compose -f docker/compose.yaml run --rm hydrate
```

Run one evaluation pipeline:

```bash
docker compose -f docker/compose.yaml run --rm worker
```

The pipeline selects ten least-recently-evaluated hydrated tasks. Runner model
requests are started at no more than twenty requests per minute by default.
Set `RUNNER_REQUESTS_PER_MINUTE` to change that limit.

## Lightsail deployment

### 1. Create the database

Create a Lightsail managed PostgreSQL database in the same AWS Region as the
instance. Keep public mode disabled for normal application access.

Apply the existing schema by starting the API once, or use `psql` explicitly.
The schema retains these application tables:

- `golden_tasks`
- `evaluation_batches`
- `evaluation_results`

To migrate existing data, use `pg_dump` against the current database and
restore it into Lightsail PostgreSQL before enabling the worker.

### 2. Create the instance

Create an Ubuntu Lightsail instance, attach a static IP, and allow inbound TCP
ports 22, 80, and 443 in the Lightsail firewall. Install Docker Engine and the
Docker Compose plugin, then clone this repository into `/opt/evaluation`.

### 3. Configure production values

Create `/opt/evaluation/.env`:

```dotenv
NODE_ENV=production
DB_HOST=your-lightsail-database-endpoint
DB_PORT=5432
DB_NAME=evaluationdevdb
DB_USER=evaladmin
DB_PASSWORD=replace-with-the-database-password
DB_SSL_MODE=require
DB_POOL_MAX=5

TAVILY_API_KEY=replace-me
OPENROUTER_API_KEY=replace-me
GEMINI_API_KEY=
OPENAI_API_KEY=

RUNNER_REQUESTS_PER_MINUTE=20
SITE_ADDRESS=evaluations.example.com
```

Protect the file:

```bash
sudo chown root:root /opt/evaluation/.env
sudo chmod 600 /opt/evaluation/.env
```

The Lightsail deployment reads credentials directly from environment
variables. Lambda deployments can continue using `DB_SECRET_ARN` and
`API_KEYS_SECRET_ARN` with the AWS Parameters and Secrets Lambda Extension.

### 4. Start the application

From `/opt/evaluation`:

```bash
sudo docker compose -f docker/compose.yaml up -d --build gateway dashboard api
sudo docker compose -f docker/compose.yaml ps
sudo docker compose -f docker/compose.yaml logs --tail=100 api
```

Create a DNS `A` record for `SITE_ADDRESS` pointing to the instance's static
IP. Caddy obtains and renews the HTTPS certificate after DNS resolves and ports
80 and 443 are reachable.

### 5. Initial hydrate and scheduled pipeline

Run hydration once during initial deployment:

```bash
sudo docker compose -f docker/compose.yaml run --rm hydrate
```

The built-in scheduler is enabled by default outside Composer. Optionally
configure it in `/opt/evaluation/.env`:

```dotenv
ENABLE_PIPELINE_SCHEDULER=true
PIPELINE_CRON=0 2 * * *
```

Set `ENABLE_PIPELINE_SCHEDULER=false` to disable it. The API process runs the
pipeline on the cron schedule (UTC). This in-process scheduler is for an
always-running local or container process, not sleeping Prisma Compute. Composer deployments
ignore `ENABLE_PIPELINE_SCHEDULER` and `PIPELINE_CRON` and use the scheduler
above. The Composer runner hydrates automatically if no hydrated tasks exist;
there is no separate initial-hydration flag. `RUN_INITIAL_HYDRATE` is not read
by the Composer runner.

The current harness also requires a Composer-serialized `COMPOSER_INPUT` for
its service configuration, including outside Composer; the environment
variables shown above alone do not supply that input.

The worker takes a PostgreSQL advisory lock before running. A second worker
started accidentally will exit without duplicating the campaign.

## Non-container development

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm --filter harness build
pnpm --filter dashboard build
pnpm --filter harness test
```

Run the API locally with:

```bash
pnpm --filter harness dev
```
