import { neon } from '@neondatabase/serverless';

const databaseUrl = process.env.DATABASE_URL;
const isValidDatabaseUrl = (() => {
    if (!databaseUrl || databaseUrl === 'your_database_url_here') return false;
    try {
        new URL(databaseUrl);
        return true;
    } catch {
        return false;
    }
})();

const client = isValidDatabaseUrl ? neon(databaseUrl as string) : null;

function missingDatabase(): never {
    throw new Error('DATABASE_URL is missing or invalid. Database features are disabled.');
}

/** Neon'un etiketli sorgularını ve transaction desteğini birlikte kullanmak için. */
export function getSql() {
    return client ?? missingDatabase();
}

export const sql = client ?? (async () => missingDatabase());
