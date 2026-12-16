import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The Windows daily launcher cannot run in CI; these checks pin what it must do.
const raw = readFileSync(path.join(process.cwd(), "scripts", "forward-daily.cmd"), "utf8");
const text = raw.replace(/\r\n/g, "\n");
const code = text.split("\n").filter((l) => !/^\s*rem\b/i.test(l)).join("\n");

describe("scripts/forward-daily.cmd", () => {
  it("uses CRLF line endings (batch labels can fail with LF)", () => {
    expect(raw.split("\n").length - 1).toBe(raw.split("\r\n").length - 1);
  });

  it("finds the project folder from its own location and uppercases the drive letter", () => {
    expect(code).toContain('for %%I in ("%~dp0..") do set "PION_ROOT=%%~fI"');
    expect(code).toMatch(/if \/I "%PION_DRIVE%"=="%%L" set "PION_DRIVE=%%L"/);
    expect(code).toContain('cd /d "%PION_ROOT%"');
  });

  it("runs record, measure and report in that order, each with its exit code in the log", () => {
    const steps = [...code.matchAll(/^call :step (\w+)$/gm)].map((m) => m[1]);
    expect(steps).toEqual(["record", "measure", "report"]);
    expect(code).toContain('call npm.cmd run forward -- %1 >>"%PION_LOG%" 2>&1');
    expect(code).toContain("exit code %PION_RC%");
    // A failed step is counted, never a reason to stop: the step routine always returns 0.
    expect(code).toMatch(/:step[\s\S]*?exit \/b 0/);
    expect(code).not.toMatch(/if errorlevel \d+ (goto|exit)/i);
  });

  it("logs to .cache/forward/daily.log and rotates it at about 1 MB", () => {
    expect(code).toContain('set "PION_LOG=%PION_LOGDIR%\\daily.log"');
    expect(code).toContain('set "PION_LOGDIR=%PION_ROOT%\\.cache\\forward"');
    expect(code).toMatch(/%%~zF GEQ 1000000 move \/y "%PION_LOG%" "%PION_LOG%\.1"/);
  });

  it("never prints environment values", () => {
    expect(code).not.toMatch(/^\s*@?echo on/im);
    expect(code).not.toMatch(/^\s*set\s*$/im); // a bare "set" lists every variable
    expect(code).not.toMatch(/\b(type|more)\b[^\n]*\.env/i);
    expect(code).not.toMatch(/%(ROBINHOOD_RPC_URL|BITQUERY_TOKEN|TELEGRAM_BOT_TOKEN)%/i);
    expect(code).not.toMatch(/schtasks/i);
  });
});
