import { DAY_DURATION_MS, modelIdentity } from './dashboard.mjs';

const WEEK_MS = 7 * DAY_DURATION_MS;

function resetTimestamp(value) {
  if (typeof value === 'string') return Date.parse(value);
  if (!value || value.seconds == null) return NaN;
  const seconds = Number(value.seconds);
  const nanos = Number(value.nanos ?? 0);
  if (!Number.isInteger(seconds) || !Number.isInteger(nanos) || nanos < 0 || nanos >= 1e9) return NaN;
  return seconds * 1000 + Math.trunc(nanos / 1e6);
}

export function parseGeminiWeeklyQuota(payload) {
  const groups = payload?.groups;
  if (!Array.isArray(groups)) return null;
  const resets = new Set();
  let separateArgon = false;
  for (const group of groups) {
    if (!Array.isArray(group?.buckets)) continue;
    for (const bucket of group.buckets) {
      if (bucket?.window !== 'weekly' || bucket.disabled === true) continue;
      if (bucket.bucketId === 'gemini-weekly') resets.add(resetTimestamp(bucket.resetTime));
      if (bucket.bucketId === 'argon-weekly') separateArgon = true;
    }
  }
  const [resetMs] = resets;
  return resets.size === 1 && Number.isFinite(resetMs) ? { resetMs, separateArgon } : null;
}

function isCurrentWeek(resetMs, now) {
  return Number.isFinite(resetMs) && resetMs > now && resetMs - WEEK_MS <= now;
}

export function weeklyQuotaRange(snapshot, now, requests = []) {
  const resetMs = snapshot?.schedule?.resetMs;
  const weekStartMs = resetMs - WEEK_MS;
  const checkedAtMs = snapshot?.checkedAtMs ?? null;
  if (!isCurrentWeek(resetMs, now)) {
    return { quota: { status: snapshot ? 'unavailable' : 'loading', checkedAtMs }, requests: [], start: null };
  }

  let announcement;
  for (const event of snapshot.announcements ?? []) {
    if (event.announcedAtMs > (announcement?.announcedAtMs ?? weekStartMs) && event.announcedAtMs <= now) {
      announcement = event;
    }
  }
  const startMs = announcement?.announcedAtMs ?? weekStartMs;
  const selected = requests.filter(request => {
    const time = request.timestampMs;
    if (!Number.isFinite(time) || time < startMs || time >= now) return false;
    const id = modelIdentity(request.model).id;
    return /^gemini(?:-|$)/.test(id)
      && !/^gemini-pro-orchestrator-gpt(?:-|$)/.test(id)
      && !(snapshot.schedule.separateArgon && /(?:^|-)argon(?:-|$)/.test(id));
  });
  const quota = { status: 'ready', checkedAtMs, startMs, resetMs };
  if (announcement) quota.announcement = announcement;
  if (snapshot.announcements === null) quota.announcementUnavailable = true;
  return { quota, requests: selected, start: startMs };
}

// Do not persist account quota data or keep the old reset time when a refresh fails.
export function createQuotaReader(load, now = Date.now) {
  let snapshot;
  let pending;
  function get({ refresh = false, force = false } = {}) {
    if (pending) return pending;
    const time = now();
    const age = time - (snapshot?.checkedAtMs ?? -Infinity);
    const resetMs = snapshot?.schedule?.resetMs;
    const crossedReset = resetMs > snapshot?.checkedAtMs && resetMs <= time;
    const maxAge = refresh ? 3000 : snapshot?.schedule ? 120000 : 30000;
    if (!force && !crossedReset && age >= 0 && age < maxAge) return Promise.resolve(snapshot);
    pending = Promise.resolve().then(load).catch(() => null).then(schedule => {
      snapshot = { checkedAtMs: now(), schedule };
      return snapshot;
    }).finally(() => { pending = null; });
    return pending;
  }
  return {
    get,
    preview() {
      void get();
      return {
        snapshot: pending && !isCurrentWeek(snapshot?.schedule?.resetMs, now()) ? undefined : snapshot,
        refreshing: Boolean(pending)
      };
    }
  };
}
