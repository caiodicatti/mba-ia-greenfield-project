---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.9
target_file: nestjs-project/test/videos-upload.e2e-spec.ts
---

# Video Upload Endpoints Test Plan

## Application Overview

Authenticated channel owners start a video upload (`POST /videos`), which pre-registers the video as `draft` and returns presigned multipart part URLs pointing straight at the object storage; they can re-sign part URLs, list the parts already received (resume) and complete the upload, which moves the video to `processing` and enqueues the processing job. Bytes never pass through the API.

## Test Scenarios

### 1. POST /videos

**Setup:** `beforeEach` cleans `videos`, `channels`, `users` and clears `ThrottlerStorage`; bootstrap `AppModule` via `Test.createTestingModule(...).compile()` with the global `ValidationPipe` and exception filters from `main.ts`; register + confirm + log in a user to obtain an access token.

#### 1.1. creates-draft-video-with-part-urls

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-04T22:51:25Z

**Steps:**
  1. POST /videos with a Bearer token and `{ title, file_name, file_size: 12 MiB, content_type: "video/mp4" }`
    - expect: 201
    - expect: `video.status` is `"draft"` and `video.slug` matches `^[A-Za-z0-9_-]{11}$`
    - expect: `upload.part_count` equals `ceil(file_size / upload.part_size)` and `upload.parts` has one URL per part
    - expect: a `videos` row exists with `status = 'draft'` linked to the caller's channel

#### 1.2. rejects-anonymous-and-invalid-payload

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-04T22:51:25Z

**Steps:**
  1. POST /videos without Authorization
    - expect: 401
  2. POST /videos with a Bearer token and `content_type: "image/png"`, missing `title`
    - expect: 400 with `error: "VALIDATION_ERROR"`

#### 1.3. rejects-file-above-maximum-size

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-04T22:51:25Z

**Steps:**
  1. POST /videos with `file_size` = `VIDEO_MAX_SIZE_BYTES + 1`
    - expect: 422 with `error: "VIDEO_FILE_TOO_LARGE"`
    - expect: no `videos` row is created

### 2. POST /videos/{id}/upload/part-urls and GET /videos/{id}/upload/parts

**Setup:** same as group 1; a draft video created through POST /videos.

#### 2.1. re-signs-parts-and-lists-received-parts

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-04T22:51:25Z

**Steps:**
  1. PUT the bytes of part 1 to its presigned URL
    - expect: storage answers 200 with an ETag
  2. GET /videos/{id}/upload/parts as the owner
    - expect: 200 with exactly part 1 listed with its size
  3. POST /videos/{id}/upload/part-urls with `{ part_numbers: [2] }`
    - expect: 201 with one URL for part 2 and `expires_at`
  4. POST /videos/{id}/upload/part-urls with `{ part_numbers: [999] }`
    - expect: 400 with `error: "INVALID_PART_NUMBER"`

#### 2.2. forbids-other-channel-owner

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-04T22:51:25Z

**Steps:**
  1. Log in a second user and call GET /videos/{id}/upload/parts, POST /videos/{id}/upload/part-urls and POST /videos/{id}/upload/complete on the first user's video
    - expect: 403 with `error: "VIDEO_FORBIDDEN"` on all three
  2. GET /videos/{random-uuid}/upload/parts as the owner
    - expect: 404 with `error: "VIDEO_NOT_FOUND"`

### 3. POST /videos/{id}/upload/complete

**Setup:** same as group 1; a draft video whose parts are uploaded directly to the presigned URLs.

#### 3.1. completes-multipart-upload-and-enqueues-processing

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-04T22:51:25Z

**Steps:**
  1. Upload every part (≥ 2 parts) to the presigned URLs, then POST /videos/{id}/upload/complete
    - expect: 200 with `status: "processing"`
    - expect: the object `videos/{id}/original` exists in the bucket with the declared size
    - expect: a `video.uploaded` message with `video_id` is routed by `streamtube.videos`
  2. POST /videos/{id}/upload/complete again
    - expect: 409 with `error: "VIDEO_INVALID_STATUS"`

#### 3.2. rejects-incomplete-upload

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-04T22:51:25Z

**Steps:**
  1. Upload only part 1 of a 2-part video and POST /videos/{id}/upload/complete
    - expect: 422 with `error: "UPLOAD_INCOMPLETE"`
    - expect: the video remains `draft`
