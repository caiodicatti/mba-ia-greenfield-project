import { ConfigModule, type ConfigType } from '@nestjs/config';
import type { TypeOrmModuleAsyncOptions } from '@nestjs/typeorm';
import type { DataSourceOptions } from 'typeorm';
import databaseConfig from '../config/database.config';

/**
 * PostgreSQL connection shared by the API and the worker. Entities come from
 * `TypeOrmModule.forFeature` in each loaded module (`autoLoadEntities`);
 * `entities` adds relation targets whose owning module is not loaded.
 */
export function typeOrmModuleOptions(
  entities: NonNullable<DataSourceOptions['entities']> = [],
): TypeOrmModuleAsyncOptions {
  return {
    imports: [ConfigModule],
    inject: [databaseConfig.KEY],
    useFactory: (dbConfig: ConfigType<typeof databaseConfig>) => ({
      type: 'postgres',
      host: dbConfig.host,
      port: dbConfig.port,
      username: dbConfig.username,
      password: dbConfig.password,
      database: dbConfig.name,
      autoLoadEntities: true,
      entities,
      synchronize: false,
    }),
  };
}
