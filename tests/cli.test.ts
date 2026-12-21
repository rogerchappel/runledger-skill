import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

function run(...args: string[]) {
  return spawnSync(process.execPath, ["dist/src/cli.js", ...args], {
    cwd: process.cwd(),
    encoding: "utf8"
  });
}

function configFile(contents: string): string {
  const directory = mkdtempSync(join(tmpdir(), "runledger-cli-test-"));
  const path = join(directory, "config.json");
  writeFileSync(path, contents);
  return path;
}

test("rejects unsupported output formats", () => {
  const result = run("summarize", "examples/clean-runs.jsonl", "--format", "yaml");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unsupported format: yaml/);
  assert.equal(result.stdout, "");
});

for (const option of ["--out", "--format", "--require", "--fail-on", "--config"]) {
  test(`rejects a missing value for ${option}`, () => {
    const result = run("summarize", "examples/clean-runs.jsonl", option);
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(`Missing value for ${option}`));
    assert.equal(result.stdout, "");
  });
}

test("reports malformed config JSON as a CLI error", () => {
  const path = configFile("{not-json");
  const result = run("check", "examples/clean-runs.jsonl", "--config", path);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid JSON in config .*config\.json:/);
  assert.equal(result.stdout, "");
});

test("a valid config enforces required commands", () => {
  const path = configFile(JSON.stringify({ requiredCommands: ["npm run missing"], failOn: "warning" }));
  const result = run("check", "examples/clean-runs.jsonl", "--config", path, "--format", "json");
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "");
  const report = JSON.parse(result.stdout) as { findings: Array<{ message: string }> };
  assert.ok(report.findings.some((finding) => finding.message.includes("npm run missing")));
});

test("reports redaction without exposing the original value in JSON output", () => {
  const directory = mkdtempSync(join(tmpdir(), "runledger-cli-test-"));
  const ledger = join(directory, "runs.jsonl");
  writeFileSync(ledger, '{"command":"deploy","exitCode":0,"stdout":"token=abcdefghijklmnop"}\n');

  const result = run("summarize", ledger, "--format", "json");
  assert.equal(result.status, 0);
  assert.doesNotMatch(result.stdout, /abcdefghijklmnop/);
  const report = JSON.parse(result.stdout) as { records: Array<{ stdout: string }>; findings: Array<{ code: string }> };
  assert.equal(report.records[0].stdout, "token=[REDACTED]");
  assert.equal(report.findings.filter(({ code }) => code === "redaction-applied").length, 1);
});

test("rejects unknown commands with actionable guidance", () => {
  const result = run("frobnicate");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unknown command: frobnicate/);
  assert.match(result.stderr, /--help/);
  assert.equal(result.stdout, "");
});

for (const command of ["summarize", "check"]) {
  test(`${command} rejects an invalid canonical ledger before producing a handoff`, () => {
    const directory = mkdtempSync(join(tmpdir(), "runledger-cli-test-"));
    const ledger = join(directory, "runs.jsonl");
    writeFileSync(ledger, '{"schema":"runledger.v1","hash":"bad","prevHash":"bad","command":["npm","test"],"exitCode":0}\n');
    const result = run(command, ledger, "--format", "json");
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Line 1 has prevHash mismatch/);
    assert.equal(result.stdout, "");
  });
}

for (const helpCommand of [[], ["help"], ["--help"], ["-h"]]) {
  test(`prints help successfully for ${helpCommand[0] ?? "no command"}`, () => {
    const result = run(...helpCommand);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /Usage:/);
    assert.equal(result.stderr, "");
  });
}

for (const command of ["summarize", "check"]) {
  test(`${command} emits no report for malformed optional fields`, () => {
    const directory = mkdtempSync(join(tmpdir(), "runledger-cli-test-"));
    const ledger = join(directory, "malformed.jsonl");
    const report = join(directory, "report.json");
    writeFileSync(ledger, '{"command":"npm test","exitCode":0,"stdout":{"ok":true}}\n');

    const result = run(command, ledger, "--format", "json", "--out", report);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /Line 1 has invalid stdout/);
    assert.equal(result.stdout, "");
    assert.equal(existsSync(report), false);
  });
}
