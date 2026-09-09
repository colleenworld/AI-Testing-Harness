import { Pool, type PoolConfig } from 'pg'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { logger } from './logger'
import { schema } from './schema'
import { loadDatabaseCredentials } from './secret'

let pool: Pool | undefined

export async function getPool(): Promise<Pool> {

  if (pool) {
    return pool
  }

  const credentials = await loadDatabaseCredentials()

  const ssl = process.env.DB_SSL_MODE === 'disable'
    ? false
    : {
      rejectUnauthorized: true,
      ca: readFileSync(
        process.env.DB_CA_CERT_PATH ??
          join(__dirname, 'rds-global-bundle.pem'),
        'utf8'
      )
    }

  const poolSettings: PoolConfig = {
    host: process.env.DB_HOST,
    user: credentials.username,
    password: credentials.password,
    database: process.env.DB_NAME,
    port: Number.parseInt(process.env.DB_PORT ?? '5432', 10),
    max: Number.parseInt(process.env.DB_POOL_MAX ?? '5', 10),
    idleTimeoutMillis: 1000,
    connectionTimeoutMillis: 5000,
    ssl
  }

  pool = new Pool(poolSettings)

  return pool
}

let isSchemaInitialized = false

export async function initializeDatabaseSchema(): Promise<void> {
  if (isSchemaInitialized || process.env.NODE_ENV === 'test') {
    return
  }

  logger.info('Checking and initializing PostgreSQL database tables...')
  try {
    const databasePool = await getPool()
    await databasePool.query(schema)
    isSchemaInitialized = true
    logger.info('Database schema migration baseline verified successfully.')
  }
  catch (error: any) {
    logger.error('Failed to initialize database schema migrating scripts:', { error: error.message })
    throw error
  }
}

export async function safeQuery(text: string, params?: any[]) {
  const databasePool = await getPool()
  await initializeDatabaseSchema()
  return databasePool.query(text, params)
}

export async function closePool(): Promise<void> {
  if (!pool) {
    return
  }

  await pool.end()
  pool = undefined
  isSchemaInitialized = false
}

export async function withAdvisoryLock<T>(
  lockId: number,
  operation: () => Promise<T>
): Promise<T | undefined> {
  const databasePool = await getPool()
  await initializeDatabaseSchema()
  const client = await databasePool.connect()

  try {
    const lockResult = await client.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_lock($1) AS acquired',
      [ lockId ]
    )

    if (!lockResult.rows[0]?.acquired) {
      return undefined
    }

    try {
      return await operation()
    }
    finally {
      await client.query('SELECT pg_advisory_unlock($1)', [ lockId ])
    }
  }
  finally {
    client.release()
  }
}
