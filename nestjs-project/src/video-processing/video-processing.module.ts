import { Module } from '@nestjs/common';
import { MessagingModule } from '../messaging/messaging.module';
import { StorageModule } from '../storage/storage.module';
import { VideosModule } from '../videos/videos.module';
import { MediaProbeService } from './media-probe.service';
import { ProcessRunner } from './process-runner';
import { VideoProcessingConsumer } from './video-processing.consumer';
import { VideoProcessingService } from './video-processing.service';
import { VideoRetryPublisher } from './video-retry.publisher';

/** Worker-side module: consumes `videos.processing` and runs FFmpeg. */
@Module({
  imports: [VideosModule, StorageModule, MessagingModule],
  providers: [
    ProcessRunner,
    MediaProbeService,
    VideoRetryPublisher,
    VideoProcessingService,
    VideoProcessingConsumer,
  ],
})
export class VideoProcessingModule {}
