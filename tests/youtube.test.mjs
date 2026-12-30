import assert from 'node:assert/strict'
import test from 'node:test'
import { initialClip, youtubeVideo } from '../lib/youtube.ts'

const id = 'Test_ID-123'
test('YouTube videos and shared timestamps use only the ID and times', () => {
  for (const url of [
    'https://www.youtube.com/watch?v=' + id + '&t=95s&list=abc',
    'youtu.be/' + id + '?si=abc&t=1m35s',
    'https://m.youtube.com/shorts/' + id + '/#t=95',
    'https://music.youtube.com/watch?v=' + id + '&start=95',
    'https://youtube.com/embed/' + id + '?start=95',
  ]) {
    assert.deepEqual(youtubeVideo(url), { id, start: 95, end: undefined })
  }
})
test('rejects unrelated sites, userinfo, playlists and malformed IDs', () => {
  for (const url of [
    'https://youtube.com.example.net/watch?v=' + id,
    'https://notyoutube.com/watch?v=' + id,
    'https://user@youtu.be/' + id,
    'https://youtube.com/playlist?list=' + id,
    'javascript:alert(1)',
    'https://youtu.be/' + id + '/extra',
    'https://youtu.be/abc',
    'https://youtu.be/' + id + '%22',
  ])
    assert.equal(youtubeVideo(url), undefined)
})
test('clip defaults to 30s, respects end and fits inside the recording and five-minute limit', () => {
  const video = youtubeVideo('https://youtu.be/' + id + '?t=10')
  assert.deepEqual(initialClip(video, 1000), { start: 10, end: 40 })
  assert.deepEqual(initialClip(video, 20), { start: 10, end: 20 })
  assert.deepEqual(initialClip(video, 5), { start: 0, end: 5 })
  assert.deepEqual(initialClip({ ...video, end: 23 }, 80), { start: 10, end: 23 })
  assert.deepEqual(initialClip({ ...video, end: 700 }, 800), { start: 10, end: 310 })
  assert.deepEqual(initialClip({ ...video, end: 700 }, 800, 600), { start: 10, end: 610 })
})
