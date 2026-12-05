import type { VIDEO_ROUTING_KEYS } from './messaging.constants';

/** Payload of the `video.uploaded` event (phase-03-videos § Events/Messages). */
export interface VideoUploadedMessage {
  event: typeof VIDEO_ROUTING_KEYS.UPLOADED;
  version: 1;
  video_id: string;
  storage_key: string;
  occurred_at: string;
}
