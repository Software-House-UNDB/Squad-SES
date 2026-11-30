import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // Sem env() do Prisma: ele falha sem DATABASE_URL, e o CI roda
    // `prisma generate` sem banco configurado.
    // DATABASE_URL_MIGRATE (#28): a role dona das tabelas, só para o CLI
    // (`migrate deploy`). O backend roda com DATABASE_URL, a role ses_app, que
    // não é dona de nada. Sem a variável, tudo continua no DATABASE_URL.
    url: process.env.DATABASE_URL_MIGRATE || process.env.DATABASE_URL || '',
  },
});
