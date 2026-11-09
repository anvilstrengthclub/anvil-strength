// ig-collect: pulls @marcalonsopower Instagram insights into the private `instagram` schema.
// Jobs (called by pg_cron with the x-cron-secret header):
//   ?job=stories          hourly; story metrics only exist while the story is live (24 h)
//   ?job=daily[&days=N]   posts + per-post snapshots + account totals for the last N Instagram days (default 3)
//                         on Sundays (Madrid) also demographics, snapshots of old posts and token refresh
import postgres from "npm:postgres@3.4.5";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 3 });
const GRAPH = "https://graph.instagram.com";
const API = `${GRAPH}/v23.0`;

const REEL_METRICS = [
  "views", "reach", "likes", "comments", "saved", "shares", "total_interactions",
  "ig_reels_avg_watch_time", "ig_reels_video_view_total_time", "reels_skip_rate",
];
const FEED_METRICS = [
  "views", "reach", "likes", "comments", "saved", "shares", "total_interactions", "follows", "profile_visits",
];
const STORY_METRICS = [
  "views", "reach", "replies", "shares", "total_interactions", "follows", "profile_visits", "navigation",
];
const ACCOUNT_METRICS = [
  "reach", "views", "accounts_engaged", "total_interactions", "likes", "comments",
  "shares", "saves", "replies", "profile_links_taps",
];
const DEMOGRAPHIC_BREAKDOWNS = ["country", "city", "age", "gender"];
const DAILY_SNAPSHOT_MAX_AGE_DAYS = 90; // older posts are only snapshotted on Sundays

type Json = Record<string, any>;

async function secret(name: string): Promise<string> {
  const rows = await sql`select decrypted_secret from vault.decrypted_secrets where name = ${name}`;
  if (!rows.length) throw new Error(`missing vault secret ${name}`);
  return rows[0].decrypted_secret;
}

