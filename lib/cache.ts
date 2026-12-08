import { createClient } from "redis";

type CacheEntity = "falecidos" | "quadras";
type RedisClient = ReturnType<typeof createClient>;

const CACHE_TTL_SECONDS = 60;
const globalForRedis = globalThis as typeof globalThis & {
  redisClient?: RedisClient;
  redisConnection?: Promise<RedisClient>;
};

async function getRedisClient(): Promise<RedisClient> {
  const client =
    globalForRedis.redisClient ??
    createClient({
      url: process.env.REDIS_URL ?? "redis://localhost:6379",
      socket: {
        connectTimeout: 1000,
        reconnectStrategy: false,
      },
    });

  if (!globalForRedis.redisClient) {
    client.on("error", (error) => {
      console.error("Erro no cliente Redis:", error);
    });
    globalForRedis.redisClient = client;
  }

  if (!client.isOpen) {
    const connection =
      globalForRedis.redisConnection ?? client.connect();
    globalForRedis.redisConnection = connection;

    try {
      await connection;
    } finally {
      if (globalForRedis.redisConnection === connection) {
        globalForRedis.redisConnection = undefined;
      }
    }
  }

  return client;
}

export async function getCached<T>(
  entity: CacheEntity,
  key: string,
  load: () => Promise<T>,
): Promise<T> {
  let client: RedisClient | undefined;
  let cacheKey: string | undefined;

  try {
    client = await getRedisClient();
    const version = (await client.get(`cache:${entity}:version`)) ?? "0";
    cacheKey = `cache:${entity}:${version}:${key}`;
    const cached = await client.get(cacheKey);

    if (cached !== null) {
      return JSON.parse(cached) as T;
    }
  } catch (error) {
    console.error(`Erro ao ler o cache de ${entity}:`, error);
    client = undefined;
  }

  const result = await load();

  if (client && cacheKey) {
    try {
      await client.set(cacheKey, JSON.stringify(result), {
        EX: CACHE_TTL_SECONDS,
      });
    } catch (error) {
      console.error(`Erro ao gravar o cache de ${entity}:`, error);
    }
  }

  return result;
}

export async function invalidateCache(...entities: CacheEntity[]) {
  for (const entity of entities) {
    try {
      const client = await getRedisClient();
      await client.incr(`cache:${entity}:version`);
    } catch (error) {
      console.error(`Erro ao invalidar o cache de ${entity}:`, error);
    }
  }
}
