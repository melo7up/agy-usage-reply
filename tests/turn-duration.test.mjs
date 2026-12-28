import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  evaluatePostInvocation,
  formatDurationMs,
  formatTokenCount,
  formatTurnFooterMarkdown
} from '../lib/turn-duration.mjs';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function writeTranscript(dir, name, steps) {
  const filePath = join(dir, name);
  const content = steps.map(step => JSON.stringify(step)).join('\n') + '\n';
  writeFileSync(filePath, content, 'utf8');
  return filePath;
}

function assertTurnFooterHtml(actual, { duration, requests, tokens }) {
  const match = actual.match(/^<img src="data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)" width="15" height="15" alt="" style="display:inline-block;width:15px;height:15px;vertical-align:-2px;margin-right:2px" \/> <span style="font-size:12\.5px;line-height:1\.4">([\s\S]*)<\/span>$/);
  assert.ok(match, `Unexpected footer HTML: ${actual}`);
  const svg = Buffer.from(match[1], 'base64').toString('utf8');
  assert.match(svg, /<svg\b/);
  assert.match(svg, /prefers-color-scheme:dark/);
  assert.ok(svg.includes('#1f2328') && svg.includes('#e4e4e7') && svg.includes('</svg>'));

  const val = text => `<span style="color:#2563eb;font-weight:600">${text}</span>`;
  const lbl = text => `<span style="opacity:0.65">${text}</span>`;
  const sep = '<span style="opacity:0.4"> · </span>';
  const expectedParts = [
    `${lbl('本轮耗时 ')}${val(duration)}`,
    `${lbl('请求 ')}${val(`${requests}次`)}`
  ];
  if (tokens !== undefined) {
    expectedParts.push(`${lbl('Token ')}${val(tokens)}`);
  }
  assert.equal(match[2], expectedParts.join(sep));
  return svg;
}

test('formatDurationMs and formatTokenCount handle boundary values', () => {
  assert.equal(formatDurationMs(-10), '0s');
  assert.equal(formatDurationMs(0), '<1s');
  assert.equal(formatDurationMs(999), '<1s');
  assert.equal(formatDurationMs(1000), '1s');
  assert.equal(formatDurationMs(44_400), '44s');
  assert.equal(formatDurationMs(59_600), '1m');
  assert.equal(formatDurationMs(60_000), '1m');
  assert.equal(formatDurationMs(75_000), '1m 15s');
  assert.equal(formatDurationMs(3_600_000), '1h 0m');
  assert.equal(formatDurationMs(3_900_000), '1h 5m');
  assert.equal(formatDurationMs(3_912_000), '1h 5m 12s');

  assert.equal(formatTokenCount(5_806_764, 'compact'), '5.81M');
  assert.equal(formatTokenCount(5_806_764, 'zh'), '580.7万');
  assert.equal(formatTokenCount(125_000_000, 'zh'), '1.25亿');
  assert.equal(formatTokenCount(850, 'zh'), '850');

  assertTurnFooterHtml(
    formatTurnFooterMarkdown({ durationMs: 792_000, requestCount: 35, totalTokens: 5_806_764, tokenUnit: 'compact' }),
    { duration: '13m 12s', requests: 35, tokens: '5.81M' }
  );
  assertTurnFooterHtml(
    formatTurnFooterMarkdown({ durationMs: 44_000, requestCount: 4, totalTokens: 0, tokenUnit: 'compact' }),
    { duration: '44s', requests: 4 }
  );
  assertTurnFooterHtml(
    formatTurnFooterMarkdown({ durationMs: 500, requestCount: 1, totalTokens: 0, tokenUnit: 'compact' }),
    { duration: '&lt;1s', requests: 1 }
  );
});

