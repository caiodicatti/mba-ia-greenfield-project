---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.10
target_file: nestjs-project/test/videos-playback.e2e-spec.ts
---

# Video Public Read, Streaming and Download Test Plan

## Application Overview

Every video is reachable through its unique slug. Anonymous viewers read `ready` videos and are redirected (302) to short-lived presigned storage URLs for streaming (Range/206 served by the storage), download (`Content-Disposition: attachment`) and thumbnail; the owner (optional Bearer token) also sees non-ready videos. These routes are not rate limited.

## Test Scenarios

### 1. GET /videos/{slug}

**Setup:** `beforeEach` cleans `videos`, `channels`, `users`; bootstrap `AppModule` with `main.ts` globals; register/confirm/log in an owner; seed one `ready` video (object + thumbnail uploaded to MinIO, row marked ready) and one `draft` video for the owner's channel.

#### 1.1. anonymous-reads-ready-video

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-04T22:51:25Z

**Steps:**
  1. GET /videos/{readySlug} without Authorization
    - expect: 200 with `status: "ready"`, `slug`, `duration_seconds` and `metadata`

#### 1.2. draft-visible-only-to-owner

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-04T22:51:25Z

**Steps:**
  1. GET /videos/{draftSlug} without Authorization
    - expect: 404 with `error: "VIDEO_NOT_FOUND"`
  2. GET /videos/{draftSlug} with another user's Bearer token
    - expect: 404
  3. GET /videos/{draftSlug} with the owner's Bearer token
    - expect: 200 with `status: "draft"`
  4. GET /videos/{draftSlug} with an invalid Bearer token
    - expect: 404 (the route stays public; the token is ignored)

### 2. Streaming, download and thumbnail redirects

**Setup:** same as group 1.

#### 2.1. stream-redirects-to-range-capable-url

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-04T22:51:25Z

**Steps:**
  1. GET /videos/{readySlug}/stream
    - expect: 302 with a `Location` on the storage host
  2. GET the `Location` with `Range: bytes=0-1023`
    - expect: 206 with `Content-Range: bytes 0-1023/<size>` and 1024 bytes

#### 2.2. download-redirects-to-attachment-url

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-04T22:51:25Z

**Steps:**
  1. GET /videos/{readySlug}/download
    - expect: 302
  2. GET the `Location`
    - expect: 200 with `Content-Disposition` containing `attachment` and the original file name

#### 2.3. thumbnail-redirects-to-jpeg

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-04T22:51:25Z

**Steps:**
  1. GET /videos/{readySlug}/thumbnail and follow the `Location`
    - expect: 302 then 200 with `Content-Type: image/jpeg`

#### 2.4. non-ready-video-is-not-streamable

**Covers AC:** #1, #2
**Source:** auto
**Last sync:** 2026-12-04T22:51:25Z

**Steps:**
  1. GET /videos/{draftSlug}/stream anonymously
    - expect: 404 with `error: "VIDEO_NOT_FOUND"`
  2. GET /videos/{draftSlug}/stream as the owner
    - expect: 409 with `error: "VIDEO_NOT_READY"`

### 3. Throttling

**Setup:** same as group 1.

#### 3.1. public-read-routes-are-not-throttled

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-04T22:51:25Z

**Steps:**
  1. Call GET /videos/{readySlug} and GET /videos/{readySlug}/thumbnail 15 times each from the same client
    - expect: no 429 response
