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

### 5. Schedule the worker

First run both jobs manually and inspect their logs:

```bash
sudo docker compose -f docker/compose.yaml run --rm hydrate
sudo docker compose -f docker/compose.yaml run --rm worker
```

Then add the daily pipeline to root's crontab with `sudo crontab -e`:

```cron
0 2 * * * cd /opt/evaluation && /usr/bin/docker compose -f docker/compose.yaml run --rm worker >> /var/log/evaluation-worker.log 2>&1
```

Hydration remains a separate, deliberate operation. Schedule it independently
only if refreshing all source contexts every day is desired.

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
