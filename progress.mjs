// 수집 진행률을 GitHub 'status' 브랜치에 progress.json 한 파일로 올린다 (관리자 페이지의 게이지가 읽음).
// 본 브랜치(main)나 작업 폴더는 건드리지 않고, 매번 커밋 하나짜리 브랜치를 덮어쓴다 (기록이 쌓이지 않음).
// 코드에서: import { progress } from "./progress.mjs"; progress(45, "리뷰노트 수집 중");
// 명령줄에서: node progress.mjs 3 "GitHub에서 받는 중"   (끝낼 땐 node progress.mjs 100 "완료" done)
import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const run = (args, input) => new Promise((ok, fail) => {
  const p = execFile("git", args, { cwd: here, windowsHide: true }, (err, out) => (err ? fail(err) : ok(out.trim())));
  if (input != null) { p.stdin.end(input); }
});

let startedAt = process.env.MOA_STARTED_AT || new Date().toISOString();
let lastPush = 0, pending = null, chain = Promise.resolve();

async function push(state) {
  const json = JSON.stringify(state);
  await writeFile(join(here, "data", "progress.tmp"), json); // 디버그용 (gitignore: data/*.tmp)
  const blob = await run(["hash-object", "-w", "--stdin"], json);
  const tree = await run(["mktree"], `100644 blob ${blob}\tprogress.json\n`);
  const commit = await run(["commit-tree", tree, "-m", `진행 ${state.pct}%`]);
  await run(["push", "-q", "-f", "origin", `${commit}:refs/heads/status`]);
}

// pct: 0~100, msg: 지금 하는 일. 너무 자주 올리지 않게 15초에 한 번만 (마지막 값은 항상 올림)
export function progress(pct, msg, { done = false, error = false } = {}) {
  if (process.env.GITHUB_ACTIONS) return chain; // 진행률 게이지는 PC 수집 전용
  const state = { pct: Math.max(0, Math.min(100, Math.round(pct))), msg, done, error, startedAt, updatedAt: new Date().toISOString() };
  pending = state;
  const final = done || error;
  chain = chain.then(async () => {
    if (pending !== state) return; // 더 새 값이 이미 들어옴
    const wait = final ? 0 : Math.max(0, 15_000 - (Date.now() - lastPush));
    if (wait) await new Promise((r) => setTimeout(r, wait));
    if (pending !== state) return;
    lastPush = Date.now();
    try { await push(state); } catch {} // 진행률은 못 올려도 수집에는 영향 없음
  });
  return chain;
}
export const progressFlush = () => chain;

// 명령줄로 쓸 때
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [pct, msg, flag] = process.argv.slice(2);
  await progress(Number(pct), msg || "", { done: flag === "done", error: flag === "error" });
}
