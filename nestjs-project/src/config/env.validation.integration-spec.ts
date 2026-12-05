import { envValidationSchema } from './env.validation';

const requiredEnv = {
  DB_USERNAME: 'user',
  DB_PASSWORD: 'pass',
  DB_NAME: 'db',
  JWT_SECRET: 'secret',
  JWT_REFRESH_SECRET: 'refresh-secret',
};

const validate = (env: Record<string, string>) => {
  const result = envValidationSchema.validate(
    { ...requiredEnv, ...env },
    { allowUnknown: true, abortEarly: false },
  );
  return {
    error: result.error,
    value: result.value as Record<string, unknown>,
  };
};

describe('envValidationSchema — SWAGGER_ENABLED', () => {
  it('should reject SWAGGER_ENABLED with an invalid value', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'invalid' });
    expect(error).toBeDefined();
    expect(error!.message).toContain('SWAGGER_ENABLED');
  });

  it('should accept SWAGGER_ENABLED=true', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'true' });
    expect(error).toBeUndefined();
  });

  it('should accept SWAGGER_ENABLED=false', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'false' });
    expect(error).toBeUndefined();
  });

  it('should apply default false when SWAGGER_ENABLED is not set', () => {
    const { value, error } = validate({});
    expect(error).toBeUndefined();
    expect(value.SWAGGER_ENABLED).toBe('false');
  });
});

describe('envValidationSchema — videos, storage and queue', () => {
  it('should apply the phase-03 defaults when the variables are not set', () => {
    const { value, error } = validate({});
    expect(error).toBeUndefined();
    expect(value.S3_ENDPOINT).toBe('http://minio:9000');
    expect(value.S3_PUBLIC_ENDPOINT).toBe('http://localhost:9000');
    expect(value.S3_BUCKET).toBe('streamtube');
    expect(value.S3_PRESIGN_EXPIRES_SECONDS).toBe(3600);
    expect(value.RABBITMQ_URL).toBe(
      'amqp://streamtube:streamtube@rabbitmq:5672',
    );
    expect(value.VIDEO_MAX_SIZE_BYTES).toBe(10737418240);
    expect(value.UPLOAD_PART_SIZE_BYTES).toBe(67108864);
    expect(value.WORKER_MAX_ATTEMPTS).toBe(3);
    expect(value.WORKER_RETRY_DELAY_MS).toBe(5000);
    expect(value.WORKER_FFMPEG_TIMEOUT_MS).toBe(120000);
  });

  it('should reject UPLOAD_PART_SIZE_BYTES below the 5 MiB S3 minimum', () => {
    const { error } = validate({ UPLOAD_PART_SIZE_BYTES: '1024' });
    expect(error).toBeDefined();
    expect(error!.message).toContain('UPLOAD_PART_SIZE_BYTES');
  });

  it('should accept UPLOAD_PART_SIZE_BYTES equal to 5 MiB', () => {
    const { error } = validate({ UPLOAD_PART_SIZE_BYTES: '5242880' });
    expect(error).toBeUndefined();
  });

  it('should reject WORKER_MAX_ATTEMPTS below 1', () => {
    const { error } = validate({ WORKER_MAX_ATTEMPTS: '0' });
    expect(error).toBeDefined();
    expect(error!.message).toContain('WORKER_MAX_ATTEMPTS');
  });

  it('should reject a RABBITMQ_URL that is not an amqp URI', () => {
    const { error } = validate({ RABBITMQ_URL: 'http://rabbitmq:5672' });
    expect(error).toBeDefined();
    expect(error!.message).toContain('RABBITMQ_URL');
  });
});
