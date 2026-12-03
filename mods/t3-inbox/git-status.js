import { checking, exec, machines } from "herdr";

// A card's checkout at a glance: how many paths have uncommitted changes, and the pull request its branch has on GitHub.
// Only with the layout's `gitStatus` prop. Changes are local and cheap, so they're read often; a pull request costs a
// GitHub call through `gh`, so it's read less, and a failure (no gh, not GitHub, offline) waits longer before trying again.
const GIT_CHANGES_EVERY = 15_000, GIT_PULLS_EVERY = 120_000, GIT_PULLS_RETRY = 600_000, GIT_TIMEOUT = 15_000;
// The trunk's own pull requests aren't the checkout's news.
const GIT_TRUNKS = new Set(["main", "master", "develop", "trunk", "HEAD"]);
const gitKey = (on, cwd, branch) => JSON.stringify([on, cwd, branch]);

/** Paths `git status --porcelain` lists, staged, unstaged and untracked alike (an untracked folder counts once). */
export function countChanges(stdout) {
  return stdout.split("\n").filter((line) => line.trim()).length;
}

/** The pull request worth showing from `gh pr list --json`: an open one, else the newest. Draft is its own state here. */
export function pickPull(list) {
  if (!Array.isArray(list) || !list.length) return null;
  const open = list.filter((p) => p?.state === "OPEN");
  const p = (open.length ? open : list).reduce((a, b) => (Number(b?.number) > Number(a?.number) ? b : a));
  if (!Number.isInteger(p?.number)) return null;
  const state = p.state === "OPEN" && p.isDraft ? "DRAFT" : ["OPEN", "MERGED", "CLOSED"].includes(p.state) ? p.state : "OPEN";
  return { number: p.number, url: typeof p.url === "string" ? p.url : null, title: typeof p.title === "string" ? p.title : "", state, review: p.reviewDecision || null };
}

/** How a pull request reads in words, for its tooltip and the details card. */
export function pullLabel(pull) {
  const state = { OPEN: "Open", DRAFT: "Draft", MERGED: "Merged", CLOSED: "Closed" }[pull.state] ?? pull.state;
  const review = pull.state !== "OPEN" ? null
    : { APPROVED: "Approved", CHANGES_REQUESTED: "Changes requested", REVIEW_REQUIRED: "Review required" }[pull.review] ?? null;
  return [`PR #${pull.number}`, state, review].filter(Boolean).join(" · ") + (pull.title ? `: ${pull.title}` : "");
}

// Memory only, as the worktree marks: each (machine, folder, branch) a card shows.
export function inboxGitStatus() {
  const entries = new Map(), lanes = new Set();
  let wanted = new Set(), timer = null, wake = null, closed = false;
  const stale = (e, now) => e.changesUntil <= now || (e.pulls && e.pullUntil <= now);
  const due = (e, now = Date.now()) => wanted.has(e.key) && !e.pending && stale(e, now);

  async function probe(e) {
    const run = (cmd, args) => exec(cmd, args, { cwd: e.cwd, on: e.on, timeout: GIT_TIMEOUT }).catch(() => null);
    const was = JSON.stringify([e.changes, e.pull]);
    if (e.changesUntil <= Date.now()) {
      const r = await run("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain"]);
      e.changes = r?.code === 0 ? countChanges(r.stdout) : null;
      e.changesUntil = Date.now() + GIT_CHANGES_EVERY;
    }
    if (e.pulls && e.pullUntil <= Date.now() && !closed) {
      const r = await run("gh", ["pr", "list", "--head", e.branch, "--state", "all", "--limit", "10",
        "--json", "number,state,isDraft,reviewDecision,url,title"]);
      let list;
      try { list = r?.code === 0 ? JSON.parse(r.stdout) : undefined; } catch { list = undefined; }
      if (list !== undefined) e.pull = pickPull(list);
      e.pullUntil = Date.now() + (list !== undefined ? GIT_PULLS_EVERY : GIT_PULLS_RETRY);
    }
    return JSON.stringify([e.changes, e.pull]) !== was;
  }

  function drain(cx) {
    timer = null;
    for (const on of new Set([...entries.values()].filter((e) => due(e)).map((e) => e.on))) {
      if (lanes.has(on)) continue;
      lanes.add(on);
      cx.spawn(async (cx) => {
        try {
          for (let e; !closed && (e = [...entries.values()].find((e) => e.on === on && due(e)));) {
            e.pending = true;
            const changed = await probe(e).catch(() => false);
            e.pending = false;
            if (changed && entries.get(e.key) === e) cx.notify();
          }
        } finally { lanes.delete(on); }
      });
    }
  }

  return {
    frame() {
      const requests = new Map();
      let online;
      const ready = (on) => !on || (online ??= new Set(machines().filter((m) => m.layout === "ready").map((m) => m.name))).has(on);
      return {
        /** `{ changes, pull }` as last read (either null until known), or null with nothing to read. */
        get({ machine: on, cwd, branch }, need = true) {
          if (!branch || !cwd || closed || checking() || !ready(on)) return null;
          const key = gitKey(on ?? null, cwd, branch);
          if (need) requests.set(key, { on: on ?? null, cwd, branch });
          const e = entries.get(key);
          return e ? { changes: e.changes, pull: e.pull } : { changes: null, pull: null };
        },
        flush(cx) {
          if (closed || checking()) return;
          wanted = new Set(requests.keys());
          for (const [key, e] of entries) if (!wanted.has(key) && !e.pending) entries.delete(key);
          for (const [key, at] of requests) if (!entries.has(key)) {
            entries.set(key, { key, ...at, pulls: !GIT_TRUNKS.has(at.branch), changes: null, changesUntil: 0, pull: null, pullUntil: 0, pending: false });
          }
          const now = Date.now();
          if (!timer && [...entries.values()].some((e) => !lanes.has(e.on) && due(e, now))) timer = cx.timer.after(0, drain);
          // Nothing redraws a quiet Inbox, so come back when the next read is due; hidden, it isn't drawn and stops asking.
          if (!wake && wanted.size) {
            const next = Math.min(...[...entries.values()].filter((e) => wanted.has(e.key))
              .flatMap((e) => [e.changesUntil, e.pulls ? e.pullUntil : Infinity]));
            if (Number.isFinite(next)) wake = cx.timer.after(Math.max(1000, next - now), (cx) => { wake = null; cx.notify(); });
          }
        },
      };
    },
    close() { closed = true; timer?.cancel(); wake?.cancel(); entries.clear(); wanted.clear(); },
  };
}
