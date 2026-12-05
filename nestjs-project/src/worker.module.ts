import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { configModuleOptions } from './config/config-module.options';
import { typeOrmModuleOptions } from './database/typeorm.options';
import { User } from './users/entities/user.entity';
import { VideoProcessingModule } from './video-processing/video-processing.module';

/**
 * Root module of the video worker process (no HTTP). `User` is listed
 * because Video → Channel → User relations must resolve, while UsersModule
 * (and its auth dependencies) is not part of the worker.
 */
@Module({
  imports: [
    ConfigModule.forRoot(configModuleOptions),
    TypeOrmModule.forRootAsync(typeOrmModuleOptions([User])),
    VideoProcessingModule,
  ],
})
export class WorkerModule {}
