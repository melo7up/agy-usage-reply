import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

function encodeVarint(value) {
  let v = BigInt(value);
  const bytes = [];
  while (v >= 0x80n) {
    bytes.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  bytes.push(Number(v));
  return Buffer.from(bytes);
}

function tagVarint(fieldNum, value) {
  return Buffer.concat([encodeVarint((fieldNum << 3) | 0), encodeVarint(value)]);
}

function tagBytes(fieldNum, buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  return Buffer.concat([encodeVarint((fieldNum << 3) | 2), encodeVarint(b.length), b]);
}

function tagString(fieldNum, str) {
  return tagBytes(fieldNum, Buffer.from(str, 'utf8'));
}

export function encodeTimestamp(ms) {
  const seconds = Math.floor(ms / 1000);
  const nanos = Math.floor((ms - seconds * 1000) * 1e6);
  return Buffer.concat([tagVarint(1, seconds), tagVarint(2, nanos)]);
}

export function encodeGenerationBlob({
  requestId,
  executionId = 'exec-1',
  modelName = 'Gemini 4 Neon (High)',
  modelEnum = 1532,
  inputTokens = 1000,
  cacheReadTokens = 4000,
  outputTokens = 500,
  thinkingTokens = 100,
  responseTokens = 400,
  ttftMs = 600,
  streamingMs = 2000,
  stepIndices = [0],
  error = ''
}) {
  const usage = Buffer.concat([
    tagVarint(2, inputTokens),
    tagVarint(3, outputTokens),
    tagVarint(5, cacheReadTokens),
    tagVarint(9, thinkingTokens),
    tagVarint(10, responseTokens)
  ]);
  const reqIdEntry = Buffer.concat([tagString(1, 'request_id'), tagString(2, requestId)]);
  const chat = Buffer.concat([
    tagVarint(3, modelEnum),
    tagBytes(4, usage),
    tagBytes(11, encodeTimestamp(ttftMs)),
    tagBytes(12, encodeTimestamp(streamingMs)),
    tagString(19, modelName),
    tagBytes(20, reqIdEntry),
    tagString(21, modelName)
  ]);
  const parts = [tagBytes(1, chat), ...stepIndices.map(i => tagVarint(2, i)), tagString(4, executionId)];
  if (error) parts.push(tagString(5, error));
  return Buffer.concat(parts);
}

export function encodeStepMetadata(createdMs, completedMs = createdMs + 2600) {
  return Buffer.concat([
    tagBytes(1, encodeTimestamp(createdMs)),
    tagBytes(8, encodeTimestamp(completedMs))
  ]);
}

export function encodeCheckpointMetadata({ createdMs, completedMs, modelEnum = 1532, inputTokens = 2000, outputTokens = 300, cacheReadTokens = 1000, requestId = 'cp-req-1' }) {
  const usage9 = Buffer.concat([
    tagVarint(1, modelEnum),
    tagVarint(2, inputTokens),
    tagVarint(3, outputTokens),
    tagVarint(5, cacheReadTokens),
    tagString(7, requestId)
  ]);
  return Buffer.concat([
    tagBytes(1, encodeTimestamp(createdMs)),
    tagBytes(8, encodeTimestamp(completedMs)),
    tagBytes(9, usage9)
  ]);
}

export function encodeCheckpointPayload(summary = 'Previous conversation summary for compaction.') {
  const cp = tagString(5, summary);
  return tagBytes(30, cp);
}

export function encodeWorkspaceBlob(workspaceUri) {
  const entry = tagString(1, workspaceUri);
  return tagBytes(1, entry);
}

export function createSyntheticAppData(appDataDir, now = Date.now()) {
  const convDir = join(appDataDir, 'conversations');
  mkdirSync(convDir, { recursive: true });

  const dbPath = join(convDir, 'conv-alpha.db');
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
    CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB, step_payload BLOB);
    CREATE TABLE trajectory_metadata_blob (id TEXT PRIMARY KEY, data BLOB);
  `);

  const insertGen = db.prepare('INSERT INTO gen_metadata (idx, data) VALUES (?, ?)');
  const insertStep = db.prepare('INSERT INTO steps (idx, step_type, status, metadata, step_payload) VALUES (?, ?, ?, ?, ?)');
  const insertMeta = db.prepare('INSERT INTO trajectory_metadata_blob (id, data) VALUES (?, ?)');

  const t1 = now - 2 * 3600 * 1000;
  const t2 = now - 1 * 3600 * 1000;
  const t3 = now - 30 * 60 * 1000;

  insertStep.run(0, 1, 3, encodeStepMetadata(t1), null);
  insertGen.run(0, encodeGenerationBlob({
    requestId: 'req-1',
    modelName: 'Gemini 4 Neon (High)',
    inputTokens: 1000,
    cacheReadTokens: 4000,
    outputTokens: 500,
    ttftMs: 500,
    streamingMs: 2500,
    stepIndices: [0]
  }));

  insertStep.run(1, 1, 3, encodeStepMetadata(t2), null);
  insertGen.run(1, encodeGenerationBlob({
    requestId: 'req-2',
    modelName: 'Claude Opus 5.5 (High)',
    modelEnum: 1402,
    inputTokens: 2000,
    cacheReadTokens: 8000,
    outputTokens: 400,
    ttftMs: 800,
    streamingMs: 3200,
    stepIndices: [1],
    error: 'rate limit exceeded'
  }));

  // Compaction checkpoint request
  insertStep.run(2, 23, 3, encodeCheckpointMetadata({
    createdMs: t3,
    completedMs: t3 + 1500,
    modelEnum: 1532,
    inputTokens: 1500,
    outputTokens: 200,
    cacheReadTokens: 500,
    requestId: 'req-cp-1'
  }), encodeCheckpointPayload('Compacted summary'));

  insertMeta.run('main', encodeWorkspaceBlob('file:///Users/dev/project-alpha'));
  db.close();

  // Second conversation 12 days ago (for 30d vs 7d range testing)
  const dbPath2 = join(convDir, 'conv-beta.db');
  const db2 = new DatabaseSync(dbPath2);
  db2.exec(`
    CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
    CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB, step_payload BLOB);
    CREATE TABLE trajectory_metadata_blob (id TEXT PRIMARY KEY, data BLOB);
  `);
  const tOld = now - 12 * 86400 * 1000;
  db2.prepare('INSERT INTO steps (idx, step_type, status, metadata, step_payload) VALUES (?, ?, ?, ?, ?)')
    .run(0, 1, 3, encodeStepMetadata(tOld), null);
  db2.prepare('INSERT INTO gen_metadata (idx, data) VALUES (?, ?)')
    .run(0, encodeGenerationBlob({
      requestId: 'req-old-1',
      modelName: 'Gemini 4 Hydrogen (High)',
      modelEnum: 1525,
      inputTokens: 3000,
      cacheReadTokens: 1000,
      outputTokens: 600,
      ttftMs: 400,
      streamingMs: 1200,
      stepIndices: [0]
    }));
  db2.prepare('INSERT INTO trajectory_metadata_blob (id, data) VALUES (?, ?)')
    .run('main', encodeWorkspaceBlob('file:///Users/dev/project-beta'));
  db2.close();
}
