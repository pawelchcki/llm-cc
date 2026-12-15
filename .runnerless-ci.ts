import {
  BadgeSize, BadgeSource, Delivery, GiB, KiB, PullRequestEvent, RegistryPublishRequest,
  artifact, artifacts, badge, buildStatus, checks, jobs, operation, packages, release,
  repo, scan, workflow,
} from "runnerless/v1";

// Public CI publishes build artifacts. LM-CC complexity is scored by the organization's
// installed llm-cc scanners (Runnerless content scans): each blob is scored once, a pull
// request scores only the files it changes, and the ratchet fails a rise in LM-CC/token.
const gpu = artifact("gpu-backends", "gpu-files",
  buildStatus("GPU backends", 130678843, "https://pawel.buildbuddy.io"))
  .binary("llm-cc-backend-*-linux-x86_64.bundle", GiB(2))
  .text("llm-cc-backend-*-linux-x86_64.bundle.sha256", KiB(4))
  .json("llm-cc-backend-*-linux-x86_64.manifest.json", KiB(64))
  .comment("GPU backends");

function reportPublishing(key: string, name: string): void {
  const job = jobs.find(key);
  if (!job.found) return;
  let summary = job.error();
  if (summary == "") summary = job.value.str("state");
  if (summary == "") summary = job.status;
  checks.report(name, job.succeeded(), summary);
}

function cleanupArtifacts(pr: PullRequestEvent): void {
  if (pr.isMerge()) artifacts.cleanup();
}

function publishRegistries(d: Delivery): void {
  if (d.isCompletion()) {
    reportPublishing("npm-publish", "npm publish");
    reportPublishing("pypi-publish", "PyPI publish");
    return;
  }
  if (!d.workflowRunSucceeded(".github/workflows/release.yml") || d.isPullRequest()) return;
  const version = repo.readText("version.txt", "head").trim();
  const tag = "v" + version;
  // Dry runs have no published release. The host binds the public release/tag
  // to this workflow run's immutable head before it reads any package assets.
  if (!packages.releasePublished(tag, version)) return;
  const npm = new RegistryPublishRequest(tag, version);
  const targets = ["linux-x64", "linux-arm64", "darwin-arm64", "darwin-x64", "win32-x64"];
  for (let i = 0; i < targets.length; i++) {
    npm.add("@pawelchcki/llm-cc-" + targets[i], "pawelchcki-llm-cc-" + targets[i] + "-" + version + ".tgz");
  }
  npm.add("llm-cc", "llm-cc-" + version + ".tgz");
  packages.npm(operation("npm-publish"), npm);
  const pypi = new RegistryPublishRequest(tag, version);
  const platforms = ["manylinux_2_28_x86_64", "manylinux_2_35_aarch64", "macosx_14_0_arm64",
                     "macosx_14_0_x86_64", "win_amd64"];
  for (let i = 0; i < platforms.length; i++) {
    pypi.add("llm-cc", "llm_cc-" + version + "-py3-none-" + platforms[i] + ".whl");
  }
  packages.pypi(operation("pypi-publish"), pypi);
}

const program = workflow()
  .titlePolicy()
  .use(badge("badge", BadgeSize.Medium, BadgeSource.SlowestJob))
  .use(scan("complexity", "llm-cc", true).publishCheck("LM-CC/token"))
  .use(release.please())
  .use(gpu)
  .onPullRequest("artifact-cleanup", cleanupArtifacts)
  .on("registry-publish", ["workflow_run", "runnerless_completion"], publishRegistries);

export function configure(): void { program.configure(); }
export function run(): void { program.run(); }