async function ig(path: string, params: Record<string, string>, token: string, base = API): Promise<Json> {
  const url = new URL(`${base}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("access_token", token);
  const res = await fetch(url);
  const body = await res.json();
  if (body.error) throw new Error(`${path}: ${body.error.message}`);
  return body;
}

async function igAll(path: string, params: Record<string, string>, token: string): Promise<Json[]> {
  const out: Json[] = [];
  let page = await ig(path, { ...params, limit: "50" }, token);
  while (true) {
    out.push(...(page.data ?? []));
    const next = page.paging?.next;
    if (!next) break;
    const res = await fetch(next);
    page = await res.json();
    if (page.error) throw new Error(`${path} paging: ${page.error.message}`);
  }
  return out;
}

// Insights response -> { metric: value }. Handles both `values` and `total_value` shapes.
function parseInsights(data: Json[]): Json {
  const out: Json = {};
  for (const m of data ?? []) {
    out[m.name] = m.total_value?.value ?? m.values?.[0]?.value ?? null;
  }
  return out;
}

// Ask for all metrics at once; if Instagram rejects one, fall back to one call per metric.
async function insights(id: string, metrics: string[], token: string): Promise<Json> {
  try {
    return parseInsights((await ig(`${id}/insights`, { metric: metrics.join(",") }, token)).data);
  } catch {
    const out: Json = {};
    for (const m of metrics) {
      try {
        Object.assign(out, parseInsights((await ig(`${id}/insights`, { metric: m }, token)).data));
      } catch { /* metric not available for this media */ }
    }
    return out;
  }
}

async function inChunks<T>(items: T[], size: number, fn: (x: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(fn));
}

const madrid = (d = new Date()) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", weekday: "short" }).format(d);

async function jobStories(token: string) {
  const stories = await igAll("me/stories", { fields: "id,media_type,permalink,timestamp" }, token);
  await inChunks(stories, 5, async (s) => {
    const m = await insights(s.id, STORY_METRICS, token);
    const nav: Json = {};
    try {
      const r = await ig(`${s.id}/insights`, { metric: "navigation", breakdown: "story_navigation_action_type" }, token);
      for (const b of r.data?.[0]?.total_value?.breakdowns?.[0]?.results ?? []) nav[b.dimension_values[0]] = b.value;
    } catch { /* no navigation breakdown yet */ }
    await sql`
      insert into instagram.stories ${sql({
        id: s.id, media_type: s.media_type, permalink: s.permalink, posted_at: s.timestamp,
        views: m.views, reach: m.reach, replies: m.replies, shares: m.shares,
        total_interactions: m.total_interactions, follows: m.follows, profile_visits: m.profile_visits,
        navigation: m.navigation, tap_forward: nav.tap_forward ?? null, tap_back: nav.tap_back ?? null,
        tap_exit: nav.tap_exit ?? null, swipe_forward: nav.swipe_forward ?? null,
        last_captured_at: new Date(),
      })}
      on conflict (id) do update set
        views = excluded.views, reach = excluded.reach, replies = excluded.replies, shares = excluded.shares,
        total_interactions = excluded.total_interactions, follows = excluded.follows,
        profile_visits = excluded.profile_visits, navigation = excluded.navigation,
        tap_forward = excluded.tap_forward, tap_back = excluded.tap_back, tap_exit = excluded.tap_exit,
        swipe_forward = excluded.swipe_forward, last_captured_at = excluded.last_captured_at`;
  });
  return { stories: stories.length };
}

async function jobMedia(token: string, allPosts: boolean) {
  const media = await igAll("me/media", {
    fields: "id,caption,media_type,media_product_type,permalink,timestamp,thumbnail_url",
  }, token);
  const now = new Date();
  let snapshots = 0;
  await inChunks(media, 5, async (p) => {
    await sql`
      insert into instagram.media ${sql({
        id: p.id, media_product_type: p.media_product_type, media_type: p.media_type, caption: p.caption ?? null,
        permalink: p.permalink, posted_at: p.timestamp, thumbnail_url: p.thumbnail_url ?? null, updated_at: now,
      })}
      on conflict (id) do update set caption = excluded.caption, thumbnail_url = excluded.thumbnail_url,
        media_product_type = excluded.media_product_type, updated_at = excluded.updated_at`;
    const ageHours = (now.getTime() - new Date(p.timestamp).getTime()) / 3.6e6;
    if (!allPosts && ageHours > DAILY_SNAPSHOT_MAX_AGE_DAYS * 24) return;
    const m = await insights(p.id, p.media_product_type === "REELS" ? REEL_METRICS : FEED_METRICS, token);
    await sql`
      insert into instagram.media_snapshots ${sql({
        media_id: p.id, captured_at: now, age_hours: Math.round(ageHours * 10) / 10,
        views: m.views ?? null, reach: m.reach ?? null, likes: m.likes ?? null, comments: m.comments ?? null,
        saved: m.saved ?? null, shares: m.shares ?? null, total_interactions: m.total_interactions ?? null,
        avg_watch_time_ms: m.ig_reels_avg_watch_time ?? null, total_watch_time_ms: m.ig_reels_video_view_total_time ?? null,
        skip_rate: m.reels_skip_rate ?? null, follows: m.follows ?? null, profile_visits: m.profile_visits ?? null,
        raw: sql.json(m),
      })}`;
    snapshots++;
  });
  return { media: media.length, snapshots };
}

// Instagram's day runs 07:00 UTC -> 07:00 UTC; `day` is labelled by its UTC start date.
async function jobAccount(token: string, days: number) {
  const nowUtc = Date.now();
  const currentDayStart = new Date(nowUtc - 7 * 3.6e6);
  currentDayStart.setUTCHours(7, 0, 0, 0);
  const profile = await ig("me", { fields: "followers_count,follows_count,media_count" }, token);
  const done: string[] = [];
  for (let i = 0; i < days; i++) {
    const since = new Date(currentDayStart.getTime() - i * 864e5);
    const until = new Date(since.getTime() + 864e5);
    const window = {
      period: "day", metric_type: "total_value",
      since: String(since.getTime() / 1000), until: String(Math.min(until.getTime(), nowUtc) / 1000 | 0),
    };
    const m = parseInsights((await ig("me/insights", { ...window, metric: ACCOUNT_METRICS.join(",") }, token)).data);
    const fu: Json = {};
    try {
      const r = await ig("me/insights", { ...window, metric: "follows_and_unfollows", breakdown: "follow_type" }, token);
      for (const b of r.data?.[0]?.total_value?.breakdowns?.[0]?.results ?? []) fu[b.dimension_values[0]] = b.value;
    } catch { /* not available for this window */ }
    const day = since.toISOString().slice(0, 10);
    await sql`
      insert into instagram.account_daily ${sql({
        day, reach: m.reach, views: m.views, accounts_engaged: m.accounts_engaged,
        total_interactions: m.total_interactions, likes: m.likes, comments: m.comments, shares: m.shares,
        saves: m.saves, replies: m.replies, profile_links_taps: m.profile_links_taps,
        follows: fu.FOLLOWER ?? null, unfollows: fu.NON_FOLLOWER ?? null,
        followers_count: i === 0 ? profile.followers_count : null,
        raw: sql.json({ ...m, follows_and_unfollows: fu }), updated_at: new Date(),
      })}
      on conflict (day) do update set
        reach = excluded.reach, views = excluded.views, accounts_engaged = excluded.accounts_engaged,
        total_interactions = excluded.total_interactions, likes = excluded.likes, comments = excluded.comments,
        shares = excluded.shares, saves = excluded.saves, replies = excluded.replies,
        profile_links_taps = excluded.profile_links_taps, follows = excluded.follows, unfollows = excluded.unfollows,
        followers_count = coalesce(excluded.followers_count, instagram.account_daily.followers_count),
        raw = excluded.raw, updated_at = excluded.updated_at`;
    done.push(day);
  }
  return { days: done, followers: profile.followers_count };
}

async function jobDemographics(token: string) {
  const now = new Date();
  for (const breakdown of DEMOGRAPHIC_BREAKDOWNS) {
    try {
      const r = await ig("me/insights", {
        metric: "follower_demographics", period: "lifetime", metric_type: "total_value",
        breakdown, timeframe: "this_month",
      }, token);
      await sql`insert into instagram.demographics ${sql({ captured_at: now, breakdown, data: sql.json(r.data) })}`;
    } catch { /* breakdown not available */ }
  }
}

async function refreshToken(token: string) {
  const r = await ig("refresh_access_token", { grant_type: "ig_refresh_token" }, token, GRAPH);
  if (!r.access_token) throw new Error("token refresh returned no token");
  await sql`select vault.update_secret(id, ${r.access_token}) from vault.secrets where name = 'ig_access_token'`;
  return { token_expires_in_days: Math.round(r.expires_in / 86400) };
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const job = url.searchParams.get("job") ?? "daily";
  if (req.headers.get("x-cron-secret") !== await secret("ig_cron_secret")) {
    return new Response("unauthorized", { status: 401 });
  }
  const [log] = await sql`insert into instagram.run_log (job) values (${job}) returning id`;
  try {
    const token = await secret("ig_access_token");
    let detail: Json;
    if (job === "stories") {
      detail = await jobStories(token);
    } else if (job === "daily") {
      const sunday = madrid() === "Sun" || url.searchParams.get("full") === "1";
      const days = Math.min(Number(url.searchParams.get("days") ?? 3), 30);
      detail = {
        account: await jobAccount(token, days),
        posts: await jobMedia(token, sunday),
        stories: await jobStories(token),
      };
      if (sunday) {
        await jobDemographics(token);
        try {
          detail.token = await refreshToken(token);
        } catch (e) {
          detail.token = { error: String((e as Error).message ?? e) };
        }
      }
    } else if (job === "media_urls") {
      // For the local tagger: CDN video URLs of every reel (they expire after a few days)
      const media = await igAll("me/media", { fields: "id,media_product_type,media_url,permalink,timestamp" }, token);
      const reels = media.filter((p) => p.media_product_type === "REELS")
        .map((p) => ({ id: p.id, media_url: p.media_url, permalink: p.permalink, posted_at: p.timestamp }));
      await sql`update instagram.run_log set ok = true, detail = ${sql.json({ reels: reels.length })} where id = ${log.id}`;
      return Response.json({ ok: true, job, reels });
    } else {
      return new Response(`unknown job ${job}`, { status: 400 });
    }
    await sql`update instagram.run_log set ok = true, detail = ${sql.json(detail)} where id = ${log.id}`;
    return Response.json({ ok: true, job, ...detail });
  } catch (e) {
    const detail = { error: String((e as Error).message ?? e) };
    await sql`update instagram.run_log set ok = false, detail = ${sql.json(detail)} where id = ${log.id}`;
    return Response.json({ ok: false, job, ...detail }, { status: 500 });
  }
});
