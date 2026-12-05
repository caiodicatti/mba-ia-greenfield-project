import type { ConfigModuleOptions } from '@nestjs/config';
import appConfig from './app.config';
import authConfig from './auth.config';
import databaseConfig from './database.config';
import { envValidationSchema } from './env.validation';
import mailConfig from './mail.config';
import rabbitmqConfig from './rabbitmq.config';
import storageConfig from './storage.config';
import swaggerConfig from './swagger.config';
import videoProcessingConfig from './video-processing.config';
import videosConfig from './videos.config';

/** Shared by the API (AppModule) and the video worker (WorkerModule). */
export const configModuleOptions: ConfigModuleOptions = {
  isGlobal: true,
  load: [
    appConfig,
    authConfig,
    databaseConfig,
    mailConfig,
    swaggerConfig,
    storageConfig,
    rabbitmqConfig,
    videosConfig,
    videoProcessingConfig,
  ],
  validationSchema: envValidationSchema,
  validationOptions: { allowUnknown: true, abortEarly: false },
};
