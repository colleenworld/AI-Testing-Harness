import { Pool } from 'pg'
import { logger } from './logger.js'
import { schema } from './schema.js'
import service from '../service.js'
import { getRuntimeConfig } from '../runtime-config.js'

let pool: Pool | undefined

export async function getPool(): Promise<Pool> {
  const dbUrl = getRuntimeConfig().dbUrl ?? service.input().dbUrl.expose()
  if (pool) {
    return pool
  }
  pool = new Pool({ connectionString: dbUrl })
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
