import { generateVideoSlug } from './slug.util';

describe('generateVideoSlug', () => {
  it('should produce an 11-character base64url string', () => {
    expect(generateVideoSlug()).toMatch(/^[A-Za-z0-9_-]{11}$/);
  });

  it('should produce distinct values', () => {
    const slugs = new Set(Array.from({ length: 1000 }, generateVideoSlug));

    expect(slugs.size).toBe(1000);
  });
});
