// 체험모아 데이터 수집 스크립트 — 하루 한 번 실행
// 사용법: node fetch-campaigns.mjs          → 서울·경기 방문형 등만 (배송형 제외)
//         node fetch-campaigns.mjs --all    → 전국 (배송형은 여전히 제외)
// 결과: data/campaigns.json (마감 지난 캠페인 제외, 화면에 필요한 필드만)
import { readFile, writeFile, mkdir, rename, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LOCAL_COLLECTORS } from "./collectors.mjs";
import { MORE_COLLECTORS } from "./collectors-more.mjs";
import { addCoords } from "./geo.mjs";
import { addPlaces } from "./places.mjs";
import { progress, progressFlush } from "./progress.mjs";

const API = "https://campaign-moa.greenorbit3.chatgpt.site/api/campaigns?format=compact";
const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), "data");
const REWARD_MAX = 140;
// 사이트에서 빼는 플랫폼
const EXCLUDED = new Set(["reviewmaker", "thereview", "reviewnavi", "reviewus", "modumoyeo", "popomon", "storyn", "reviewwave", "assaview", "dailyview", "meta", "blog4"]);

// 평소에는 서울·경기만 담고, --all 이면 전국. 배송형은 언제나 뺀다
const ALL_REGIONS = process.argv.includes("--all") || process.env.MOA_REGIONS === "all";
const REGIONS = ALL_REGIONS ? null : new Set(["서울", "경기"]);
process.env.MOA_REGIONS = ALL_REGIONS ? "all" : "서울,경기"; // 수집기(리뷰노트)도 같은 범위만 요청하게

// KST 기준 오늘 날짜 (YYYY-MM-DD)
const todayKST = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

async function fetchWithRetry(url, tries = 3) {
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 campaign-moa-sync" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (i === tries) throw err;
      console.warn(`요청 실패 (${i}/${tries}): ${err.message} — 10초 후 재시도`);
      await new Promise((r) => setTimeout(r, 10_000));
    }
  }
}

async function readJSON(path, fallback) {
  try { return JSON.parse(await readFile(path, "utf8")); } catch { return fallback; }
}

// 원래 사이트 서버는 보조 자료. 응답이 없어도 직접 수집한 목록으로 계속 진행한다
let src;
try {
  src = await fetchWithRetry(API);
} catch (err) {
  console.warn(`원래 사이트 서버 응답 없음: ${err.message} — 직접 수집한 목록만 사용`);
  src = { fields: ["id", "platform"], rows: [], sources: [], generatedAt: null };
}
const at = Object.fromEntries(src.fields.map((f, i) => [f, i]));

// 출력 필드 순서 — index.html 은 fields 로 위치를 찾는다
const FIELDS = ["id", "platform", "title", "url", "category", "type", "province", "district",
  "region", "imageUrl", "channel", "reward", "endDate", "applicantCount", "selectionCount", "createdAt", "lat", "lng", "exact"];

// 처음 본 날짜 기록 (직접 수집한 캠페인의 "새로 등록" 판단용)
const firstSeenPath = join(OUT_DIR, "first-seen.json");
const firstSeen = await readJSON(firstSeenPath, {});

