import { NamingStrategyInterface } from 'typeorm';
import { NamingStrategyV03 } from '@typeorm/legacy-naming-strategies';

// Same rules as TypeORM's own internal `snakeCase` (and so as the old package):
// `createdAt` -> `created_at`, `userID` -> `user_id`.
const snakeCase = (str: string): string =>
  str
    .replaceAll(/([A-Z])([A-Z])([a-z])/g, '$1_$2$3')
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase();

/**
 * Snake-case table and column names (`createdAt` becomes `created_at`).
 *
 * Replaces the `typeorm-naming-strategies` package, which only supports TypeORM 0.2 and
 * 0.3. The rules are the same as that package's `SnakeNamingStrategy` (MIT licence, by
 * Tom Wiesinger and contributors), so existing tables and columns keep their names.
 *
 * It builds on TypeORM's `NamingStrategyV03`, which keeps the 0.3 way of hashing the names
 * of constraints (such as the size checks on the `links` table). Without it, TypeORM 1
 * would give those constraints new names and, with `synchronize` on, drop and re-create
 * them in the live database at the next start.
 */
export class SnakeNamingStrategy
  extends NamingStrategyV03
  implements NamingStrategyInterface
{
  tableName(className: string, customName: string): string {
    return customName ? customName : snakeCase(className);
  }

  columnName(
    propertyName: string,
    customName: string,
    embeddedPrefixes: string[],
  ): string {
    return (
      snakeCase(embeddedPrefixes.concat('').join('_')) +
      (customName ? customName : snakeCase(propertyName))
    );
  }

  relationName(propertyName: string): string {
    return snakeCase(propertyName);
  }

  joinColumnName(relationName: string, referencedColumnName: string): string {
    return snakeCase(relationName + '_' + referencedColumnName);
  }

  joinTableName(
    firstTableName: string,
    secondTableName: string,
    firstPropertyName: string,
  ): string {
    return snakeCase(
      firstTableName +
        '_' +
        firstPropertyName.replace(/\./gi, '_') +
        '_' +
        secondTableName,
    );
  }

  joinTableColumnName(
    tableName: string,
    propertyName: string,
    columnName?: string,
  ): string {
    return snakeCase(
      tableName + '_' + (columnName ? columnName : propertyName),
    );
  }

  classTableInheritanceParentColumnName(
    parentTableName: string,
    parentTableIdPropertyName: string,
  ): string {
    return snakeCase(parentTableName + '_' + parentTableIdPropertyName);
  }

  eagerJoinRelationAlias(alias: string, propertyPath: string): string {
    return alias + '__' + propertyPath.replace('.', '_');
  }
}
