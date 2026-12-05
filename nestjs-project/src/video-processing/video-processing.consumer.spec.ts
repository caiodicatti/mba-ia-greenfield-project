import { Nack } from '@golevelup/nestjs-rabbitmq';
import { Test } from '@nestjs/testing';
import type { ConsumeMessage } from 'amqplib';
import type { VideoUploadedMessage } from '../messaging/messaging.types';
import {
  VideoProcessingConsumer,
  retryCountOf,
} from './video-processing.consumer';
import {
  ProcessingOutcome,
  VideoProcessingService,
} from './video-processing.service';

function rawWithHeaders(headers?: Record<string, unknown>): ConsumeMessage {
  return { properties: { headers } } as unknown as ConsumeMessage;
}

describe('VideoProcessingConsumer', () => {
  const message = { video_id: 'v' } as VideoUploadedMessage;

  async function setup(outcome: ProcessingOutcome) {
    const processing = { process: jest.fn().mockResolvedValue(outcome) };
    const module = await Test.createTestingModule({
      providers: [
        VideoProcessingConsumer,
        { provide: VideoProcessingService, useValue: processing },
      ],
    }).compile();
    return { consumer: module.get(VideoProcessingConsumer), processing };
  }

  it('should acknowledge (return nothing) when processing is done', async () => {
    const { consumer, processing } = await setup(ProcessingOutcome.ACK);

    const result = await consumer.handleVideoUploaded(
      message,
      rawWithHeaders({ 'x-retry-count': 2 }),
    );

    expect(result).toBeUndefined();
    expect(processing.process).toHaveBeenCalledWith(message, 2);
  });

  it('should reject without requeue to dead-letter the message', async () => {
    const { consumer } = await setup(ProcessingOutcome.DEAD_LETTER);

    const result = await consumer.handleVideoUploaded(
      message,
      rawWithHeaders(),
    );

    expect(result).toEqual(new Nack(false));
  });

  describe('retryCountOf', () => {
    it.each([
      [undefined, 0],
      [{}, 0],
      [{ 'x-retry-count': 1 }, 1],
      [{ 'x-retry-count': '2' }, 2],
      [{ 'x-retry-count': -1 }, 0],
      [{ 'x-retry-count': 'abc' }, 0],
    ])('should read %p as %p', (headers, expected) => {
      expect(retryCountOf(rawWithHeaders(headers))).toBe(expected);
    });
  });
});