// 서버 수집이 멈춘 플랫폼은 이 PC에서 직접 수집한다. 실패하면 서버 목록을 그대로 쓴다.
const local = {};
const localStatus = {};
const DIRECT = { ...LOCAL_COLLECTORS, ...MORE_COLLECTORS };
// 플랫폼마다 다른 사이트라 한꺼번에 돌린다 (한 사이트 안에서는 각 수집기가 천천히 요청). 로그인 수집도 같이 시작.
const t0 = Date.now();
// 진행률: 받기 0~3%, 플랫폼 수집 3~60%, 위치 찾기 60~95%, 올리기 95~100%
const waiting = new Set(Object.entries(DIRECT).filter(([id]) => !EXCLUDED.has(id)).map(([, c]) => c.name));
const useLogin = !process.env.MOA_NO_LOGIN && existsSync(join(dirname(fileURLToPath(import.meta.url)), "browser-profile"));
if (useLogin) waiting.add("레뷰·미블");
const totalJobs = waiting.size;
const jobDone = (name) => { waiting.delete(name); progress(3 + 57 * (1 - waiting.size / totalJobs), waiting.size ? `수집 중: ${[...waiting].join(", ")}` : "수집 끝, 정리 중"); };
progress(3, `수집 중: ${[...waiting].join(", ")}`);
const loginJob = runLogin().finally(() => { if (useLogin) jobDone("레뷰·미블"); });
await Promise.all(Object.entries(DIRECT).map(async ([id, c]) => {
  if (EXCLUDED.has(id)) return; // 사이트에서 뺀 플랫폼은 요청도 하지 않는다
  const t = Date.now();
  try {
    const list = await c.run(todayKST);
    // 0개면 사이트 구조가 바뀌었을 가능성이 커서 실패로 본다 (지난 결과나 서버 목록을 대신 씀)
    if (!list.length) throw new Error("가져온 캠페인이 0개");
    local[id] = list;
    localStatus[id] = { status: "success", records: list.length, lastSyncAt: new Date().toISOString(), url: c.url, name: c.name };
    console.log(`직접 수집 ${c.name}: ${local[id].length}개 (${Math.round((Date.now() - t) / 1000)}초)`);
  } catch (err) {
    localStatus[id] = { status: "error", error: err.message };
    console.warn(`직접 수집 실패 ${c.name}: ${err.message} — 서버 목록 사용`);
  }
  jobDone(c.name);
}));
await loginJob;
console.log(`수집 끝: ${Math.round((Date.now() - t0) / 1000)}초`);
// 레뷰·미블은 로그인한 크롬 프로필이 있는 PC에서만 수집한다 (GitHub Actions 에서는 건너뜀)
// 크롬은 분리된 별도 프로세스(run-login.mjs)에서 돌려서, 크롬 종료 신호가 이 작업까지 끄지 못하게 한다
async function runLogin() {
  if (process.env.MOA_NO_LOGIN || !existsSync(join(dirname(fileURLToPath(import.meta.url)), "browser-profile"))) return;
  const { LOGIN_COLLECTORS } = await import("./collectors-login.mjs");
  const here = dirname(fileURLToPath(import.meta.url));
  const outPath = join(OUT_DIR, "login-result.tmp.json");
  const code = await new Promise((resolve) => {
    const child = spawn(process.execPath, [join(here, "run-login.mjs"), outPath, todayKST], { cwd: here, detached: true, windowsHide: true, stdio: "ignore" });
    const timer = setTimeout(() => { child.kill(); resolve("timeout"); }, 25 * 60e3);
    child.on("exit", (c) => { clearTimeout(timer); resolve(c); });
    child.on("error", () => { clearTimeout(timer); resolve("error"); });
  });
  const got = await readJSON(outPath, null);
  if (got) {
    for (const m of got.logs || []) console.log(m);
    Object.assign(local, got.results);
    for (const [id, s] of Object.entries(got.status)) localStatus[id] = { ...s, url: LOGIN_COLLECTORS[id].url, name: LOGIN_COLLECTORS[id].name };
    await rm(outPath, { force: true });
  } else {
    console.warn(`로그인 수집이 끝나지 못했어요 (${code}) — 레뷰·미블은 지난 결과를 써요`);
  }
}
// 리뷰노트 자동 수집이 실패한 날만, 직접 둘러보며 가져온 목록(npm run import:reviewnote)을 대신 쓴다
const manual = local.reviewnote ? null : await readJSON(join(OUT_DIR, "manual", "reviewnote.json"), null);
if (manual?.items) {
  local.reviewnote = Object.values(manual.items);
  localStatus.reviewnote = { status: "success", records: local.reviewnote.length, lastSyncAt: manual.updatedAt, url: "https://www.reviewnote.co.kr/campaigns", method: "manual", name: "리뷰노트" };
  console.log(`수동 가져오기 리뷰노트: ${local.reviewnote.length}개 (${manual.updatedAt.slice(0, 10)})`);
}

// 이번에 직접 수집하지 못한 플랫폼(예: GitHub Actions 에서 도는 레뷰·미블·데일리뷰·포블로그)은
// 지난번 PC 수집 결과가 3일 이내면 서버의 옛 목록 대신 그걸 이어 쓴다
const prev = await readJSON(join(OUT_DIR, "campaigns.json"), null);
if (prev?.fields && prev.sources) {
  const pf = Object.fromEntries(prev.fields.map((k, i) => [k, i]));
  for (const s of prev.sources) {
    if (EXCLUDED.has(s.id) || local[s.id] || s.method !== "local" || !s.lastSyncAt) continue;
    if (Date.now() - Date.parse(s.lastSyncAt) > 3 * 86400e3) continue;
    local[s.id] = prev.rows.filter((r) => r[pf.platform] === s.id).map((r) => Object.fromEntries(FIELDS.map((f) => [f, r[pf[f]] ?? null])));
    localStatus[s.id] = { status: "success", records: local[s.id].length, lastSyncAt: s.lastSyncAt, url: s.url, name: s.name };
    console.log(`지난 PC 수집 유지 ${s.name}: ${local[s.id].length}개 (${s.lastSyncAt.slice(0, 10)})`);
  }
}