test('evaluatePostInvocation emits user_markdown only on final reply and skips intermediate tool turns', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-turn-dur-'));
  try {
    // Mid-turn (has tool_calls) -> {}
    const midTurn = writeTranscript(dir, 'mid.jsonl', [
      { step_index: 0, type: 'USER_INPUT', created_at: '2026-12-25T08:00:00Z' },
      { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:01Z', tool_calls: [{ name: 'read_file', args: {} }], content: 'Reading...' }
    ]);
    assert.deepEqual(evaluatePostInvocation({ transcriptPath: midTurn, initialNumSteps: 1 }, { nowMs: Date.parse('2026-12-25T08:00:10Z'), dataDir: dir }), {});

    // Final reply after tool calls -> injectSteps
    const finalTurn = writeTranscript(dir, 'final.jsonl', [
      { step_index: 0, type: 'USER_INPUT', created_at: '2026-12-25T08:00:00Z' },
      { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:01Z', input_tokens: 1000, cache_read_tokens: 4000, output_tokens: 200, tool_calls: [{ name: 'read_file', args: {} }] },
      { step_index: 2, type: 'GENERIC', status: 'DONE', content: 'ok' },
      { step_index: 3, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:10Z', input_tokens: 500, cache_read_tokens: 5000, output_tokens: 300, content: '已完成。' }
    ]);
    const res = evaluatePostInvocation(
      { transcriptPath: finalTurn, initialNumSteps: 3 },
      { nowMs: Date.parse('2026-12-25T08:00:44Z'), dataDir: dir }
    );
    assert.equal(res.injectSteps.length, 1);
    assert.equal(res.injectSteps[0].systemMessage.systemMessage, '');
    assertTurnFooterHtml(res.injectSteps[0].systemMessage.metadata.user_markdown, {
      duration: '44s',
      requests: 2,
      tokens: '11K'
    });

    // Respects preferences.json tokenUnit: 'zh'
    writeFileSync(join(dir, 'preferences.json'), JSON.stringify({ tokenUnit: 'zh' }), 'utf8');
    const zhRes = evaluatePostInvocation(
      { transcriptPath: finalTurn, initialNumSteps: 3 },
      { nowMs: Date.parse('2026-12-25T08:00:44Z'), dataDir: dir }
    );
    assertTurnFooterHtml(zhRes.injectSteps[0].systemMessage.metadata.user_markdown, {
      duration: '44s',
      requests: 2,
      tokens: '1.1万'
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('evaluatePostInvocation skips waiting pauses for background tasks and respects daemon and kill', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-turn-bg-'));
  try {
    // Pending task with 300s heartbeat -> still skipped
    const heartbeat = writeTranscript(dir, 'hb.jsonl', [
      { step_index: 0, type: 'USER_INPUT', created_at: '2026-12-25T08:00:00Z' },
      { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:01Z', tool_calls: [{ name: 'run_command', args: { CommandLine: '"pytest"', IsDaemon: 'false' } }] },
      { step_index: 2, type: 'GENERIC', status: 'RUNNING', content: 'Tool is running as a background task with task id: conv/task-2' },
      { step_index: 3, type: 'SYSTEM_MESSAGE', status: 'DONE', content: '[Message] timestamp=2026-12-25T08:05:00Z sender=conv/task-2 priority=HIGH content=Background command is still running after 300s: pytest' },
      { step_index: 4, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:05:01Z', content: '仍在运行中，继续等待。' }
    ]);
    assert.deepEqual(evaluatePostInvocation({ transcriptPath: heartbeat, initialNumSteps: 4 }, { nowMs: Date.parse('2026-12-25T08:05:05Z'), dataDir: dir }), {});

    // Same task finished -> fires
    const finished = writeTranscript(dir, 'fin.jsonl', [
      { step_index: 0, type: 'USER_INPUT', created_at: '2026-12-25T08:00:00Z' },
      { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:01Z', tool_calls: [{ name: 'run_command', args: { CommandLine: '"pytest"' } }] },
      { step_index: 2, type: 'GENERIC', status: 'RUNNING', content: 'Tool is running as a background task with task id: conv/task-2' },
      { step_index: 3, type: 'SYSTEM_MESSAGE', status: 'DONE', content: '[Message] timestamp=2026-12-25T08:06:00Z sender=conv/task-2 priority=HIGH content=Task id "conv/task-2" finished with result: ok' },
      { step_index: 4, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:06:01Z', input_tokens: 2000, output_tokens: 500, content: '全部通过。' }
    ]);
    const finRes = evaluatePostInvocation({ transcriptPath: finished, initialNumSteps: 4 }, { nowMs: Date.parse('2026-12-25T08:06:10Z'), dataDir: dir });
    assertTurnFooterHtml(finRes.injectSteps[0].systemMessage.metadata.user_markdown, {
      duration: '6m 10s',
      requests: 2,
      tokens: '2.5K'
    });

    // IsDaemon: true does not block
    const daemon = writeTranscript(dir, 'daemon.jsonl', [
      { step_index: 0, type: 'USER_INPUT', created_at: '2026-12-25T08:00:00Z' },
      { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:01Z', tool_calls: [{ name: 'run_command', args: { CommandLine: '"npm run dev"', IsDaemon: 'true' } }] },
      { step_index: 2, type: 'GENERIC', status: 'RUNNING', content: 'Tool is running as a background task with task id: conv/task-2' },
      { step_index: 3, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:05Z', input_tokens: 1000, output_tokens: 100, content: '开发服务器已启动。' }
    ]);
    assert.ok(evaluatePostInvocation({ transcriptPath: daemon, initialNumSteps: 3 }, { nowMs: Date.parse('2026-12-25T08:00:08Z'), dataDir: dir }).injectSteps);

    // manage_task kill clears pending task
    const killed = writeTranscript(dir, 'killed.jsonl', [
      { step_index: 0, type: 'USER_INPUT', created_at: '2026-12-25T08:00:00Z' },
      { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:01Z', tool_calls: [{ name: 'run_command', args: { CommandLine: '"sleep 999"' } }] },
      { step_index: 2, type: 'GENERIC', status: 'RUNNING', content: 'Tool is running as a background task with task id: conv/task-2' },
      { step_index: 3, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:03Z', tool_calls: [{ name: 'manage_task', args: { Action: '"kill"', TaskId: '"conv/task-2"' } }] },
      { step_index: 4, type: 'GENERIC', status: 'DONE', content: 'Killed.' },
      { step_index: 5, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:05Z', input_tokens: 1000, output_tokens: 100, content: '已终止任务。' }
    ]);
    assert.ok(evaluatePostInvocation({ transcriptPath: killed, initialNumSteps: 5 }, { nowMs: Date.parse('2026-12-25T08:00:09Z'), dataDir: dir }).injectSteps);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('evaluatePostInvocation tracks subagents, send_message, kill, and skips subagent transcripts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-turn-sub-'));
  try {
    // Subagent transcript has no USER_INPUT -> {}
    const subOnly = writeTranscript(dir, 'sub-only.jsonl', [
      { step_index: 0, type: 'SYSTEM_MESSAGE', content: 'You are a subagent.' },
      { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:01Z', content: 'done' }
    ]);
    assert.deepEqual(evaluatePostInvocation({ transcriptPath: subOnly, initialNumSteps: 1 }, { nowMs: Date.parse('2026-12-25T08:00:05Z'), dataDir: dir }), {});

    // Subagent replied, then parent called send_message -> blocked again
    const subFollowup = writeTranscript(dir, 'sub-followup.jsonl', [
      { step_index: 0, type: 'USER_INPUT', created_at: '2026-12-25T08:00:00Z' },
      { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:01Z', tool_calls: [{ name: 'invoke_subagent', args: {} }] },
      { step_index: 2, type: 'GENERIC', status: 'DONE', content: 'Created the following subagent:\n{"conversationId": "sub-123"}' },
      { step_index: 3, type: 'SYSTEM_MESSAGE', status: 'DONE', content: '[Message] timestamp=2026-12-25T08:00:20Z sender=sub-123 priority=HIGH content=done1' },
      { step_index: 4, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:21Z', tool_calls: [{ name: 'send_message', args: { Recipient: '"sub-123"', Message: '"follow up"' } }] },
      { step_index: 5, type: 'GENERIC', status: 'DONE', content: 'sent' },
      { step_index: 6, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:25Z', content: '等待子代理继续补充。' }
    ]);
    assert.deepEqual(evaluatePostInvocation({ transcriptPath: subFollowup, initialNumSteps: 6 }, { nowMs: Date.parse('2026-12-25T08:00:30Z'), dataDir: dir }), {});

    // manage_subagents kill clears pending subagent
    const subKilled = writeTranscript(dir, 'sub-killed.jsonl', [
      { step_index: 0, type: 'USER_INPUT', created_at: '2026-12-25T08:00:00Z' },
      { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:01Z', tool_calls: [{ name: 'invoke_subagent', args: {} }] },
      { step_index: 2, type: 'GENERIC', status: 'DONE', content: 'Created the following subagent:\n{"conversationId": "sub-123"}' },
      { step_index: 3, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:05Z', tool_calls: [{ name: 'manage_subagents', args: { Action: '"kill"', ConversationIds: '["sub-123"]' } }] },
      { step_index: 4, type: 'GENERIC', status: 'DONE', content: 'killed' },
      { step_index: 5, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:07Z', input_tokens: 500, output_tokens: 50, content: '已清理子代理。' }
    ]);
    assert.ok(evaluatePostInvocation({ transcriptPath: subKilled, initialNumSteps: 5 }, { nowMs: Date.parse('2026-12-25T08:00:10Z'), dataDir: dir }).injectSteps);

    // manage_subagents kill_all clears pending subagents
    const subKillAll = writeTranscript(dir, 'sub-killall.jsonl', [
      { step_index: 0, type: 'USER_INPUT', created_at: '2026-12-25T08:00:00Z' },
      { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:01Z', tool_calls: [{ name: 'invoke_subagent', args: {} }] },
      { step_index: 2, type: 'GENERIC', status: 'DONE', content: 'Created the following subagent:\n{"conversationId": "sub-999"}' },
      { step_index: 3, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:05Z', tool_calls: [{ name: 'manage_subagents', args: { Action: '"kill_all"' } }] },
      { step_index: 4, type: 'GENERIC', status: 'DONE', content: 'killed all' },
      { step_index: 5, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:07Z', input_tokens: 500, output_tokens: 50, content: '已全部清理。' }
    ]);
    assert.ok(evaluatePostInvocation({ transcriptPath: subKillAll, initialNumSteps: 5 }, { nowMs: Date.parse('2026-12-25T08:00:10Z'), dataDir: dir }).injectSteps);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('evaluatePostInvocation deduplicates injected footer, stale step, empty content, and errors', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-turn-dedup-'));
  try {
    const alreadyInjected = writeTranscript(dir, 'dup.jsonl', [
      { step_index: 0, type: 'USER_INPUT', created_at: '2026-12-25T08:00:00Z' },
      { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:01Z', content: '好了。' },
      { step_index: 2, type: 'SYSTEM_MESSAGE', source: 'SYSTEM_SDK', status: 'DONE', content: '' }
    ]);
    assert.deepEqual(evaluatePostInvocation({ transcriptPath: alreadyInjected, initialNumSteps: 1 }, { nowMs: Date.parse('2026-12-25T08:00:10Z'), dataDir: dir }), {});

    const stale = writeTranscript(dir, 'stale.jsonl', [
      { step_index: 0, type: 'USER_INPUT', created_at: '2026-12-25T08:00:00Z' },
      { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:01Z', content: '好了。' }
    ]);
    assert.deepEqual(evaluatePostInvocation({ transcriptPath: stale, initialNumSteps: 5 }, { nowMs: Date.parse('2026-12-25T08:00:10Z'), dataDir: dir }), {});

    const empty = writeTranscript(dir, 'empty.jsonl', [
      { step_index: 0, type: 'USER_INPUT', created_at: '2026-12-25T08:00:00Z' },
      { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:01Z', content: '   ' }
    ]);
    assert.deepEqual(evaluatePostInvocation({ transcriptPath: empty, initialNumSteps: 1 }, { nowMs: Date.parse('2026-12-25T08:00:10Z'), dataDir: dir }), {});

    const errored = writeTranscript(dir, 'err.jsonl', [
      { step_index: 0, type: 'USER_INPUT', created_at: '2026-12-25T08:00:00Z' },
      { step_index: 1, type: 'PLANNER_RESPONSE', status: 'ERROR', created_at: '2026-12-25T08:00:01Z', content: 'boom' }
    ]);
    assert.deepEqual(evaluatePostInvocation({ transcriptPath: errored, initialNumSteps: 1 }, { nowMs: Date.parse('2026-12-25T08:00:10Z'), dataDir: dir }), {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('evaluatePostInvocation ignores literal async markers quoted inside read_file or command output', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-turn-false-pos-'));
  try {
    const quoted = writeTranscript(dir, 'quoted.jsonl', [
      { step_index: 0, type: 'USER_INPUT', created_at: '2026-12-25T08:00:00Z' },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-25T08:00:01Z',
        tool_calls: [
          { name: 'read_file', args: { Path: '"/tmp/test.mjs"' } },
          { name: 'run_command', args: { CommandLine: '"git diff"' } }
        ]
      },
      {
        step_index: 2,
        type: 'GENERIC',
        status: 'DONE',
        content: 'Created At: 2026-12-25T08:00:02Z\nCompleted At: 2026-12-25T08:00:02Z\nShowing lines 1-5 of 5\nTool is running as a background task with task id: fake-task\nCreated the following subagent:\n{"conversationId": "fake-sub"}'
      },
      {
        step_index: 3,
        type: 'GENERIC',
        status: 'DONE',
        content: 'Created At: 2026-12-25T08:00:02Z\nCompleted At: 2026-12-25T08:00:02Z\nCommand exited with code 0.\n\nCommand output:\n+ Tool is running as a background task with task id: fake-diff\n+ Created the following subagent:\n+ {"conversationId": "fake-diff-sub"}'
      },
      { step_index: 4, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-25T08:00:05Z', input_tokens: 1200, output_tokens: 300, content: '已核对 diff。' }
    ]);
    const res = evaluatePostInvocation({ transcriptPath: quoted, initialNumSteps: 4 }, { nowMs: Date.parse('2026-12-25T08:00:12Z'), dataDir: dir });
    assertTurnFooterHtml(res.injectSteps[0].systemMessage.metadata.user_markdown, {
      duration: '12s',
      requests: 2,
      tokens: '1.5K'
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('dist/turn-duration-hook.mjs CLI emits valid JSON and fails open on malformed stdin', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-turn-cli-'));
  try {
    const hookBin = join(projectRoot, 'dist', 'turn-duration-hook.mjs');
    const transcriptPath = writeTranscript(dir, 'cli.jsonl', [
      { step_index: 0, type: 'USER_INPUT', created_at: new Date(Date.now() - 12_000).toISOString() },
      { step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date(Date.now() - 2_000).toISOString(), input_tokens: 1200, output_tokens: 300, content: '完成。' }
    ]);

    const okRun = spawnSync(process.execPath, [hookBin], {
      input: JSON.stringify({ transcriptPath, initialNumSteps: 1 }),
      encoding: 'utf8',
      env: { ...process.env, PLUGIN_DATA: dir }
    });
    assert.equal(okRun.status, 0);
    const parsed = JSON.parse(okRun.stdout.trim());
    assert.equal(parsed.injectSteps.length, 1);
    assert.equal(parsed.injectSteps[0].systemMessage.systemMessage, '');
    assert.match(
      parsed.injectSteps[0].systemMessage.metadata.user_markdown,
      /^<img src="data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+" width="15" height="15" alt="" style="[^"]+" \/> <span style="font-size:12\.5px;line-height:1\.4"><span style="opacity:0\.65">本轮耗时 <\/span><span style="color:#2563eb;font-weight:600">.+<\/span><span style="opacity:0\.4"> · <\/span><span style="opacity:0\.65">请求 <\/span><span style="color:#2563eb;font-weight:600">1次<\/span><span style="opacity:0\.4"> · <\/span><span style="opacity:0\.65">Token <\/span><span style="color:#2563eb;font-weight:600">1\.5K<\/span><\/span>$/
    );

    const badRun = spawnSync(process.execPath, [hookBin], {
      input: '{not valid json',
      encoding: 'utf8'
    });
    assert.equal(badRun.status, 0);
    assert.equal(badRun.stdout.trim(), '{}');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
