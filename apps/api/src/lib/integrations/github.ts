// Full GitHub integration: repositories, files, branches, commits, PRs,
// issues, Actions, workflow debugging, code reviews, repository analysis.
// All calls go to the official GitHub REST API with the user's token.

import type { Credentials } from "./client.js";
import { providerFetch } from "./client.js";
import type { ProviderDef } from "./types.js";

const gh = (creds: Credentials, method: string, path: string, body?: unknown, def?: ProviderDef) =>
  providerFetch(def || ({ id: "github", auth: "bearer", baseUrl: "https://api.github.com" } as ProviderDef), creds, method, path, body);

export const github = {
  async listRepos(creds: Credentials) {
    const r = await gh(creds, "GET", "/user/repos?per_page=100&sort=updated");
    return r;
  },
  async getRepo(creds: Credentials, owner: string, repo: string) {
    return gh(creds, "GET", `/repos/${owner}/${repo}`);
  },
  async listContents(creds: Credentials, owner: string, repo: string, path = "", ref?: string) {
    return gh(creds, "GET", `/repos/${owner}/${repo}/contents/${path}${ref ? `?ref=${ref}` : ""}`);
  },
  async getFile(creds: Credentials, owner: string, repo: string, path: string, ref?: string) {
    const r = await gh(creds, "GET", `/repos/${owner}/${repo}/contents/${path}${ref ? `?ref=${ref}` : ""}`);
    if (r.status === 200 && (r.body as any)?.content) {
      (r.body as any).decoded = Buffer.from((r.body as any).content, "base64").toString("utf8");
    }
    return r;
  },
  async putFile(creds: Credentials, owner: string, repo: string, path: string, content: string, message: string, branch?: string, sha?: string) {
    return gh(creds, "PUT", `/repos/${owner}/${repo}/contents/${path}`, {
      message, content: Buffer.from(content, "utf8").toString("base64"), branch, sha,
    });
  },
  async createBranch(creds: Credentials, owner: string, repo: string, branch: string, from = "main") {
    const ref = await gh(creds, "GET", `/repos/${owner}/${repo}/git/ref/heads/${from}`);
    if (ref.status !== 200) return ref;
    return gh(creds, "POST", `/repos/${owner}/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: (ref.body as any).object.sha });
  },
  async listBranches(creds: Credentials, owner: string, repo: string) {
    return gh(creds, "GET", `/repos/${owner}/${repo}/branches?per_page=100`);
  },
  async listCommits(creds: Credentials, owner: string, repo: string, branch?: string) {
    return gh(creds, "GET", `/repos/${owner}/${repo}/commits?per_page=50${branch ? `&sha=${branch}` : ""}`);
  },
  async createPullRequest(creds: Credentials, owner: string, repo: string, title: string, head: string, base: string, body?: string) {
    return gh(creds, "POST", `/repos/${owner}/${repo}/pulls`, { title, head, base, body });
  },
  async listPullRequests(creds: Credentials, owner: string, repo: string, state = "open") {
    return gh(creds, "GET", `/repos/${owner}/${repo}/pulls?state=${state}&per_page=50`);
  },
  async getPullRequest(creds: Credentials, owner: string, repo: string, number: number) {
    return gh(creds, "GET", `/repos/${owner}/${repo}/pulls/${number}`);
  },
  async listPrFiles(creds: Credentials, owner: string, repo: string, number: number) {
    return gh(creds, "GET", `/repos/${owner}/${repo}/pulls/${number}/files?per_page=100`);
  },
  async createReview(creds: Credentials, owner: string, repo: string, number: number, event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT", body: string) {
    return gh(creds, "POST", `/repos/${owner}/${repo}/pulls/${number}/reviews`, { event, body });
  },
  async listIssues(creds: Credentials, owner: string, repo: string, state = "open") {
    return gh(creds, "GET", `/repos/${owner}/${repo}/issues?state=${state}&per_page=50`);
  },
  async createIssue(creds: Credentials, owner: string, repo: string, title: string, body?: string, labels?: string[]) {
    return gh(creds, "POST", `/repos/${owner}/${repo}/issues`, { title, body, labels });
  },
  async updateIssue(creds: Credentials, owner: string, repo: string, number: number, patch: Record<string, unknown>) {
    return gh(creds, "PATCH", `/repos/${owner}/${repo}/issues/${number}`, patch);
  },
  async listActionsRuns(creds: Credentials, owner: string, repo: string) {
    return gh(creds, "GET", `/repos/${owner}/${repo}/actions/runs?per_page=30`);
  },
  async getWorkflowRun(creds: Credentials, owner: string, repo: string, runId: number) {
    return gh(creds, "GET", `/repos/${owner}/${repo}/actions/runs/${runId}`);
  },
  async listWorkflowJobs(creds: Credentials, owner: string, repo: string, runId: number) {
    return gh(creds, "GET", `/repos/${owner}/${repo}/actions/runs/${runId}/jobs?per_page=50`);
  },
  async rerunWorkflow(creds: Credentials, owner: string, repo: string, runId: number) {
    return gh(creds, "POST", `/repos/${owner}/${repo}/actions/runs/${runId}/rerun`);
  },
  async analyzeRepo(creds: Credentials, owner: string, repo: string) {
    const [languages, contributors, commits] = await Promise.all([
      gh(creds, "GET", `/repos/${owner}/${repo}/languages`),
      gh(creds, "GET", `/repos/${owner}/${repo}/contributors?per_page=20`),
      gh(creds, "GET", `/repos/${owner}/${repo}/commits?per_page=20`),
    ]);
    return { languages, contributors, commits };
  },
};