const candidates = [];
for (const r of src.rows) {
  const platform = r[at.platform];
  if (EXCLUDED.has(platform) || local[platform]) continue;
  candidates.push(Object.fromEntries(FIELDS.map((f) => [f, r[at[f]] ?? null])));
}
for (const list of Object.values(local)) {
  for (const c of list) candidates.push({ ...c, createdAt: firstSeen[c.id] || todayKST });
}

const seen = new Set();
const kept = [];
for (const c of candidates) {
  if (c.endDate && c.endDate < todayKST) continue; // 마감 지난 캠페인 제외
  if (c.type === "배송" || c.province === "전국") continue; // 배송형 제외
  if (REGIONS && !REGIONS.has(c.province)) continue; // 평소에는 서울·경기만
  if (seen.has(c.id)) continue;
  seen.add(c.id);
  if (local[c.platform] && !firstSeen[c.id]) firstSeen[c.id] = todayKST;
  kept.push(c);
}
// 지도용 좌표: 상세 페이지의 정확한 위치(처음 보는 캠페인만) → 없으면 동네 단위
progress(60, "지도 위치 찾는 중");
await addPlaces(kept, join(OUT_DIR, "places.json"), join(OUT_DIR, "geo-cache.json"), {
  onProgress: (n, total) => progress(60 + 35 * (n / total), `지도 위치 찾는 중 (${n}/${total}곳)`),
});
await addCoords(kept, join(OUT_DIR, "geo-cache.json"));
const rows = [];
for (const c of kept) {
  rows.push(FIELDS.map((f) => {
    let v = c[f] ?? null;
    if (f === "reward" && typeof v === "string" && v.length > REWARD_MAX) v = v.slice(0, REWARD_MAX) + "…";
    if (f === "createdAt" && v) v = v.slice(0, 10);
    return v;
  }));
}

const sources = src.sources.filter((s) => !EXCLUDED.has(s.id)).map((s) => {
  const base = { id: s.id, name: s.name, url: s.url, status: s.status, records: s.recordsFound, lastSyncAt: s.lastSyncAt ?? null, method: s.collectionMethod };
  const l = localStatus[s.id];
  if (l?.status === "success") return { ...base, url: l.url || LOCAL_COLLECTORS[s.id].url, status: "success", records: l.records, lastSyncAt: l.lastSyncAt, method: l.method || "local" };
  if (l?.status === "login_required") return { ...base, status: "login_required" };
  return base;
});
// 서버 목록에 없는 플랫폼(서버가 응답하지 않은 날 등)도 수집 현황에 남긴다
for (const [id, l] of Object.entries(localStatus)) {
  if (EXCLUDED.has(id) || sources.some((s) => s.id === id) || l.status !== "success") continue;
  const old = prev?.sources?.find((s) => s.id === id);
  sources.push({ id, name: l.name || old?.name || id, url: l.url || old?.url || null, status: "success", records: l.records, lastSyncAt: l.lastSyncAt, method: l.method || "local" });
}

const out = {
  syncedAt: new Date().toISOString(),
  sourceGeneratedAt: src.generatedAt,
  today: todayKST,
  scope: ALL_REGIONS ? "전국" : "서울·경기",
  fields: FIELDS,
  sources,
  rows,
};

await mkdir(OUT_DIR, { recursive: true });
const tmp = join(OUT_DIR, "campaigns.json.tmp");
await writeFile(tmp, JSON.stringify(out));
await rename(tmp, join(OUT_DIR, "campaigns.json"));
// 90일 넘게 안 보인 기록은 정리
const keepAfter = new Date(Date.parse(todayKST) - 90 * 86400e3).toISOString().slice(0, 10);
for (const [id, d] of Object.entries(firstSeen)) if (d < keepAfter && !seen.has(id)) delete firstSeen[id];
await writeFile(firstSeenPath, JSON.stringify(firstSeen));

const stale = sources.filter((s) => s.lastSyncAt && (Date.now() - Date.parse(s.lastSyncAt)) > 3 * 86400e3);
console.log(`완료: 진행 중 ${rows.length}개 저장 (${todayKST})`);
if (stale.length) console.log(`3일 넘게 갱신 안 된 플랫폼: ${stale.map((s) => s.name).join(", ")}`);
progress(95, "GitHub에 올리는 중");
await progressFlush();
