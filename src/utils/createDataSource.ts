import { DataSource, EntitySchema } from 'typeorm';
import { SnakeNamingStrategy } from 'src/utils/snake-naming.strategy';
import parsePostgresUrl from 'src/utils/parsePostgresUrl';
import { invalidWhereValuesBehavior } from 'src/database/DatabaseFactoryConfig';

// An entity class or schema, as `@nestjs/typeorm` accepts them.
export type EntityClassOrSchema =
  (abstract new (...args: any[]) => object) | EntitySchema;

export const createDataSource = (
  dbUrl: string,
  entities: EntityClassOrSchema[],
) => {
  const { host, port, username, password, database } = parsePostgresUrl(dbUrl);
  return new DataSource({
    type: 'postgres',
    host,
    port,
    username,
    password,
    database,
    entities: entities,
    synchronize: true,
    ssl: true,
    namingStrategy: new SnakeNamingStrategy(),
    invalidWhereValuesBehavior,
  });
};
